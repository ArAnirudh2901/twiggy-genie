'use client'
import { useState } from 'react'
import { api } from './api'

const Snippet = ({ title, code }: { title: string; code: string }) => { const [ok, setOk] = useState(false); return <div className="snippet"><div><h3>{title}</h3><button className="btn quiet" onClick={() => void navigator.clipboard.writeText(code).then(() => { setOk(true); setTimeout(() => setOk(false), 1600) })}>{ok ? 'Copied' : 'Copy'}</button></div><pre tabIndex={0}><code>{code}</code></pre></div> }
const json = (o: object) => JSON.stringify(o, null, 2)
const APPS = ['Claude', 'Claude Code', 'ChatGPT', 'Codex', 'Cursor (Grok Build)', 'VS Code', 'Gemini CLI', 'Antigravity', 'Another app'] as const
function Steps({ app, url }: { app: (typeof APPS)[number]; url: string }) {
  if (app === 'Claude Code') return <><Snippet title="Run in a terminal" code={`claude mcp add --transport http --scope user twiggy ${url}`} /><Snippet title="Then log in" code="claude mcp login twiggy" /></>
  if (app === 'Codex') return <><Snippet title="Run in a terminal" code={`codex mcp add twiggy --url ${url}`} /><Snippet title="Then log in, if it did not ask" code="codex mcp login twiggy" /><p className="fine">The Codex app and its editor extension use the same settings.</p></>
  if (app === 'Cursor (Grok Build)') return <><Snippet title="Put in .cursor/mcp.json" code={json({ mcpServers: { twiggy: { url } } })} /><p className="fine">Then open its MCP settings and log in to twiggy. In a terminal: cursor-agent mcp login twiggy.</p></>
  if (app === 'Antigravity') return <><Snippet title="Put in ~/.gemini/config/mcp_config.json" code={json({ mcpServers: { twiggy: { serverUrl: url } } })} /><p className="fine">Then open Plugins, Installed, MCP Servers and press Authenticate. After you log in, copy the code you get into Antigravity within five minutes.</p></>
  if (app === 'Gemini CLI') return <><Snippet title="Run in a terminal" code={`gemini mcp add --transport http --scope user twiggy ${url}`} /><Snippet title="Then type this inside Gemini" code="/mcp auth twiggy" /><p className="fine">For Qwen Code, write qwen instead of gemini. It opens the login page by itself.</p></>
  if (app === 'Another app') return <><Snippet title="Address" code={url} /><p className="fine">Add it as a remote MCP server, also called Streamable HTTP. The app opens our login page by itself.</p><Snippet title="If the app only starts local programs" code={json({ mcpServers: { twiggy: { command: 'npx', args: ['-y', 'mcp-remote', url] } } })} /><p className="fine">This needs Node.js. It opens the same login page.</p><Snippet title="If the app has no MCP at all" code={`${location.origin}/openapi.json`} /><p className="fine">Import this OpenAPI file as an action or tool, and use a token from below as its bearer key.</p></>
  return <><Snippet title="Address" code={url} /><p className="fine">{app === 'Claude' ? 'Open Settings, then Connectors, and add a custom connector with this address.' : app === 'ChatGPT' ? 'On the ChatGPT website, open Plugins, press Add, choose “Add custom MCP server”, paste this address and pick OAuth. If that choice is missing, your plan or an admin has it switched off.' : 'Open the Command Palette, run “MCP: Add Server”, choose HTTP and paste this address. VS Code then asks you to log in. If it does not, send one chat message first.'}</p></>
}
/** The normal way is the address alone: the app opens our login page by itself. A pasted token is for apps that cannot do that. */
export function Connect({ member, onSignUp }: { member: boolean; onSignUp: () => void }) {
  const [app, setApp] = useState<(typeof APPS)[number]>('Claude'), [token, setToken] = useState(''), [error, setError] = useState(''), url = `${location.origin}/mcp`, header = `Bearer ${token}`
  return (
    <div className="connect">
      <p>Order from the AI app you already use. It opens a page here, and you log in and say yes. An order it wants to place or cancel then waits until you approve it on this site.</p>
      {!member && <><p className="warn">You need an account first, because nobody could get back into a guest’s.</p><button className="btn primary wide" onClick={onSignUp}>Sign up</button></>}
      <fieldset className="field"><legend>Which app?</legend><div className="picks">{APPS.map(a => <label key={a} className="pick"><input type="radio" name="app" checked={a === app} onChange={() => setApp(a)} /><span>{a}</span></label>)}</div></fieldset>
      <Steps key={app} app={app} url={url} />
      <details className="old-way"><summary>My app cannot open a login page</summary>
        <div className="connect">{!token ? <><p>Create a token and paste it into the app. It acts as you until you end it in your profile. A new token switches off the previous one.</p>{error && <p className="error" role="alert">{error}</p>}<button className="btn quiet" onClick={() => void api<{ token: string }>('/api/mcp-token', {}).then(r => setToken(r.token), e => setError(e.message))}>Create token</button></> : <>
          <p className="warn">Copy it now. It is shown only once, and anyone who has it can see your orders and fill your tiffin.</p>
          <Snippet title="Token" code={token} />
          <Snippet title="As a header" code={json({ mcpServers: { twiggy: { url, headers: { Authorization: header } } } })} />
        </>}</div>
      </details>
    </div>
  )
}
