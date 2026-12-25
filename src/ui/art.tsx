import googleG from './google-g.webp'
import type { CSSProperties, ReactNode } from 'react'

/** Everything drawn in the app comes from one object: a steel tiffin carrier and the food inside it. */
export function Mark({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className={className} aria-hidden="true">
      <path d="M13 21V12.5C13 7.8 17.6 5 24 5s11 2.800 11 7.500V21" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      <path d="M24 17.500c-3.600-1.600-3.300-4.300-.4-5 2.100-.5 2.500-2.200.9-3.200" fill="none" stroke="var(--haldi)" strokeWidth="2.600" strokeLinecap="round" />
      <rect x="9" y="20" width="30" height="6.600" rx="3.300" fill="var(--haldi)" />
      <rect x="11" y="28" width="26" height="7" rx="2.400" fill="currentColor" /><rect x="11" y="36.500" width="26" height="7.500" rx="2.800" fill="currentColor" />
      <path d="M8.500 24v15.500M39.500 24v15.500" stroke="currentColor" strokeWidth="2.600" strokeLinecap="round" />
    </svg>
  )
}
export function Thinking({ label }: { label: string }) {
  return (
    <span className="thinking" role="status">
      <svg width="34" height="38" viewBox="0 0 34 38" aria-hidden="true">
        <path className="th-steam" d="M17 9c-3-1.500-2.500-3.500 0-4.200" /><path d="M8 18v-4c0-3 3.500-5 9-5s9 2 9 5v4" className="th-handle" />
        <rect className="th-tier t3" x="5" y="16" width="24" height="5" rx="2.500" /><rect className="th-tier t2" x="6.500" y="22" width="21" height="6" rx="2" /><rect className="th-tier t1" x="6.500" y="29" width="21" height="6.500" rx="2" />
      </svg>
      <span>{label}</span>
    </span>
  )
}
const Ico = ({ children, size = 20, ...p }: { children: ReactNode; size?: number; className?: string; style?: CSSProperties }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>{children}</svg>
type P = { size?: number; className?: string }
export const SendIcon = (p: P) => <Ico {...p}><path d="M12 20V5M5.500 11.500 12 5l6.500 6.500" /></Ico>
export const MicIcon = (p: P) => <Ico {...p}><path d="M8.500 7a3.500 3.500 0 0 1 7 0v4.500a3.500 3.500 0 0 1-7 0z" /><path d="M5 11.500a7 7 0 0 0 14 0M12 18.500V22" /></Ico>
export const PinIcon = (p: P) => <Ico {...p}><path d="M12 21.500c-4-4.700-6.500-8-6.500-11.500a6.500 6.500 0 0 1 13 0c0 3.500-2.500 6.800-6.500 11.500z" /><circle cx="12" cy="10" r="2.300" /></Ico>
export const DownIcon = (p: P) => <Ico {...p}><path d="m6 9.500 6 6 6-6" /></Ico>
export const GiftIcon = (p: P) => <Ico {...p}><path d="M4 9h16v4H4zM5.500 13v7.500h13V13M12 9v11.500M12 9C9 9 7.500 7.800 7.500 6.300S10.500 4 12 9c1.500-5 4.500-4.200 4.500-2.700S15 9 12 9z" /></Ico>
export const PlusIcon = (p: P) => <Ico {...p}><path d="M12 5.500v13M5.500 12h13" /></Ico>
export const MinusIcon = (p: P) => <Ico {...p}><path d="M5.500 12h13" /></Ico>
export const CloseIcon = (p: P) => <Ico {...p}><path d="m6 6 12 12M18 6 6 18" /></Ico>
export const FriendsIcon = (p: P) => <Ico {...p}><path d="M3 13h18M5 13a7 7 0 0 0 14 0M8 20h8" /><path d="M8.500 9.500c-1.500-1.500 1-2.500 0-4.500M15.500 9.500c-1.500-1.500 1-2.500 0-4.500" /></Ico>
export const PersonIcon = (p: P) => <Ico {...p}><circle cx="12" cy="8" r="3.800" /><path d="M4.500 20.500c.8-4 3.700-6 7.500-6s6.700 2 7.500 6" /></Ico>
export const ClockIcon = (p: P) => <Ico {...p}><circle cx="12" cy="13" r="8" /><path d="M12 8.500V13l3 2M10 2.500h4" /></Ico>
export const PlugIcon = (p: P) => <Ico {...p}><path d="M9 3v5M15 3v5M6.500 8h11v3.500a5.500 5.500 0 0 1-11 0zM12 17v4.500" /></Ico>
export const ChatsIcon = (p: P) => <Ico {...p}><path d="M4 5h11a1.500 1.500 0 0 1 1.500 1.500v5A1.500 1.500 0 0 1 15 13H8.500L5 16v-3H4a1.500 1.500 0 0 1-1.500-1.500v-5A1.500 1.500 0 0 1 4 5z" /><path d="M19.500 9.500h.5a1.500 1.500 0 0 1 1.500 1.500v5a1.500 1.500 0 0 1-1.500 1.500h-1v3l-3.500-3H11" /></Ico>
export const TrashIcon = (p: P) => <Ico {...p}><path d="M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7M10.500 11v5M13.500 11v5" /></Ico>
export const MaskIcon = (p: P) => <Ico {...p}><path d="M3 8.500C6 7 9 7 12 8.500c3-1.500 6-1.500 9 0 .3 4.800-1.700 8-4.800 8-2 0-2.700-2.300-4.200-2.300S9.800 16.500 7.800 16.500c-3.100 0-5.100-3.200-4.800-8z" /><path d="M6.800 11.800c1-.6 2-.6 3 0M14.200 11.800c1-.6 2-.6 3 0" /></Ico>
export const HeartIcon = (p: P) => <Ico {...p}><path d="M12 20C6.500 16 3.500 12.800 3.500 9.200A4.500 4.500 0 0 1 12 7a4.500 4.500 0 0 1 8.500 2.200c0 3.600-3 6.800-8.500 10.800z" /></Ico>
export const NeverIcon = (p: P) => <Ico {...p}><circle cx="12" cy="12" r="8.500" /><path d="m6 6 12 12" /></Ico>
export const StopIcon = (p: P) => <Ico {...p}><rect x="7" y="7" width="10" height="10" rx="1.500" fill="currentColor" /></Ico>

/** The food marks printed on every packet in India: green dot, brown triangle. Egg is shown with its own shape. */
export function FoodMark({ type, size = 15 }: { type: string; size?: number }) {
  const [c, label] = type === 'veg' ? ['var(--dhaniya)', 'Vegetarian'] : type === 'egg' ? ['var(--egg)', 'Contains egg'] : ['var(--lal)', 'Non-vegetarian']
  return <svg width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={label} className="food-mark"><rect x="1" y="1" width="14" height="14" rx="1.500" fill="none" stroke={c} strokeWidth="1.800" />{type === 'veg' ? <circle cx="8" cy="8" r="3.500" fill={c} /> : type === 'egg' ? <ellipse cx="8" cy="8.300" rx="2.900" ry="3.700" fill={c} /> : <path d="M8 4.200 12 11.500H4z" fill={c} />}</svg>
}
export function Spice({ level }: { level: number }) {
  if (!level) return <span>Not spicy</span>
  return <span className="spice" role="img" aria-label={`Spice ${level} of 5`}>{Array.from({ length: level }, (_, i) => <svg key={i} width="10" height="14" viewBox="0 0 10 14" aria-hidden="true"><path d="M5.500 3.500C8.500 4 9 7 7.500 9.500 6 12 3.500 13.300 1 13.200c2-1.200 2.300-2.800 2-5.200-.2-2.300.7-4.200 2.500-4.500z" fill="var(--lal)" /><path d="M5.500 3.600C5.300 2.300 6 1.300 7.200.8" stroke="var(--dhaniya)" strokeWidth="1.500" fill="none" strokeLinecap="round" /></svg>)}</span>
}
export { Katori } from './Katori'
/** Google's own file, cut from its button pack. Its rules forbid redrawing the mark. */
export const GoogleMark = () => <img src={googleG.src} width={22} height={22} alt="" />
