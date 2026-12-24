'use client'
import { useState, type CSSProperties } from 'react'
import { violations } from '@/domain/policy'
import { ALLERGENS, DIETS, type Diet } from '@/domain/types'
import type { WallDish } from '@/server/landing'
import { ALLERGEN_LABEL, DIET_LABEL } from '../api'
import { Katori } from '../art'

/** Every dish on the menus. The rule that guards a real cart decides which ones get their lid shut. */
export function Wall({ dishes }: { dishes: WallDish[] }) {
  const [diet, setDiet] = useState<Diet>('veg'), [allergens, setAllergens] = useState<string[]>([])
  const shut = dishes.map(d => violations(d, { diet, allergens }).length > 0), open = shut.filter(s => !s).length
  return (
    <>
      <div className="wall-rules">
        <fieldset><legend>I eat</legend>{DIETS.map(d => <label key={d}><input type="radio" name="wall-diet" checked={diet === d} onChange={() => setDiet(d)} /><span>{d === 'nonveg' ? 'Everything' : DIET_LABEL[d]}</span></label>)}</fieldset>
        <fieldset><legend>I avoid</legend>{ALLERGENS.map(a => <label key={a}><input type="checkbox" checked={allergens.includes(a)} onChange={() => setAllergens(allergens.includes(a) ? allergens.filter(x => x !== a) : [...allergens, a])} /><span>{ALLERGEN_LABEL[a]}</span></label>)}</fieldset>
        <p role="status"><strong>{open}</strong> of {dishes.length} dishes open</p>
      </div>
      <ul className="wall">{dishes.map((d, i) => <li key={d.name} className={shut[i] ? 'shut' : undefined} style={{ '--i': i % 12 } as CSSProperties}><div><Katori name={d.name} size={84} /><i /></div><span>{d.name}{shut[i] && <span className="sr">, not for you</span>}</span></li>)}</ul>
    </>
  )
}
