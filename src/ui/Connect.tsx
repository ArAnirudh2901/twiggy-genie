'use client'
import { useState } from 'react'
import { api } from './api'

const Snippet = ({ title, code }: { title: string; code: string }) => { const [ok, setOk] = useState(false); return <div className="snippet"><div><h3>{title}</h3><button className="btn quiet" onClick={() => void navigator.clipboard.writeText(code).then(() => { setOk(true); setTimeout(() => setOk(false), 1600) })}>{ok ? 'Copied' : 'Copy'}</button></div><pre tabIndex={0}><code>{code}</code></pre></div> }
const json = (o: object) => JSON.stringify(o, null, 2)
const APPS = ['Claude', 'Claude Code', 'Codex', 'ChatGPT', 'Cursor', 'Another app'] as const
function Steps({ app, url }: { app: (typeof APPS)[number]; url: string }) {
  if (app === 'Claude Code') return <><Snippet title="Run in a terminal" code={`claude mcp add --transport http --scope user twiggy ${url}`} /><Snippet title="Then log in" code="claude mcp login twiggy" /></>
  if (app === 'Codex') return <><Snippet title="Run in a terminal" code={`codex mcp add twiggy --url ${url}`} /><Snippet title="Then log in, if it did not ask" code="codex mcp login twiggy" /><p className="fine">The Codex app and its editor extension use the same settings.</p></>
  if (app === 'Cursor') return <><Snippet title="Put in .cursor/mcp.json" code={json({ mcpServers: { twiggy: { url } } })} /><p className="fine">Then open Cursor’s MCP settings and log in to twiggy.</p></>
  return <><Snippet title="Address" code={url} /><p className="fine">{app === 'Claude' ? 'Open Settings, then Connectors, and add a custom connector with this address.' : app === 'ChatGPT' ? 'On the ChatGPT website, open Plugins, press the plus button, choose “Add custom MCP server”, paste this address and pick OAuth. OpenAI lists this for Business, Enterprise and Edu plans, and an admin may have to allow it.' : 'Add it as a remote MCP server, also called Streamable HTTP. The app must support MCP login with OAuth.'}</p></>
}
/** The normal way is the address alone: the app opens our login page by itself. A pasted token is for apps that cannot do that. */
export function Connect({ member, onSignUp }: { member: boolean; onSignUp: () => void }) {
  const [app, setApp] = useState<(typeof APPS)[number]>('Claude'), [token, setToken] = useState(''), [error, setError] = useState(''), url = `${location.origin}/mcp`, header = `Bearer ${token}`
  return (
    <div className="connect">
      <p>Order from the AI app you already use. It opens a page here, you log in and say yes, and that is all.</p>
      {!member && <><p className="warn">You need an account first, because nobody could get back into a guest’s.</p><button className="btn primary wide" onClick={onSignUp}>Sign up</button></>}
      <fieldset className="field"><legend>Which app?</legend><div className="picks">{APPS.map(a => <label key={a} className="pick"><input type="radio" name="app" checked={a === app} onChange={() => setApp(a)} /><span>{a}</span></label>)}</div></fieldset>
      <Steps key={app} app={app} url={url} />
      <details className="old-way"><summary>My app cannot open a login page</summary>
        <div className="connect">{!token ? <><p>Create a token and paste it into the app. It acts as you until you end it in your profile. A new token switches off the previous one.</p>{error && <p className="error" role="alert">{error}</p>}<button className="btn quiet" onClick={() => void api<{ token: string }>('/api/mcp-token', {}).then(r => setToken(r.token), e => setError(e.message))}>Create token</button></> : <>
          <p className="warn">Copy it now. It is shown only once, and anyone who has it can order as you.</p>
          <Snippet title="Token" code={token} />
          <Snippet title="As a header" code={json({ mcpServers: { twiggy: { url, headers: { Authorization: header } } } })} />
        </>}</div>
      </details>
    </div>
  )
}
