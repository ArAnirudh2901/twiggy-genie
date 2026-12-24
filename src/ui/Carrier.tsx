import type { ReactNode } from 'react'

/** The steel tiffin carrier. Open while you choose, latched once the order is placed. */
export function Carrier({ state, children, base }: { state: 'open' | 'closed' | 'latched'; children: ReactNode; base?: ReactNode }) {
  return (
    <div className={`carrier ${state}`}>
      <svg className="bail" viewBox="0 0 320 84" preserveAspectRatio="none" aria-hidden="true"><path d="M3.5 84V46C3.500 18 50 7 160 7s156.500 11 156.500 39v38" /></svg>
      <span className="grip" aria-hidden="true" /><span className="rail left" aria-hidden="true" /><span className="rail right" aria-hidden="true" />
      <div className="lid" aria-hidden="true"><i /></div>
      <div className="tiers">{children}</div>
      {base && <div className="base">{base}</div>}
      <span className="clip left" aria-hidden="true" /><span className="clip right" aria-hidden="true" />
    </div>
  )
}
