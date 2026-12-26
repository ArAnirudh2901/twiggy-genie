import type { Metadata } from 'next'
import Link from 'next/link'
import { SOURCE } from '@/site'

export const metadata: Metadata = { title: 'Privacy', description: 'What Twiggy Genie keeps, who sees it and how to delete it.', alternates: { canonical: '/privacy' } }
export default function Page() {
  return (
    <>
      <h1>Privacy</h1>
      <p>Twiggy is a demo. It sells nothing, shows no ads and has no trackers. This page says what it keeps and who else sees it. Last changed on 25 December 2026.</p>
      <h2>What we keep</h2>
      <ul>
        <li>Your food rules, city, usual budget and the dishes you mark.</li>
        <li>Your name and email, if you sign up. Your password is stored only as a scrypt hash, which cannot be turned back into the password.</li>
        <li>Up to eight delivery addresses you typed, each with its location and the name of the person it is for. We need them to deliver and to work out the time.</li>
        <li>Your device’s location, only if you allow it when the browser asks. It fills in the city and the delivery spot. You can say no and search for an area instead.</li>
        <li>Your invitation code, who joined with it, and the coupons you earned.</li>
        <li>The browsers and apps that are logged in to your account, and when each was last used.</li>
        <li>Your passkeys, if you made any: the public half of the key, the name of the browser, and when it was made and last used. Your fingerprint, face and PIN never leave your device.</li>
        <li>Your chats, tiffin, week plan and orders.</li>
        <li>Counts of requests, to stop abuse. Your network address is stored only as a hash.</li>
      </ul>
      <h2>What the AI sees</h2>
      <p>Genie sends Google Gemini what you type or say, your food rules, your tiffin and the dishes it found. It does not add your name, email or address. Email addresses and Indian mobile numbers that you type are taken out first. Anything else you type is sent, so avoid other personal details in the chat. We use Gemini’s free plan, and Google may use that content to improve its products, which can include people reading it.</p>
      <p>If Google does not answer, the same content can go to a second company, Groq, when that backup is switched on.</p>
      <p>Your voice goes to Google, or to Groq as the backup, only while the microphone button is on. In browsers that cannot record, the browser’s maker turns it into text instead. We do not keep the recording.</p>
      <h2>Who else handles it</h2>
      <ul>
        <li>Vercel runs the site and Neon stores the database, both in Singapore.</li>
        <li>With “Continue with Google”, Google tells us your name and email. We ask for nothing else in your Google account.</li>
        <li>Photon, a free map search run by komoot, gets the area name you search for. When you let Twiggy use your location, it gets that spot, so that we can fill in your street and, if the map knows it, your house number. It never gets who you are, your flat number or the address you save.</li>
        <li>Friends with your group link see your first name, the kitchen’s menu and the dishes in that one tiffin. They never see your address, email, budget or allergies.</li>
        <li>An app you connect can see your orders, food rules and delivery address, but no list ever shows it your incognito orders. It can open one only with the number of that order, which it has if it placed the order itself. It can ask to order, to cancel or to change your profile, and each of these waits for your yes on this site. End it in your profile at any time. It also ends by itself after 90 days.</li>
      </ul>
      <h2>How long</h2>
      <ul>
        <li>Your account, chats and orders stay until you delete them.</li>
        <li>An incognito chat goes when you end it, or after an hour unused. Its order record stays until you delete your account. The same goes for an incognito order from an app.</li>
        <li>A visit without an account ends when you close the browser, or after 12 hours. What it held is deleted within about two days.</li>
        <li>Technical records of AI answers go after 30 days. They hold timings and counts, not what you wrote.</li>
      </ul>
      <h2>Your choices</h2>
      <p>In <Link href="/genie?profile">your profile</Link> you can change your details, download everything we keep, end any browser or app, or delete the account at once. Our database provider can hold older copies for a short time after that.</p>
      <h2>Cookies</h2>
      <p>One cookie keeps you logged in. If you are new and use Google login, a second one lasts up to twenty minutes, until you have given your food rules. There are no others. Your browser also keeps a secret key that cannot be copied out of it, so a stolen cookie alone opens nothing.</p>
      <h2>Questions</h2>
      <p>Open an issue on <a href={`${SOURCE}/issues`} rel="noreferrer">GitHub</a>. Issues are public, so leave personal details out.</p>
    </>
  )
}
