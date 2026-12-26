import type { Metadata } from 'next'
import { hasGoogle } from '@/server/google'
import { Genie } from '@/ui/Genie'

export const metadata: Metadata = { title: 'Ask Genie', alternates: { canonical: '/genie' } }
export default function Page() { return <Genie google={hasGoogle()} start="chat" /> }
