import type { Metadata } from 'next'
import { sql } from 'drizzle-orm'
import { connection } from 'next/server'
import Link from 'next/link'
import { PRICE } from '@/server/agent/models'
import { PROMPT_VERSION } from '@/server/agent/prompt'
import { getDb } from '@/server/db/client'
import { traces } from '@/server/db/schema'
import { Mark } from '@/ui/art'

export const metadata: Metadata = { title: 'How Genie is doing' }
const secs = (ms: unknown) => `${(Number(ms ?? 0) / 1000).toFixed(2)} s`
/** Totals only. Traces hold no message text, names or addresses. The page is open to all, so the totals are counted at most once a minute per server. */
let counted: { at: number; totals: ReturnType<typeof count> } | undefined
async function count() {
  const db = await getDb(), week = sql`${traces.createdAt} > now() - interval '7 days'`
  const rows = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: Record<string, unknown>[] }).rows
  return Promise.all([
    rows(sql`select ${traces.model} as model, ${traces.promptVersion} as prompt, count(*)::int as turns, sum(${traces.llmCalls})::int as calls, percentile_cont(0.5) within group (order by ${traces.latencyMs}) as p50, percentile_cont(0.95) within group (order by ${traces.latencyMs}) as p95, sum(${traces.inputTokens})::int as tin, sum(${traces.outputTokens})::int as tout from ${traces} where ${week} group by 1, 2 order by 3 desc limit 12`),
    rows(sql`select ${traces.outcome} as name, count(*)::int as n from ${traces} where ${week} group by 1 order by 2 desc`),
    rows(sql`select g as name, count(*)::int as n from ${traces}, jsonb_array_elements_text(${traces.guards}) g where ${week} group by 1 order by 2 desc limit 12`),
  ])
}
export default async function Ops() {
  await connection()
  if (!counted || Date.now() - counted.at > 60_000) { const totals = count(); counted = { at: Date.now(), totals }; totals.catch(() => { counted = undefined }) }
  const [models, outcomes, guards] = await counted.totals
  const cost = models.reduce((s, m) => { const [i, o] = PRICE[String(m.model)] ?? [0, 0]; return s + (Number(m.tin) * i + Number(m.tout) * o) / 1e6 }, 0)
  const List = ({ title, items, none }: { title: string; items: Record<string, unknown>[]; none: string }) => <section><h2>{title}</h2>{items.length ? <table><tbody>{items.map(r => <tr key={String(r.name)}><td>{String(r.name)}</td><td>{String(r.n)}</td></tr>)}</tbody></table> : <p>{none}</p>}</section>
  return (
    <main className="ops">
      <Link href="/" className="brand"><Mark size={34} />Twiggy Genie</Link>
      <div><h1>How Genie is doing</h1><p>Last 7 days. Current prompt {PROMPT_VERSION}. AI use would have cost ${cost.toFixed(4)} at list price; it runs on the free tier.</p></div>
      <section><h2>Speed by model</h2><div className="scroll"><table><thead><tr><th>Model</th><th>Prompt</th><th>Turns</th><th>AI calls</th><th>Median</th><th>95th percentile</th></tr></thead><tbody>{models.map(m => <tr key={`${m.model}${m.prompt}`}><td>{m.model === 'code' ? 'No AI needed' : String(m.model)}</td><td>{String(m.prompt)}</td><td>{String(m.turns)}</td><td>{String(m.calls)}</td><td>{secs(m.p50)}</td><td>{secs(m.p95)}</td></tr>)}</tbody></table></div></section>
      <List title="How turns ended" items={outcomes} none="No conversations yet." />
      <List title="What the guards stopped" items={guards} none="Nothing had to be stopped." />
    </main>
  )
}
