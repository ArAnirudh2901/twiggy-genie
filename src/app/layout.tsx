import type { Metadata, Viewport } from 'next'
import { Anek_Devanagari, Anek_Latin } from 'next/font/google'
import local from 'next/font/local'
import type { ReactNode } from 'react'
import { ABOUT, SITE } from '@/site'
import './globals.css'

// The letters this app uses, in small files. The full Google files stay behind them and load only when a page shows another letter.
const latin = local({ src: '../fonts/anek-latin.woff2', weight: '400 800', variable: '--font-latin', display: 'swap', adjustFontFallback: false, declarations: [{ prop: 'font-stretch', value: '80% 125%' }, { prop: 'unicode-range', value: 'U+20-7E, U+A0, U+B0, U+B7, U+D7, U+2013-2014, U+2018-2019, U+201C-201D, U+2022, U+2026, U+2212' }] })
const rupee = local({ src: '../fonts/anek-rupee.woff2', weight: '400 800', variable: '--font-rupee', display: 'swap', adjustFontFallback: false, declarations: [{ prop: 'font-stretch', value: '80% 125%' }, { prop: 'unicode-range', value: 'U+20B9' }] })
const headline = local({ src: '../fonts/anek-hindi-headline.woff2', weight: '400 800', variable: '--font-headline', display: 'swap', preload: false, adjustFontFallback: false, declarations: [{ prop: 'unicode-range', value: 'U+900-97F' }] })
const more = Anek_Latin({ subsets: ['latin', 'latin-ext'], axes: ['wdth'], variable: '--font-more', display: 'swap', preload: false })
const hindi = Anek_Devanagari({ subsets: ['devanagari'], variable: '--font-hindi', display: 'swap', preload: false })
export const metadata: Metadata = { metadataBase: new URL(SITE), title: { default: 'Twiggy Genie', template: '%s | Twiggy Genie' }, description: ABOUT, applicationName: 'Twiggy Genie', appleWebApp: { capable: true, title: 'Genie', statusBarStyle: 'default' }, openGraph: { siteName: 'Twiggy Genie', type: 'website', locale: 'en_IN' }, twitter: { card: 'summary_large_image' } }
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content', themeColor: [{ media: '(prefers-color-scheme: light)', color: '#d3dde0' }, { media: '(prefers-color-scheme: dark)', color: '#082c33' }] }
// Runs before the first paint, so the landing page can greet each visitor with the right meal and still be one static file.
// On /genie it also asks for the person's data at once, instead of after all the JavaScript has arrived.
const boot = `var h=new Date().getHours();document.documentElement.dataset.meal=h<5||h>15?'dinner':h<11?'breakfast':'lunch';try{var k=localStorage.getItem('twiggy-known');if(k)document.documentElement.dataset.known=k==='member'?k:'guest'}catch(e){}if(location.pathname==='/genie')try{var c=sessionStorage.getItem('twiggy-chat');window.twiggyEarly={chat:c,res:fetch('/api/me',{headers:c?{'x-twiggy-chat':c}:{}})};window.twiggyEarly.res.catch(function(){})}catch(e){}`
export default function Root({ children }: { children: ReactNode }) { return <html lang="en-IN" className={[latin, rupee, headline, more, hindi].map(f => f.variable).join(' ')} suppressHydrationWarning><body><script dangerouslySetInnerHTML={{ __html: boot }} />{children}</body></html> }
