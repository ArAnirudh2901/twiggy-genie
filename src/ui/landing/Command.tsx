'use client'
import { useState, useSyncExternalStore } from 'react'

const never = () => () => {}
/** The real setup command, with this site's own address filled in. */
export function Command() {
  const origin = useSyncExternalStore(never, () => location.origin, () => ''), [note, setNote] = useState('Copy'), code = `claude mcp add --transport http twiggy ${origin}/mcp --header "Authorization: Bearer YOUR_TOKEN"`
  return <div className="command"><pre tabIndex={0}><code>{code}</code></pre><button type="button" className="btn quiet" onClick={() => void navigator.clipboard.writeText(code).then(() => setNote('Copied'), () => setNote('Select and copy it')).then(() => setTimeout(() => setNote('Copy'), 1800))}>{note}</button></div>
}
