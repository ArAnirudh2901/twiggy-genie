import type { ReactNode } from 'react'

export function Carrier({ state, children, base }: { state: 'open' | 'closed' | 'latched'; children: ReactNode; base?: ReactNode }) {
  return (
    <div className={`carrier ${state}`}>
      <span className="frame" aria-hidden="true" /><span className="grip" aria-hidden="true" />
      <div className="lid" aria-hidden="true"><i /></div>
      <div className="tiers">{children}</div>
      {base && <div className="base">{base}</div>}
      <span className="clip left" aria-hidden="true" /><span className="clip right" aria-hidden="true" />
    </div>
  )
}
