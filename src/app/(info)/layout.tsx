import Link from 'next/link'
import type { ReactNode } from 'react'
import { Mark } from '@/ui/art'
import './info.css'

export default function Info({ children }: { children: ReactNode }) {
  return (
    <div className="info">
      <header><Link href="/" className="brand"><Mark size={36} />Twiggy Genie</Link><Link href="/genie" className="btn primary">Open Genie</Link></header>
      <main>{children}</main>
      <footer><nav aria-label="Footer"><Link href="/help">Help</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link></nav></footer>
    </div>
  )
}
