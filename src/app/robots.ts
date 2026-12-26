import type { MetadataRoute } from 'next'
import { SITE } from '@/site'

export default function robots(): MetadataRoute.Robots { return { rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/mcp', '/join/', '/invoice/', '/ops'] }, sitemap: `${SITE}/sitemap.xml` } }
