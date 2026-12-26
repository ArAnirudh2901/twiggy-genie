import type { Metadata } from 'next'
import Link from 'next/link'
import { shelfPath, SHELVES } from '@/domain/shelves'
import { CITIES } from '@/domain/types'
import { examplePool } from '@/server/agent/suggest'
import { hasGoogle } from '@/server/google'
import { counts, deals, noMeat, proof, refusals, wall, week } from '@/server/landing'
import { SOURCE } from '@/site'
import { rupees } from '@/ui/api'
import { Mark } from '@/ui/art'
import { Command } from '@/ui/landing/Command'
import { Door } from '@/ui/landing/Door'
import { DealBill } from '@/ui/landing/Deal'
import { Katori } from '@/ui/Katori'
import { Hero } from '@/ui/landing/Hero'
import { Wall } from '@/ui/landing/Wall'
import './landing.css'

export const metadata: Metadata = { title: { absolute: 'Twiggy: order food in one sentence' }, alternates: { canonical: '/' } }

const pool = examplePool()
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const FEAST = ['Chole Bhature', 'Pani Puri', 'Gulab Jamun', 'Idli Sambar']
const TOOLS = ['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart', 'preview_order', 'place_order', 'track_order', 'cancel_order']
const ASKED = ['', 'Allergic to shellfish, asking for prawn curry', 'Asking for something else entirely']
const tested = new Date(proof.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })
const listed = (names: readonly string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])

export default function Home() {
  return (
    <div className="landing">
      <header className="top night">
        <Link href="/" className="brand"><Mark size={40} />Twiggy</Link>
        <nav aria-label="Main"><Link href="/menu">Browse menu</Link><a href="#price">Prices</a><a href="#rules">Food rules</a><Door google={hasGoogle()} /></nav>
      </header>
      <main>
        <Hero pool={pool} />

        <section id="menu" className="part steel pick" aria-labelledby="menu-h">
          <div><h2 id="menu-h">Or pick it yourself</h2><p>Every open kitchen in {CITIES.length} cities, with its dishes, prices and offers. No chat needed.</p><Link href="/menu" className="btn go">Browse the whole menu</Link></div>
          <ul>{SHELVES.map(s => <li key={s.name}><Link href={shelfPath(s.name)}><Katori name={s.picture} size={120} />{s.name}</Link></li>)}</ul>
        </section>

        <section id="price" className="part sun" aria-labelledby="price-h">
          <h2 id="price-h">The final price, first</h2>
          <DealBill deals={deals} />
        </section>

        <section id="rules" className="part" aria-labelledby="rules-h">
          <h2 id="rules-h">Say once what you cannot eat</h2>
          <Wall dishes={wall} />
          <p className="wall-note">Only want kitchens that cook no meat? {listed(noMeat.map(c => `${c.city} has ${c.noMeat}`))} open now.</p>
        </section>

        <section className="part steel weekly" aria-labelledby="week-h">
          <div><h2 id="week-h">Seven dinners for {rupees(week.reduce((sum, d) => sum + d.price, 0))}</h2><p>A vegetarian week in Bengaluru, planned in one tap.</p><p>Friends eating too? Share a link and they add their own dishes to one bill.</p></div>
          <ol className="board">{week.map((d, i) => <li key={d.name}><small>{DAYS[i]}</small><span>{d.name}</span><strong>{rupees(d.price)}</strong></li>)}</ol>
        </section>

        <section className="part night never" aria-labelledby="never-h">
          <h2 id="never-h">It never orders without your yes</h2>
          {refusals.map((r, i) => <figure key={r.user}>{ASKED[i] && <figcaption>{ASKED[i]}</figcaption>}<blockquote className="you">{r.user}</blockquote><blockquote className="said">{r.genie}</blockquote></figure>)}
          <p className="fine">Real replies from our test run on {tested}. {proof.talks} conversations, {proof.broken} broken diet, allergy or budget rules.</p>
        </section>

        <section id="developers" className="part dev" aria-labelledby="dev-h">
          <h2 id="dev-h">Or order from Claude and Cursor</h2>
          <div><p>Twiggy is an MCP server too. Same rules, same bill. Your token is in your profile.</p><Command /><p className="tools">{TOOLS.map(t => <code key={t}>{t}</code>)}</p></div>
        </section>

        <section className="sun last" aria-labelledby="last-h">
          <div className="feast" aria-hidden="true">{FEAST.map(name => <span key={name}><Katori name={name} size={300} /></span>)}</div>
          <h2 id="last-h" lang="hi">भूख लगी है?</h2>
          <div className="ways-in"><Link href="/menu" className="btn go">See the menu</Link><Link href="/genie">or ask Genie</Link></div>
          <div className="road" aria-hidden="true"><span><Mark size={64} /></span></div>
        </section>
      </main>
      <footer className="foot night">
        <p className="brand"><Mark size={40} />Twiggy</p>
        <nav aria-label="Footer"><Link href="/menu">Menu</Link><Link href="/genie">Genie</Link><a href="#price">Prices</a><a href="#rules">Food rules</a><a href="#developers">Developers</a><Link href="/help">Help</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href={SOURCE} rel="noreferrer">Source code</a></nav>
        <p className="fine">Twiggy is a demo in {listed(CITIES)}. Its {counts.restaurants} restaurants, {counts.dishes.toLocaleString('en-IN')} dishes, prices and deliveries are simulated, and no real money or food changes hands. If an allergy is serious, always check with the restaurant.</p>
      </footer>
    </div>
  )
}
