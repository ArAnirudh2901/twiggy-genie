import Link from 'next/link'
import type { ReactNode } from 'react'
import { counts } from '@/server/landing'
import { Mark } from '@/ui/art'
import { CookieNote } from '@/ui/CookieNote'
import { Footer } from '@/ui/Footer'
import './info.css'

export default function Info({ children }: { children: ReactNode }) {
  return (
    <><div className="info">
      <header><Link href="/" prefetch={false} className="brand"><Mark size={36} />Twiggy</Link><Link href="/menu" className="btn primary">See the menu</Link></header>
      <main>{children}</main>
    </div><Footer counts={counts} /><CookieNote /></>
  )
}
