import type { Metadata } from 'next'
import Link from 'next/link'
import { HOST, SOURCE } from '@/site'

export const metadata: Metadata = { title: 'Help', description: 'How to order, change, cancel and share with Twiggy Genie, and how to keep your account safe.', alternates: { canonical: '/help' } }
export default function Page() {
  return (
    <>
      <h1>Help</h1>
      <h2>How do I order?</h2>
      <p>Say what you want the way you would to a friend, such as “something spicy under ₹300, no peanuts”. Pick a dish, check the bill, and say yes. Nothing is ordered before that yes. Large orders, and orders above your usual budget, ask twice.</p>
      <h2>Can I cancel?</h2>
      <p>Yes, until the kitchen starts cooking. Press “Cancel order” under the order, or tell Genie.</p>
      <h2>Why can I not find a dish?</h2>
      <p>Genie hides dishes that break your diet or contain something you avoid, and kitchens that are closed or in another city. Change your food rules in <Link href="/genie?profile">your profile</Link>.</p>
      <h2>How do I order with friends?</h2>
      <p>Put one dish in the tiffin and press “Order with friends”. The link opens only that tiffin. It works for six hours, or until you make a new one. Your friends can change only what they added themselves.</p>
      <h2>Is a real delivery coming?</h2>
      <p>No. This is a demo, so deliveries are simulated and run fast.</p>
      <h2>How do I keep my account safe?</h2>
      <ul>
        <li>Check the address before you type a password. The real site is <strong>{HOST}</strong>.</li>
        <li>We never send login links and never ask for your password or a code in a message. Treat any that do as fake.</li>
        <li>Your login is not part of any address, so sending someone a page from your browser does not log them in as you.</li>
        <li>If you think someone got in, open your profile, choose “Log out everywhere else”, then change your password.</li>
      </ul>
      <h2>I forgot my password</h2>
      <p>A password cannot be reset yet. If your account uses a Gmail or Google Workspace address, “Continue with Google” lets you in.</p>
      <h2>Something is broken</h2>
      <p>Open an issue on <a href={`${SOURCE}/issues`} rel="noreferrer">GitHub</a>. For a security problem, use <a href={`${SOURCE}/security`} rel="noreferrer">its security page</a> and leave the details out of public issues.</p>
    </>
  )
}
