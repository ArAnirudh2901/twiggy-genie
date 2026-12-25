import type { NextConfig } from 'next'

const dev = process.env.NODE_ENV !== 'production'
const csp = ["default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'", `connect-src 'self'${dev ? ' ws:' : ''}`, "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"].join('; ')
export default {
  poweredByHeader: false,
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  // The built-in database is for local work only, and it would make every function on Vercel 21 MB bigger.
  outputFileTracingExcludes: { '/**': ['node_modules/@electric-sql/pglite/**'] },
  headers: async () => [{ source: '/((?!mcp).*)', headers: [{ key: 'Content-Security-Policy', value: csp }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'X-Frame-Options', value: 'DENY' }, { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' }, { key: 'Referrer-Policy', value: 'same-origin' }, { key: 'Permissions-Policy', value: 'camera=(), geolocation=(self), microphone=(self), payment=(), usb=()' }] }, // An app may open the sign-in in a small window and wait for it. These pages must not cut that tie.
  ...['/connect', '/oauth/:path*', '/api/auth/google/:path*'].map(source => ({ source, headers: [{ key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' }] })), { source: '/api/:path*', headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'same-origin' }] }],
} satisfies NextConfig
