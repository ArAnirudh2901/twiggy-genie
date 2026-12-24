import type { MetadataRoute } from 'next'
import { SITE } from '@/site'

export default function sitemap(): MetadataRoute.Sitemap { return ['', '/genie', '/help', '/privacy', '/terms'].map(p => ({ url: SITE + p })) }
