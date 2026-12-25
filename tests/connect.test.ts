import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { Client, StreamableHTTPClientTransport, type OAuthClientProvider } from '@modelcontextprotocol/client'
import { eq } from 'drizzle-orm'
import type { Db } from '@/server/db/client'
import { oauthCodes, oauthGrants, oauthRefresh, oauthRequests, tokens } from '@/server/db/schema'
import { CODE_MS, mayReturnTo, readClient, register, sameRedirect, swapCode, swapRefresh } from '@/server/oauth'
import { isDocument, isPublic, web } from '@/server/client-document'
import { openapi } from '@/server/openapi'
import { Device, proofFor } from './authenticator'
import { call, first, load, mcp, newKey, person, useTool, type Person } from './browser'
import { comeBack, start, who } from './google-login'
import { openTestDb } from './db'

let db: Db
beforeAll(async () => { const p = openTestDb(); (globalThis as any).twiggyDb = p; db = await p })
spyOn(console, 'warn').mockImplementation(() => {})
const BACK = 'https://app.example/callback', pkce = () => { const verifier = randomBytes(32).toString('base64url'); return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') } }
const newApp = async (redirect_uris = [BACK], client_name = 'Test app') => (await call({ path: 'oauth/register', method: 'POST', key: null, body: { client_name, redirect_uris } })).json.client_id as string
const ask = async (clientId: string, challenge: string, more: Record<string, string> = {}) => (await call({ path: 'oauth/authorize', key: null, url: `/oauth/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: BACK, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 's-1', ...more })}`, headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })).headers.get('location')!
const requestIn = (to: string) => new URL(to, 'http://localhost:3000').searchParams.get('request')!
const answer = (p: Pick<Person, 'cookie'>, request: string, allow = true, more = {}) => call({ path: 'api/connect', method: 'POST', cookie: p.cookie, body: { request, allow }, ...more })
const swap = (form: Record<string, string>) => call({ path: 'oauth/token', method: 'POST', key: null, form })
/** From nothing to a working connection. */
async function connect(p: Pick<Person, 'cookie'>, app?: string) {
  const id = app ?? (await newApp()), k = pkce(), request = requestIn(await ask(id, k.challenge)), url = new URL((await answer(p, request)).json.url), code = url.searchParams.get('code')!
  const redeem = (more: Record<string, string> = {}) => swap({ grant_type: 'authorization_code', client_id: id, code, code_verifier: k.verifier, redirect_uri: BACK, ...more })
  return { id, code, url, request, redeem, refresh: (token: string, more: Record<string, string> = {}) => swap({ grant_type: 'refresh_token', client_id: id, refresh_token: token, ...more }) }
}
const works = async (token: string) => (await mcp(token, 'tools/list')).status === 200

describe('an app connects through the browser', () => {
  test('with the MCP client library: refused, sent to log in with Google, allowed, and then it orders', async () => {
    const seen: string[] = []
    const net = async (url: string | URL, init?: RequestInit) => {
      const u = new URL(url), path = u.pathname.slice(1); seen.push(`${init?.method ?? 'GET'} /${path}`)
      const mod = await load(path).catch(() => null), headers = new Headers(init?.headers); headers.set('host', u.host); headers.set('x-forwarded-for', '10.77.0.1')
      return mod?.[init?.method ?? 'GET'] ? mod[init?.method ?? 'GET']!(new Request(u, { ...init, headers }), { params: Promise.resolve({}) }) : new Response(null, { status: 404 })
    }
    const kept: { client?: any; tokens?: any; verifier?: string; page?: URL } = {}
    const provider: OAuthClientProvider = {
      redirectUrl: 'http://localhost:7777/callback', clientMetadata: { client_name: 'Desk app', redirect_uris: ['http://localhost:7777/callback'] }, state: () => 'my-state',
      clientInformation: () => kept.client, saveClientInformation: c => void (kept.client = c), tokens: () => kept.tokens, saveTokens: t => void (kept.tokens = t),
      redirectToAuthorization: u => void (kept.page = u), saveCodeVerifier: v => void (kept.verifier = v), codeVerifier: () => kept.verifier!,
    }
    const open = () => new StreamableHTTPClientTransport(new URL('http://localhost:3000/mcp'), { authProvider: provider, fetch: net as any }), client = new Client({ name: 'desk', version: '1' }), one = open()
    await expect(client.connect(one)).rejects.toThrow(); expect(kept.page?.pathname).toBe('/oauth/authorize'); expect(seen).toContain('POST /oauth/register')
    // The browser: no login yet, so it goes to Google and comes back to the same question.
    const browser = newKey(), page = (await call({ path: 'oauth/authorize', key: null, url: kept.page!.pathname + kept.page!.search })).headers.get('location')!, request = requestIn(page)
    expect((await call({ path: 'api/connect', key: browser, url: `/api/connect?request=${request}` })).status).toBe(401)
    const g = who('Desk'), back = await comeBack(browser, await start(browser, { request }), g); expect(back.to).toBe(`/connect?request=${request}&google=new`)
    const made = await call({ path: 'api/auth/google', method: 'POST', key: browser, cookies: { twiggy_google_new: back.pending! }, body: { diet: 'nonveg', allergens: [], city: 'Bengaluru' } }), cookie = made.session!
    expect((await call({ path: 'api/connect', cookie, url: `/api/connect?request=${request}` })).json).toEqual({ app: { name: 'Desk app', host: 'this computer' }, user: { name: 'Desk', email: g.email } })
    const url = new URL((await answer({ cookie }, request)).json.url); expect([url.origin + url.pathname, url.searchParams.get('state'), url.searchParams.get('iss')]).toEqual(['http://localhost:7777/callback', 'my-state', 'http://localhost:3000'])
    await one.finishAuth(url.searchParams); const agent = new Client({ name: 'desk', version: '1' }); await agent.connect(open())
    expect((await agent.listTools()).tools.map(t => t.name)).toContain('update_profile')
    const use = async (name: string, args = {}) => { const r: any = await agent.callTool({ name, arguments: args }); return JSON.parse(r.content[0].text) }
    // No address yet, so nothing can be ordered, and the app is told where to send the person.
    await use('add_to_cart', { dish_id: first.id, quantity: 1 }); expect((await use('preview_order')).error).toMatchObject({ code: 'ADDRESS_NEEDED' })
    expect((await call({ path: 'api/place', method: 'PUT', cookie, body: { address: 'Flat 4, Lake Road', lat: 12.97, lng: 77.59 } })).status).toBe(200)
    const bill = await use('preview_order'); expect(bill.delivery_address).toContain('Flat 4, Lake Road')
    const waits = await use('place_order', { confirmation_id: bill.confirmation_id }); expect(waits).toMatchObject({ status: 'waiting_for_user', order: null }); expect((await use('track_order')).error.code).toBe('NOT_FOUND')
    const { approval } = (await call({ path: 'api/me', cookie })).json; expect(approval).toMatchObject({ app: 'Desk app (this computer)', action: 'place', total: bill.total }); expect((await call({ path: 'api/approve', method: 'POST', cookie, body: { id: approval.id, allow: true, ...proofFor(approval.passkey, new Device()) } })).status).toBe(200)
    const order = await use('place_order', { confirmation_id: bill.confirmation_id }); expect(order.status).toBe('placed'); expect((await use('track_order')).order_id).toBe(order.order.order_id)
    await agent.close()
  }, 30_000)
  test('Claude Code, Codex, ChatGPT and Claude sign in the way each of them asks', async () => {
    const meta = (await call({ path: '.well-known/oauth-authorization-server', key: null })).json; expect(meta.scopes_supported).toEqual(['mcp', 'offline_access']); expect(meta.authorization_response_iss_parameter_supported).toBe(true)
    const apps: [string, string, string][] = [['Claude Code', 'http://localhost:60616/callback', 'this computer'], ['Codex', 'http://127.0.0.1:53111/callback', 'this computer'], ['ChatGPT', 'https://chatgpt.com/connector_platform_oauth_redirect', 'chatgpt.com'], ['ChatGPT', 'https://chatgpt.com/connector/oauth/a1B2c3', 'chatgpt.com'], ['Claude', 'https://claude.ai/api/mcp/auth_callback', 'claude.ai']]
    const p = await person('Everywhere')
    for (const [name, back, host] of apps) {
      const id = await newApp([back], name), k = pkce(), request = requestIn(await ask(id, k.challenge, { redirect_uri: back, scope: 'mcp offline_access', resource: 'http://localhost:3000/mcp' })); expect((await call({ path: 'api/connect', url: `/api/connect?request=${request}`, cookie: p.cookie })).json.app).toMatchObject({ name, host })
      const to = new URL((await answer(p, request)).json.url); expect([to.origin + to.pathname, to.searchParams.get('state'), to.searchParams.get('iss')]).toEqual([back, 's-1', meta.issuer])
      const got = await swap({ grant_type: 'authorization_code', client_id: id, code: to.searchParams.get('code')!, code_verifier: k.verifier, redirect_uri: back, resource: 'http://localhost:3000/mcp' }); expect(got.json.refresh_token).toBeString(); expect(await works(got.json.access_token)).toBe(true)
      const next = await swap({ grant_type: 'refresh_token', client_id: id, refresh_token: got.json.refresh_token, scope: 'mcp offline_access' }); expect(await works(next.json.access_token)).toBe(true)
    }
  })
  test('the login lists the app, and ending it there stops the app at once', async () => {
    const p = await person('Ways'), c = await connect(p), t = (await c.redeem()).json, ways = () => call({ path: 'api/me/ways', cookie: p.cookie })
    expect(await works(t.access_token)).toBe(true); const [app] = (await ways()).json.apps; expect(app).toMatchObject({ name: 'Test app', host: 'app.example' })
    expect((await call({ path: 'api/me/ways', method: 'DELETE', cookie: p.cookie, body: { id: app.id } })).status).toBe(200)
    expect([await works(t.access_token), (await c.refresh(t.refresh_token)).json.error, (await ways()).json.apps]).toEqual([false, 'invalid_grant', []])
  })
  test('a no goes back to the app as a no, and one question takes one answer', async () => {
    const p = await person('No'), k = pkce(), id = await newApp(), request = requestIn(await ask(id, k.challenge)), url = new URL((await answer(p, request, false)).json.url)
    expect(Object.fromEntries(url.searchParams)).toEqual({ error: 'access_denied', state: 's-1', iss: 'http://localhost:3000' }); expect((await answer(p, request)).status).toBe(404)
    const twice = requestIn(await ask(id, k.challenge)), both = await Promise.all([answer(p, twice), answer(p, twice)]); expect(both.map(r => r.status).sort()).toEqual([200, 404])
  })
  test('nothing is given without a click: an app that was allowed before has to ask again', async () => { const p = await person('Again'), c = await connect(p), k = pkce(); expect(await ask(c.id, k.challenge)).toStartWith('/connect?request=') })
})

describe('any other agent', () => {
  test('a desktop app may come back through a link type of its own, and never through one that runs code or belongs to the system', () => {
    for (const ok of ['cursor://anysphere.cursor-mcp/oauth/callback', 'claude://claude.ai/mcp-auth-callback/sdk', 'windsurf://codeium.windsurf/oauth', 'vscode://publisher.tool/callback', 'com.raycast:/oauth?package_name=Extension', 'some-new-agent://oauth/callback']) expect([ok, mayReturnTo(ok)]).toEqual([ok, true])
    for (const bad of ['javascript://x/%0aalert(1)', 'JavaScript:/x', 'java\tscript://x', ' javascript://x', 'vbscript://x', 'data://text/html,x', 'blob://x/y', 'filesystem://x/y', 'view-source://a.example', 'file:///etc/passwd', 'ftp://a.example/x', 'smb://a.example/x', 'intent://x#Intent;end', 'chrome://settings', 'chrome-extension://abc/x', 'about://blank', 'ms-msdt://x', 'search-ms://x', 'itms-services://x', 'shortcuts://run-shortcut', 'x-apple.systempreferences:/x', 'com.apple.preferences:/x', 'tool:callback', 'tool://a b', 'tool://a#b', 'tool://a\\b', 'tool://u:p@host/x']) expect([bad, mayReturnTo(bad)]).toEqual([bad, false])
  })
  test('such an app gets its code, and a bad question never opens it without a click', async () => {
    const back = 'some-new-agent://oauth/callback', id = await newApp([back], 'New agent'), k = pkce(), p = await person('Desk'), request = requestIn(await ask(id, k.challenge, { redirect_uri: back }))
    expect((await call({ path: 'api/connect', cookie: p.cookie, url: `/api/connect?request=${request}` })).json.app).toEqual({ name: 'New agent', host: 'the Some-new-agent app' })
    const url = new URL((await answer(p, request)).json.url); expect(url.protocol).toBe('some-new-agent:')
    expect(await works((await swap({ grant_type: 'authorization_code', client_id: id, code: url.searchParams.get('code')!, code_verifier: k.verifier, redirect_uri: back })).json.access_token)).toBe(true)
    expect(await ask(id, 'short', { redirect_uri: back })).toBe('/connect?problem=request')
  })
  test('an app that publishes who it is signs in without registering', async () => {
    const id = 'https://agent.example/oauth/client.json', doc = { client_id: id, client_name: 'Published agent', redirect_uris: ['http://127.0.0.1/callback', 'javascript:alert(1)'] }, read = spyOn(web, 'fetchText').mockImplementation(async () => ({ text: JSON.stringify(doc), keepMs: 60_000 }))
    const p = await person('Doc'), k = pkce(), back = 'http://127.0.0.1:5123/callback', request = requestIn(await ask(id, k.challenge, { redirect_uri: back })), form = { grant_type: 'authorization_code', client_id: id, code_verifier: k.verifier, redirect_uri: back }
    expect((await call({ path: 'api/connect', cookie: p.cookie, url: `/api/connect?request=${request}` })).json.app).toEqual({ name: 'Published agent', host: 'this computer' })
    const code = new URL((await answer(p, request)).json.url).searchParams.get('code')!
    expect((await swap({ ...form, code, client_id: 'https://agent.example/oauth/other.json' })).json.error).toBe('invalid_grant')
    const pair = (await swap({ ...form, code })).json; expect(await works(pair.access_token)).toBe(true)
    expect(await works((await swap({ grant_type: 'refresh_token', client_id: id, refresh_token: pair.refresh_token })).json.access_token)).toBe(true)
    expect(await ask(id, k.challenge, { redirect_uri: 'https://evil.example/cb' })).toBe('/connect?problem=address'); expect(read).toHaveBeenCalledTimes(1)
    for (const [n, text] of [JSON.stringify({ ...doc, client_id: 'https://claude.ai/x.json' }), JSON.stringify({ client_id: 'https://agent.example/1.json' }), '<html>', JSON.stringify({ client_id: 'https://agent.example/3.json', redirect_uris: ['javascript:alert(1)'] })].entries()) { read.mockImplementation(async () => ({ text, keepMs: 1 })); expect([n, await ask(`https://agent.example/${n}.json`, k.challenge, { redirect_uri: back })]).toEqual([n, '/connect?problem=app']) }
    read.mockImplementation(async () => { throw new Error('down') }); expect(await ask('https://agent.example/down.json', k.challenge, { redirect_uri: back })).toBe('/connect?problem=app')
    read.mockRestore()
  })
  test('a published address can never point into our own network', () => {
    for (const ok of ['https://claude.ai/oauth/claude-code-client-metadata', 'https://vscode.dev/oauth/client-metadata.json']) expect([ok, isDocument(ok)]).toEqual([ok, true])
    for (const bad of ['http://a.example/x', 'https://a.example/', 'https://a.example', 'https://127.0.0.1/x', 'https://2130706433/x', 'https://0x7f.1/x', 'https://[::1]/x', 'https://localhost/x', 'https://db.internal/x', 'https://printer.local/x', 'https://a.example:8443/x', 'https://u:p@a.example/x', 'https://a.example/x?y=1', 'https://a.example/x#y', 'https://a.example/../x', 'https://A.example/x', 'https://a.example\\@b.example/x', `https://a.example/${'x'.repeat(300)}`]) expect([bad, isDocument(bad)]).toEqual([bad, false])
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::ffff:127.0.0.1', 'fd00::1', '']) expect([ip, isPublic(ip)]).toEqual([ip, false])
    for (const ip of ['8.8.8.8', '172.32.0.1', '192.167.0.1']) expect([ip, isPublic(ip)]).toEqual([ip, true])
  })
  test('an agent that only reads JSON gets JSON, and one that asks for a stream gets a stream', async () => {
    const p = await person('Json'), token = (await (await connect(p)).redeem()).json.access_token, { POST } = await load('mcp')
    const say = async (accept: string | null, method: string, params = {}) => { const r = await POST!(new Request('http://localhost:3000/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(accept === null ? {} : { accept }) }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params }) }), { params: Promise.resolve({}) }); return { type: r.headers.get('content-type')!, status: r.status, text: await r.text() } }
    for (const accept of ['application/json', '*/*', null, '']) { const r = await say(accept, 'tools/call', { name: 'search_restaurants', arguments: { query: 'dosa', limit: 1 } }); expect([accept, r.status, r.type, JSON.parse(r.text).id]).toEqual([accept, 200, 'application/json', 7]); expect(JSON.parse(r.text).result.structuredContent.restaurants.length).toBe(1) }
    for (const accept of ['application/json, text/event-stream', 'text/event-stream']) expect((await say(accept, 'tools/list')).type).toStartWith('text/event-stream')
  })
  test('every tool describes its input with words that all AI providers accept', async () => {
    const token = (await (await connect(await person('Words'))).redeem()).json.access_token, safe = new Set(['type', 'description', 'enum', 'properties', 'required', 'items', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'default', '$schema'])
    const { tools } = JSON.parse(/^data: (.*)$/m.exec((await mcp(token, 'tools/list')).text)?.[1] ?? 'null').result, odd: string[] = [], walk = (o: any, at: string) => { for (const [k, v] of Object.entries(o)) { if (!safe.has(k)) odd.push(`${at}.${k}`); if (k === 'type' && typeof v !== 'string') odd.push(`${at}.type`); if (k === 'properties') for (const [n, x] of Object.entries(v as object)) walk(x, `${at}.${n}`); if (k === 'items') walk(v, `${at}[]`) } }
    expect(tools.length).toBe(11); for (const t of tools) walk(t.inputSchema, t.name); expect(odd).toEqual([])
  })
  test('the OpenAPI file lists real calls', async () => {
    const doc = (await call({ path: 'openapi.json', key: null })).json as typeof openapi; expect(doc.openapi).toBe('3.1.0'); expect(JSON.stringify(doc)).not.toContain('undefined')
    const token = (await (await connect(await person('Rest'))).redeem()).json.access_token
    for (const [path, ways] of Object.entries(doc.paths)) for (const way of Object.keys(ways)) {
      const real = path.replace('{id}', path.startsWith('/rest') ? 'R001' : 'latest').slice(1), r = await call({ path: 'api/v1/[...path]', url: `/api/v1/${real}`, params: { path: real.split('/') }, method: way.toUpperCase(), key: null, headers: { authorization: `Bearer ${token}` }, body: way === 'post' ? {} : undefined })
      expect([path, way, r.json.error?.message ?? 'fine']).not.toEqual([path, way, 'No such endpoint. See the README for the list.'])
    }
    const names = (doc.paths['/restaurants'].get.parameters as { name: string }[]).map(p => p.name).sort(); expect(names).toEqual(['course', 'cuisine', 'kitchen', 'limit', 'max_eta', 'max_price', 'max_spice', 'min_rating', 'min_spice', 'name', 'query', 'veg'])
  })
})

describe('what an app may ask', () => {
  test('a doubtful app or address never gets the person sent on', async () => {
    const id = await newApp(), { challenge } = pkce()
    for (const bad of ['', 'nope', 'dcr.e30', `dcr.${Buffer.from(JSON.stringify({ n: 'x', r: ['javascript:alert(1)'] })).toString('base64url')}`, `${id.slice(0, -4)}AAAA`]) expect([bad, await ask(bad, challenge)]).toEqual([bad, '/connect?problem=app'])
    for (const to of [`${BACK}/`, `${BACK}/more`, `${BACK}?x=1`, 'https://app.example/Callback', 'https://app.example.evil.example/callback', 'https://app.example@evil.example/callback', 'http://app.example/callback', 'https://evil.example', '//evil.example', '/\\evil.example', 'https://app.example/%2e%2e/callback', 'javascript:alert(1)', 'data:text/html,x', '']) expect([to, await ask(id, challenge, { redirect_uri: to })]).toEqual([to, '/connect?problem=address'])
    const two = await call({ path: 'oauth/authorize', key: null, url: `/oauth/authorize?client_id=${id}&redirect_uri=${encodeURIComponent(BACK)}&redirect_uri=https://evil.example&response_type=code&code_challenge=${challenge}&code_challenge_method=S256` }); expect(two.headers.get('location')).toBe('/connect?problem=app')
  })
  test('a mistake in the rest goes back to the app, with its state', async () => {
    const id = await newApp(), { challenge } = pkce(), fault = async (more: Record<string, string>) => { const u = new URL(await ask(id, challenge, more)); expect([u.origin + u.pathname, u.searchParams.get('state'), u.searchParams.get('iss')]).toEqual([BACK, 's-1', 'http://localhost:3000']); return u.searchParams.get('error') }
    expect([await fault({ response_type: 'token' }), await fault({ code_challenge_method: 'plain' }), await fault({ code_challenge: 'short' }), await fault({ code_challenge: '' }), await fault({ resource: 'https://other.example/mcp' })]).toEqual(['unsupported_response_type', 'invalid_request', 'invalid_request', 'invalid_request', 'invalid_target'])
    expect(await ask(id, challenge, { resource: 'http://localhost:3000/mcp' })).toStartWith('/connect?request=')
  })
  test('return addresses: a program on this computer may change its port and nothing else', () => {
    for (const ok of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:1234/cb', 'http://127.0.0.1/cb', 'http://[::1]:9/cb', 'cursor://anysphere.cursor-mcp/oauth/callback']) expect([ok, mayReturnTo(ok)]).toEqual([ok, true])
    for (const bad of ['http://localhost@evil.example/cb', 'http://localhost.evil.example/cb', 'http://localhost:80@evil.example/', 'http://127.0.0.1.evil.example/', 'http://0.0.0.0/cb', 'https://a.example/#x', 'https://u:p@a.example/', 'javascript:alert(1)', 'https://a.example/\n', `https://a.example/${'x'.repeat(400)}`]) expect([bad, mayReturnTo(bad)]).toEqual([bad, false])
    expect([sameRedirect('http://localhost:1/cb', 'http://localhost:2/cb'), sameRedirect('http://localhost:1/cb', 'http://127.0.0.1:1/cb'), sameRedirect('http://localhost/cb', 'https://localhost/cb'), sameRedirect('http://localhost/cb', 'http://localhost/other'), sameRedirect('https://a.example:1/cb', 'https://a.example:2/cb')]).toEqual([true, false, false, false, false])
  })
  test('a strange name is harmless, and the page always shows the real address', async () => {
    const p = await person('Name'), id = await newApp(['https://evil.example/cb'], `Claude\u202e<img src=x onerror=alert(1)>\n\u0000${'x'.repeat(400)}`), request = requestIn(await ask(id, pkce().challenge, { redirect_uri: 'https://evil.example/cb' }))
    const { app } = (await call({ path: 'api/connect', cookie: p.cookie, url: `/api/connect?request=${request}` })).json; expect(app.host).toBe('evil.example'); expect(app.name).not.toMatch(/[<>\u202e\n\u0000]/); expect(app.name.length).toBeLessThanOrEqual(60)
    expect((await call({ path: 'oauth/register', method: 'POST', key: null, body: { redirect_uris: ['http://evil.example/cb'] } })).json.error).toBe('invalid_redirect_uri')
    expect((await call({ path: 'oauth/register', method: 'POST', key: null, body: { client_name: 'x' } })).json.error).toBe('invalid_client_metadata')
    expect(readClient(register({ redirect_uris: [BACK] }).client_id)?.redirects).toEqual([BACK])
  })
  test('a made-up Host header changes no address we give out', async () => {
    for (const path of ['.well-known/oauth-protected-resource/mcp', '.well-known/oauth-protected-resource', '.well-known/oauth-authorization-server']) expect((await call({ path, key: null, headers: { host: 'evil.example', 'x-forwarded-host': 'evil.example' } })).text).not.toContain('evil')
    expect((await mcp(null, 'tools/list')).headers.get('www-authenticate')).toContain('resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"')
  })
})

describe('codes', () => {
  test('twenty tries at once with one code give one login', async () => {
    const c = await connect(await person('Race')), all = await Promise.all(Array.from({ length: 20 }, () => c.redeem())); expect(all.filter(r => r.status === 200).length).toBe(1); expect(all.filter(r => r.json.error === 'invalid_grant').length).toBe(19)
  }, 20_000)
  test('a stolen code is worth nothing without the secret, and trying it harms nobody', async () => {
    const c = await connect(await person('Thief')), other = await newApp(['https://other.example/cb'])
    for (const bad of [{ code_verifier: pkce().verifier }, { client_id: other }, { redirect_uri: 'https://evil.example' }, { code: `twg_code_${'a'.repeat(43)}` }] as Record<string, string>[]) expect((await c.redeem(bad)).json.error).toBe('invalid_grant')
    const t = (await c.redeem()).json; expect(await works(t.access_token)).toBe(true); expect((await c.redeem({ code_verifier: pkce().verifier })).json.error).toBe('invalid_grant'); expect(await works(t.access_token)).toBe(true)
    // The right secret a second time means that two parties have everything, so the connection ends.
    expect((await c.redeem()).json.error).toBe('invalid_grant'); expect(await works(t.access_token)).toBe(false)
  })
  test('a code can be copied by hand, and ends after five minutes', async () => {
    const p = await person('Late'), id = await newApp(), k = pkce(), code = new URL((await answer(p, requestIn(await ask(id, k.challenge)))).json.url).searchParams.get('code')!
    await expect(swapCode(db, { code, clientId: id, verifier: k.verifier }, new Date(Date.now() + CODE_MS + 1000))).rejects.toThrow('ended')
    expect((await swapCode(db, { code, clientId: id, verifier: k.verifier }, new Date(Date.now() + 4 * 60_000))).access_token).toBeTruthy()
  })
  test('a form with a field twice, JSON, or a missing field is refused in OAuth words', async () => {
    const c = await connect(await person('Form')), r = (body: string, type = 'application/x-www-form-urlencoded') => load('oauth/token').then(m => m.POST!(new Request('http://localhost:3000/oauth/token', { method: 'POST', body, headers: { 'content-type': type, 'x-forwarded-for': '10.70.0.1' } }), { params: Promise.resolve({}) })).then(async x => [x.status, (await x.json()).error])
    expect(await r(`grant_type=authorization_code&client_id=${c.id}&code=${c.code}&code=x&code_verifier=y`)).toEqual([400, 'invalid_request']); expect(await r('{}', 'application/json')).toEqual([400, 'invalid_request']); expect(await r(`grant_type=authorization_code&client_id=${c.id}`)).toEqual([400, 'invalid_request']); expect(await r(`grant_type=password&client_id=${c.id}`)).toEqual([400, 'unsupported_grant_type']); expect(await r('grant_type=refresh_token&client_id=nope&refresh_token=x')).toEqual([401, 'invalid_client'])
  })
})

describe('staying connected', () => {
  test('each renewal replaces the last one, and an old one used later ends that connection only', async () => {
    const p = await person('Renew'), c = await connect(p), other = await connect(p), keep = (await other.redeem()).json, a = (await c.redeem()).json, b = (await c.refresh(a.refresh_token)).json; expect(await works(b.access_token)).toBe(true)
    const later = new Date(Date.now() + 60_000); await expect(swapRefresh(db, { token: a.refresh_token, clientId: c.id }, later)).rejects.toThrow('ended')
    expect([await works(b.access_token), await works(keep.access_token)]).toEqual([false, true]); expect((await c.refresh(b.refresh_token)).json.error).toBe('invalid_grant')
  })
  test('an answer that got lost can be asked for again, and the lost pair is dead', async () => {
    const c = await connect(await person('Lost')), a = (await c.redeem()).json, lost = (await c.refresh(a.refresh_token)).json, later = new Date(Date.now() + 31 * 60_000)
    const fresh = await swapRefresh(db, { token: a.refresh_token, clientId: c.id }, later); expect(await works(lost.access_token)).toBe(false); expect(await works(fresh.access_token)).toBe(true)
    await expect(swapRefresh(db, { token: lost.refresh_token, clientId: c.id }, later)).rejects.toThrow(); expect(await works(fresh.access_token)).toBe(false)
  })
  test('two windows that renew at the same moment both go on', async () => { const c = await connect(await person('Two')), a = (await c.redeem()).json, both = await Promise.all([c.refresh(a.refresh_token), c.refresh(a.refresh_token)]); for (const r of both) { expect(r.status).toBe(200); expect(await works(r.json.access_token)).toBe(true) } })
  test('another app cannot renew or end it, and the app itself can', async () => {
    const c = await connect(await person('Mine')), a = (await c.redeem()).json, x = await newApp(['https://other.example/cb']), end = (token: string, client_id: string) => call({ path: 'oauth/revoke', method: 'POST', key: null, form: { token, client_id } })
    expect((await c.refresh(a.refresh_token, { client_id: x })).json.error).toBe('invalid_grant'); expect((await end(a.refresh_token, x)).status).toBe(200); expect(await works(a.access_token)).toBe(true); expect((await end('unknown', c.id)).status).toBe(200)
    expect((await end(a.refresh_token, c.id)).status).toBe(200); expect([await works(a.access_token), (await c.refresh(a.refresh_token)).json.error]).toEqual([false, 'invalid_grant'])
  })
  test('secrets are stored only as hashes', async () => {
    const c = await connect(await person('Hash')), a = (await c.redeem()).json, all = JSON.stringify(await Promise.all([db.select().from(tokens), db.select().from(oauthCodes), db.select().from(oauthRefresh), db.select().from(oauthRequests), db.select().from(oauthGrants)]))
    for (const s of [c.code, c.request, a.access_token, a.refresh_token]) expect(all).not.toContain(s)
  })
  test('a pasted token and a connected app live side by side', async () => {
    const p = await person('Side'), a = (await (await connect(p)).redeem()).json, make = async () => (await call({ path: 'api/mcp-token', method: 'POST', cookie: p.cookie })).json.token as string, one = await make(), two = await make()
    expect([await works(one), await works(two), await works(a.access_token)]).toEqual([false, true, true]); const [g] = await db.select().from(oauthGrants).where(eq(oauthGrants.clientName, 'Test app')).limit(1); expect(g).toBeDefined()
    expect((await useTool(a.access_token, 'view_cart')).bad).toBe(false)
  })
})
