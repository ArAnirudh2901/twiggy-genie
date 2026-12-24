'use client'
import { useEffect, useRef, type ReactNode } from 'react'
import { CloseIcon } from './art'

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return <dialog ref={ref} className="sheet" aria-label={title} onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}><div className="sheet-in"><div className="sheet-head"><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Close"><CloseIcon /></button></div>{children}</div></dialog>
}
