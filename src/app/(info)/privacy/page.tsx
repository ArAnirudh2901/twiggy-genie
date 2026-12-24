import type { Metadata } from 'next'
import Link from 'next/link'
import { SOURCE } from '@/site'

export const metadata: Metadata = { title: 'Privacy', description: 'What Twiggy Genie keeps, who sees it and how to delete it.', alternates: { canonical: '/privacy' } }
export default function Page() {
  return (
    <>
      <h1>Privacy</h1>
      <p>Twiggy is a demo. It sells nothing, shows no ads and has no trackers. This page says what it keeps and who else sees it. Last changed on 24 December 2026.</p>
      <h2>What we keep</h2>
      <ul>
        <li>Your food rules, city, usual budget and the dishes you mark.</li>
        <li>Your name, email and delivery address, if you sign up. Your password is stored only as a scrypt hash, which cannot be turned back into the password.</li>
        <li>Your exact location, only if you press “Use my location”. It is used for delivery times.</li>
        <li>Your chats, tiffin, week plan and orders.</li>
        <li>Counts of requests, to stop abuse. Your network address is stored only as a hash.</li>
      </ul>
      <h2>What Google’s AI sees</h2>
      <p>Genie sends Google Gemini what you type or say, your food rules, your tiffin and the dishes it found. It does not add your name, email or address, so avoid typing them in the chat. We use Gemini’s free plan, and Google may use that content to improve its products, which can include people reading it.</p>
      <p>Your voice goes to Google only while the microphone button is on. We do not keep the recording.</p>
      <h2>Who else handles it</h2>
      <ul>
        <li>Vercel runs the site and Neon stores the database, both in Singapore.</li>
        <li>With “Continue with Google”, Google tells us your name and email. We ask for nothing else in your Google account.</li>
        <li>Friends with your group link see your first name, the kitchen’s menu and the dishes in that one tiffin. They never see your address, email, budget or allergies.</li>
        <li>An app you connect with a token can order as you and see your tiffin and orders. Creating a new token switches the old one off.</li>
      </ul>
      <h2>How long</h2>
      <ul>
        <li>Your account, chats and orders stay until you delete them.</li>
        <li>An incognito chat goes when you end it, or after an hour unused. Its order record stays until you delete your account.</li>
        <li>A guest who never ordered is deleted once the 30-day login has ended.</li>
        <li>Technical records of AI answers go after 30 days. They hold timings and counts, not what you wrote.</li>
      </ul>
      <h2>Your choices</h2>
      <p>In <Link href="/genie?profile">your profile</Link> you can change your details, download everything we keep, log out every other browser and app, or delete the account at once. Our database provider can hold older copies for a short time after that.</p>
      <h2>Cookies</h2>
      <p>One cookie keeps you logged in. Two short-lived ones carry you through Google login. There are no others.</p>
      <h2>Questions</h2>
      <p>Open an issue on <a href={`${SOURCE}/issues`} rel="noreferrer">GitHub</a>. Issues are public, so leave personal details out.</p>
    </>
  )
}
