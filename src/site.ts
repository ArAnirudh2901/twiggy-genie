/** The public address, known while the pages are built. */
export const HOST = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? 'localhost:3000', SITE = `${HOST.startsWith('localhost') ? 'http' : 'https'}://${HOST}`
export const SOURCE = 'https://github.com/ArAnirudh2901/twiggy-genie'
export const ABOUT = 'Tell Genie what you feel like eating. It finds a dish that fits your diet, allergies and budget, and orders only when you say yes.'
