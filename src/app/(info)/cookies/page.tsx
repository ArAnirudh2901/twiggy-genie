import type { Metadata } from 'next'
import Link from 'next/link'
import { Erase, Permissions, Remember } from '@/ui/Choices'
import { KEPT, type Kept } from '@/ui/kept'

export const metadata: Metadata = { title: 'Cookies and permissions', description: 'Every cookie and note Twiggy puts in your browser, what it may ask to use, and how to change or erase it.', alternates: { canonical: '/cookies' } }
const LISTS: [Kept['where'], string][] = [['cookie', 'Cookies'], ['browser', 'Notes that stay in the browser'], ['tab', 'Notes that go when you close the tab']]
export default function Page() {
  return (
    <>
      <h1>Cookies and permissions</h1>
      <p>Twiggy has no ads and no trackers, and nobody else puts cookies here. What it needs to work is always on. The rest is your choice, and you can change it at any time. Last changed on 26 December 2026.</p>
      <Remember />
      <h2 id="permissions">What Twiggy may ask to use</h2>
      <p>Your browser asks you each time something new is needed, and Twiggy works without any of the three.</p>
      <Permissions />
      <p>The site shuts itself out of your camera, USB devices and browser payments. A passkey uses your fingerprint, face or screen lock only when you press its button, and none of them leaves your device.</p>
      <h2 id="list">Everything Twiggy keeps in your browser</h2>
      {LISTS.map(([where, title]) => <section key={where} className="kept"><h3>{title}</h3><ul>{KEPT.filter(k => k.where === where).map(k => <li key={k.name}><code>{k.name}</code><p>{k.why}{k.optional && <b> Optional.</b>}</p><small>{k.until}</small></li>)}</ul></section>)}
      <h2 id="erase">Start again</h2>
      <Erase />
      <p>What Twiggy keeps on its servers is on the <Link href="/privacy">privacy page</Link>.</p>
    </>
  )
}
