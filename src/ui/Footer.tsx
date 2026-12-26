import Link from 'next/link'
import { shelfPath } from '@/domain/shelves'
import { CITIES } from '@/domain/types'
import { SOURCE } from '@/site'
import { Mark } from './art'
import './footer.css'

const LINKS: [string, [string, string][]][] = [
  ['Order', [['Browse the menu', '/menu'], ['Ask Genie', '/genie'], ['Your orders', '/orders'], ['Invite a friend', '/genie?invite']]],
  ['Go straight to', [['Biryani', shelfPath('Biryani')], ['Dosa and idli', shelfPath('Dosa, idli')], ['Curries', shelfPath('Curries')], ['Sweets', shelfPath('Sweets')]]],
  ['Help', [['Common questions', '/help'], ['Cancel an order', '/help#cancel'], ['Allergies', '/terms#allergies'], ['Account safety', '/help#safe'], ['Report a problem', `${SOURCE}/issues`]]],
  ['For developers', [['Order from an AI app', '/help#apps'], ['API description', '/openapi.json'], ['System status', '/api/health'], ['Source code', SOURCE]]],
]
const LEGAL: [string, string][] = [['Privacy', '/privacy'], ['Terms', '/terms'], ['Cookies and permissions', '/cookies'], ['Cancelling and refunds', '/terms#cancel']]
const to = ([text, href]: [string, string]) => <li key={href}>{/^(https|\/api|\/openapi)/.test(href) ? <a href={href} rel="noreferrer">{text}</a> : <Link href={href} prefetch={false}>{text}</Link>}</li>

export function Footer({ counts }: { counts: { restaurants: number; dishes: number } }) {
  return (
    <footer className="site-end">
      <div className="end-in">
        <div className="end-brand"><Link href="/" prefetch={false} className="brand"><Mark size={44} />Twiggy</Link><p>Say it in one sentence, or pick it yourself. Nothing is ordered before you say yes.</p></div>
        <nav aria-label="Footer">{LINKS.map(([title, links]) => <section key={title}><h3>{title}</h3><ul>{links.map(to)}</ul></section>)}</nav>
        <p className="end-note">Twiggy is a demo in {CITIES.slice(0, -1).join(', ')} and {CITIES.at(-1)}. Its {counts.restaurants} restaurants, {counts.dishes.toLocaleString('en-IN')} dishes, prices and deliveries are simulated, and no real money or food changes hands. If an allergy is serious, always check with the restaurant. Area names come from <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">OpenStreetMap</a>.</p>
        <ul className="end-legal" aria-label="Legal">{LEGAL.map(to)}</ul>
      </div>
    </footer>
  )
}
