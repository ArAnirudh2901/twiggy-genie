import type { Metadata } from 'next'
import Link from 'next/link'
import { HOST, SOURCE } from '@/site'

export const metadata: Metadata = { title: 'Help', description: 'How to order, change, cancel and share with Twiggy, and how to keep your account safe.', alternates: { canonical: '/help' } }
export default function Page() {
  return (
    <>
      <h1>Help</h1>
      <h2>How do I order?</h2>
      <p>There are two ways. On the <Link href="/menu">menu</Link> you pick the dishes yourself and press “Show my bill”. Or you ask <Link href="/genie">Genie</Link>, our chatbot: say what you want the way you would to a friend, such as “something spicy under ₹300, no peanuts”. Either way you check the bill and say yes. Nothing is ordered before that yes. Large orders, and orders above your usual budget, ask twice.</p>
      <h2 id="cancel">Can I cancel?</h2>
      <p>Yes, for 3 minutes after you order. Then the kitchen starts. The order shows the time you have left next to “Cancel order”, or you can tell Genie.</p>
      <h2>Do I need an account?</h2>
      <p>Not to look around: you can read the menu, ask Genie and see the full bill. To place an order you sign up or log in. Your open chat and tiffin come along. Orders, invoices and saved chats belong to an account, so nobody else sees them.</p>
      <h2>Where is my order?</h2>
      <p>Right after you order, the page shows it live, step by step. Later, open <Link href="/orders">Orders</Link> and press the order. It shows every step with its time, for your earlier orders too. “Open invoice” gives you a bill to print or save. You can also ask Genie to show your last invoice.</p>
      <h2>How do I hide an order?</h2>
      <p>Press “Incognito” in a new chat, or tick “Keep this order incognito” when you approve an order from an app. It stays out of your orders, usual dishes and savings. Keep the number of an order from an app, because only that number finds it again, at the end of the Orders page.</p>
      <h2>Why can I not find a dish?</h2>
      <p>The menu and Genie hide dishes that break your diet or contain something you avoid, and kitchens that are closed or in another city. If no kitchen in your city sells a dish, Genie tells you which cities do. Change your food rules in <Link href="/genie?profile">your profile</Link>, or tell Genie, such as “add peanut to my allergies”.</p>
      <h2>Can I order for someone else?</h2>
      <p>Yes. Press the address at the top, choose “For someone else”, and give their name, address and area. Your own address stays saved.</p>
      <h2>How do I get ₹200 for inviting a friend?</h2>
      <p>Share your code from <Link href="/genie?invite">Invite friends</Link>. The coupon is yours when a new friend continues with Google and their first order of ₹299 or more arrives. It takes ₹200 off a bill of ₹499 or more, once, within 60 days. You can earn up to 10 in 30 days.</p>
      <h2 id="apps">Which AI apps can I order from?</h2>
      <p>Any app that can add a remote MCP server, such as Claude, ChatGPT, Codex, Cursor, VS Code or Gemini CLI. Choose “Use Twiggy in your AI app” in your profile, pick the app and follow its steps. Under “Another app” there is also a way for apps without MCP. The app opens a page here, you log in, and you say yes. Say yes only if you started it yourself.</p>
      <h2>Why does Twiggy ask for my fingerprint?</h2>
      <p>An order from an AI app is placed only after you check the bill on this site and confirm it with a passkey, which is your fingerprint, your face or your screen lock. So an app cannot order by itself. Twiggy never sees your fingerprint or face. If you lost the passkey, remove it in <Link href="/genie?profile">your profile</Link>. That takes a day, and you can order in the chat here until then.</p>
      <h2>How do I order with friends?</h2>
      <p>Put one dish in the tiffin and press “Order with friends”. The link opens only that tiffin. It works for six hours, or until you make a new one. Your friends can change only what they added themselves.</p>
      <h2>Is a real delivery coming?</h2>
      <p>No. This is a demo, so nobody cooks or rides. The times are real estimates: the kitchen’s own cooking time, plus the ride to your address in that city’s usual traffic at that hour.</p>
      <h2 id="safe">How do I keep my account safe?</h2>
      <ul>
        <li>Check the address before you type a password. The real site is <strong>{HOST}</strong>.</li>
        <li>We never send login links and never ask for your password or a code in a message. Treat any that do as fake.</li>
        <li>Your login is not part of any address, so sending someone a page from your browser does not log them in as you. A copied cookie does not work in another browser either.</li>
        <li>If you think someone got in, open your profile, choose “Log out everywhere else”, then change your password.</li>
      </ul>
      <h2>I forgot my password</h2>
      <p>A password cannot be reset yet. If your account uses a Gmail or Google Workspace address, “Continue with Google” lets you in.</p>
      <h2>Something is broken</h2>
      <p>Open an issue on <a href={`${SOURCE}/issues`} rel="noreferrer">GitHub</a>. For a security problem, use <a href={`${SOURCE}/security`} rel="noreferrer">its security page</a> and leave the details out of public issues.</p>
    </>
  )
}
