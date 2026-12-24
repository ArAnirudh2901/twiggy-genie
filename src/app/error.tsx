'use client'
import { Mark } from '@/ui/art'

export default function Problem({ reset }: { reset: () => void }) { return <main className="gate"><div className="setup"><Mark size={52} /><h1>This page stopped working</h1><p>Your cart and orders are safe on the server.</p><button className="btn primary" onClick={reset}>Try again</button></div></main> }
