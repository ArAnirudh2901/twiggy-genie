import Link from 'next/link'
import { Mark } from '@/ui/art'

export default function NotFound() { return <main className="gate"><div className="setup"><Mark size={52} /><h1>This page does not exist</h1><p>The link may be old or mistyped.</p><Link href="/menu" className="btn primary">See the menu</Link></div></main> }
