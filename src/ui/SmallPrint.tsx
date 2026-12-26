import Link from 'next/link'

export const SmallPrint = () => <nav className="small-print" aria-label="About Twiggy"><Link href="/help" prefetch={false}>Help</Link><Link href="/privacy" prefetch={false}>Privacy</Link><Link href="/terms" prefetch={false}>Terms</Link><Link href="/cookies" prefetch={false}>Cookies and permissions</Link></nav>
