'use client'
import { useState } from 'react'
import { api } from './api'

const Snippet = ({ title, code }: { title: string; code: string }) => { const [ok, setOk] = useState(false); return <div className="snippet"><div><h3>{title}</h3><button className="btn quiet" onClick={() => void navigator.clipboard.writeText(code).then(() => { setOk(true); setTimeout(() => setOk(false), 1600) })}>{ok ? 'Copied' : 'Copy'}</button></div><pre tabIndex={0}><code>{code}</code></pre></div> }
export function Connect() {
  const [token, setToken] = useState(''), [error, setError] = useState(''), url = `${location.origin}/mcp`
  if (!token) return <div className="connect"><p>Create a token to order from any app that supports MCP. It acts as you, with your diet, allergies and budget, and still needs your yes before every order.</p><p className="fine">Creating a new token switches off the previous one.</p>{error && <p className="error" role="alert">{error}</p>}<button className="btn primary wide" onClick={() => void api<{ token: string }>('/api/mcp-token', {}).then(r => setToken(r.token), e => setError(e.message))}>Create token</button></div>
  const header = `Bearer ${token}`
  return (
    <div className="connect">
      <p className="warn">Copy it now. It is shown only once, and anyone who has it can order as you.</p>
      <Snippet title="Token" code={token} />
      <Snippet title="Claude Code" code={`claude mcp add --transport http twiggy ${url} --header "Authorization: ${header}"`} />
      <Snippet title="Cursor (.cursor/mcp.json)" code={JSON.stringify({ mcpServers: { twiggy: { url, headers: { Authorization: header } } } }, null, 2)} />
      <Snippet title="Claude Desktop (claude_desktop_config.json)" code={JSON.stringify({ mcpServers: { twiggy: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH}'], env: { AUTH: header } } } }, null, 2)} />
    </div>
  )
}
