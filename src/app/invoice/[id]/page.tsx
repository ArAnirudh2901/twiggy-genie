import type { Metadata } from 'next'
import { InvoicePage } from '@/ui/Invoice'

export const metadata: Metadata = { title: 'Invoice', robots: { index: false }, referrer: 'no-referrer' }
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <InvoicePage id={(await params).id} /> }
