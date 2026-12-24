'use client'
import { Mark } from '@/ui/art'

/** A reload also helps when a new version went live while this page was open. */
export default function Problem() { return <main className="gate"><div className="setup"><Mark size={52} /><h1>This page stopped working</h1><p>Your cart and orders are safe on the server.</p><button className="btn primary" onClick={() => location.reload()}>Try again</button></div></main> }
