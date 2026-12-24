import type { CSSProperties } from 'react'
import { Katori } from '../Katori'

const BOWLS = ['Paneer Butter Masala', 'Gulab Jamun', 'Dal Makhani', 'Rasmalai', 'Kadai Paneer', 'Veg Manchurian', 'Fruit Custard']
/** How far each bowl lifts off the plate while the page scrolls, in percent of its own size. */
const DEPTH = [34, 62, 20, 48, 70, 28, 54]

/** The one big picture on the page: a steel plate laid with bowls. */
export function Thali() {
  return (
    <div className="thali" aria-hidden="true">
      <div className="plate">
        {BOWLS.map((name, i) => { const a = (i / BOWLS.length) * 2 * Math.PI - 1.9; return <span key={name} style={{ left: `${(50 + 32.5 * Math.cos(a)).toFixed(2)}%`, top: `${(50 + 32.5 * Math.sin(a)).toFixed(2)}%`, '--d': DEPTH[i] } as CSSProperties}><Katori name={name} size={300} /></span> })}
        <span className="rice" style={{ left: '50%', top: '50%', '--d': 12 } as CSSProperties}><Katori name="Jeera Rice" size={400} /></span>
      </div>
    </div>
  )
}
