import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Terms', description: 'The rules for using Twiggy, a simulated food ordering demo.', alternates: { canonical: '/terms' } }
export default function Page() {
  return (
    <>
      <h1>Terms</h1>
      <p>By using Twiggy you accept these terms. Last changed on 26 December 2026.</p>
      <h2>This is a demo</h2>
      <p>The restaurants, dishes, prices, discounts and deliveries are simulated. No money is taken and no food arrives.</p>
      <h2 id="allergies">Allergies</h2>
      <p>Genie hides dishes that list something you avoid, using the data it was given. That data can be wrong or incomplete. Never use Twiggy to decide whether real food is safe for you.</p>
      <h2>AI answers</h2>
      <p>Genie uses AI to work out what you ask for, and it can misunderstand you. The bill is worked out by ordinary code, and an order is placed only after you say yes to it.</p>
      <h2 id="cancel">Cancelling and refunds</h2>
      <p>You can cancel an order for 3 minutes after you place it. After that the kitchen has started. No money is ever taken, so there is nothing to pay back.</p>
      <h2>Your account</h2>
      <ul>
        <li>Keep your password and any app token to yourself. Whoever has them can order as you.</li>
        <li>Do not try to reach other people’s data, get around the limits or overload the site.</li>
        <li>We may block accounts that do.</li>
      </ul>
      <h2>No promise</h2>
      <p>The site is free and comes as it is. It can change, stop or lose data at any time.</p>
      <p>What we keep about you is on the <Link href="/privacy">privacy page</Link>, and what stays in your browser is on the <Link href="/cookies">cookies page</Link>.</p>
    </>
  )
}
