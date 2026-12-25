import type { Metadata } from 'next'
import { hasGoogle } from '@/server/google'
import { ConnectApp } from '@/ui/ConnectApp'

export const metadata: Metadata = { title: 'Connect an app', robots: { index: false }, referrer: 'no-referrer' }
export default function Page() { return <ConnectApp google={hasGoogle()} /> }
