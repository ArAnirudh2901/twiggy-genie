import type { MetadataRoute } from 'next'
import { SITE } from '@/site'

export default function sitemap(): MetadataRoute.Sitemap { return ['', '/menu', '/genie', '/help', '/privacy', '/terms', '/cookies'].map(p => ({ url: SITE + p })) }
