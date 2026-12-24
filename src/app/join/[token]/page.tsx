import type { Metadata } from 'next'
import { Join } from '@/ui/Join'

export const metadata: Metadata = { title: 'Group order', robots: { index: false }, referrer: 'no-referrer' }
export default async function Page({ params }: { params: Promise<{ token: string }> }) { return <Join token={(await params).token} /> }
