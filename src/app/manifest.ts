import type { MetadataRoute } from 'next'
import { ABOUT } from '@/site'

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/genie', name: 'Twiggy', short_name: 'Twiggy', description: ABOUT, start_url: '/genie', scope: '/', display: 'standalone', background_color: '#0b4650', theme_color: '#0b4650', lang: 'en-IN', categories: ['food', 'shopping'],
    icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    shortcuts: [{ name: 'Menu', url: '/menu' }, { name: 'Ask Genie', url: '/genie' }, { name: 'Your orders', url: '/orders' }],
  }
}
