import type { Metadata } from 'next'
import { hasGoogle } from '@/server/google'
import { Genie } from '@/ui/Genie'

export const metadata: Metadata = { title: 'Your orders', robots: { index: false } }
export default function Page() { return <Genie google={hasGoogle()} start="orders" /> }
