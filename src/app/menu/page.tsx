import type { Metadata } from 'next'
import { hasGoogle } from '@/server/google'
import { Genie } from '@/ui/Genie'

export const metadata: Metadata = { title: 'Menu', description: 'Every open kitchen near you with its dishes, prices and offers. Pick, check the bill and order.', alternates: { canonical: '/menu' } }
export default function Page() { return <Genie google={hasGoogle()} start="menu" /> }
