'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { choose } from './session'
import './notice.css'

// The start script marks the page with "ask" before it is drawn, so the note never flashes for someone who has answered.
export function CookieNote() {
  if (usePathname() === '/cookies') return null
  return (
    <aside className="cookie-note" aria-label="Cookies">
      <p><b>No ads, no trackers.</b> May Twiggy remember your city and your answer about location for next time? <Link href="/cookies" prefetch={false}>What is kept</Link></p>
      <div><button className="btn quiet" onClick={() => choose('needed')}>No, thanks</button><button className="btn quiet" onClick={() => choose('all')}>Yes, remember</button></div>
    </aside>
  )
}
