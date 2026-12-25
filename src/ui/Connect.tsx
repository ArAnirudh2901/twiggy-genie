'use client'
import { useState } from 'react'
import { api } from './api'

const Snippet = ({ title, code }: { title: string; code: string }) => { const [ok, setOk] = useState(false); return <div className="snippet"><div><h3>{title}</h3><button className="btn quiet" onClick={() => void navigator.clipboard.writeText(code).then(() => { setOk(true); setTimeout(() => setOk(false), 1600) })}>{ok ? 'Copied' : 'Copy'}</button></div><pre tabIndex={0}><code>{code}</code></pre></div> }
const json = (o: object) => JSON.stringify(o, null, 2)
/** The normal way is the address alone: the app opens our login page by itself. A pasted token is for apps that cannot do that. */
export function Connect({ member, onSignUp }: { member: boolean; onSignUp: () => void }) {
  const [token, setToken] = useState(''), [error, setError] = useState(''), url = `${location.origin}/mcp`, header = `Bearer ${token}`
  return (
    <div className="connect">
      <p>Add this address to an app that supports MCP. The app opens a page here, you continue with Google and say yes, and then you can order from it.</p>
      {!member && <><p className="warn">You need an account first, because nobody could get back into a guest’s.</p><button className="btn primary wide" onClick={onSignUp}>Sign up</button></>}
      <Snippet title="Address" code={url} />
      <p className="fine">In Claude, open Settings, then Connectors, and add a custom connector with this address.</p>
      <Snippet title="Claude Code" code={`claude mcp add --transport http twiggy ${url}`} />
      <p className="fine">Then type /mcp in Claude Code and choose twiggy to log in.</p>
      <Snippet title="Cursor (.cursor/mcp.json)" code={json({ mcpServers: { twiggy: { url } } })} />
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
