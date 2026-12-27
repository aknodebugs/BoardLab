// Auswahl der Beispielplatinen: Bild, Zweck und Eckdaten je Platine; ein Klick öffnet sie
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { DEMOS, demoFile, demoImage, readDemo, type Demo } from '@core/demos'
import type { Board } from '@core/model'
import './demoDialog.css'

/** Projektdatei einer Beispielplatine holen (alle außer dem Motortreiber, der im Programm steckt) */
export async function fetchDemo(d: Demo): Promise<Board> {
  const r = await fetch('demos/' + demoFile(d.id)); if (!r.ok) throw new Error(`Die Beispielplatine „${d.name}“ fehlt in dieser Installation.`)
  return readDemo(new Uint8Array(await r.arrayBuffer()))
}

export function DemoDialog({ open, onOpen, onClose }: { /** Name der gerade offenen Platine */ open: string; onOpen(d: Demo): void; onClose(): void }) {
  const box = useRef<HTMLDivElement>(null), [bad, setBad] = useState<ReadonlySet<string>>(new Set())
  useEffect(() => { (box.current?.querySelector<HTMLButtonElement>('.democard.on') ?? box.current?.querySelector<HTMLButtonElement>('.democard'))?.focus() }, [])
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
    const all = [...box.current!.querySelectorAll<HTMLButtonElement>('button')], i = all.indexOf(document.activeElement as HTMLButtonElement), cards = all.filter(b => b.classList.contains('democard'))
    if (e.key === 'Tab') { e.preventDefault(); all[(i + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus(); return }
    // Zeilenweise springen: wie viele Karten nebeneinander stehen, sagt ihre Lage
    const at = cards.indexOf(document.activeElement as HTMLButtonElement), row = Math.max(1, cards.filter(c => c.offsetTop === cards[0]?.offsetTop).length), step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: row, ArrowUp: -row }[e.key]
    if (step && at >= 0) { e.preventDefault(); cards[at + step]?.focus() }
  }
  return createPortal(<div className="dlgback" onKeyDown={key} onPointerDown={e => { if (e.target === e.currentTarget) onClose() }}>
    <div className="dlg demos" role="dialog" aria-modal="true" aria-labelledby="demos-t" ref={box}>
      <h2 id="demos-t">Beispielplatinen</h2>
      <p className="hint">Fertig entworfen und verlegt, mit Schaltplan. Ändern erlaubt: Das Original bleibt, wie es ist.</p>
      <div className="demogrid">
        {DEMOS.map(d => <button key={d.id} className={'democard' + (d.name === open ? ' on' : '')} onClick={() => onOpen(d)}>
          <span className="demopic">{!bad.has(d.id) && <img src={'demos/' + demoImage(d.id)} alt="" onError={() => setBad(b => new Set(b).add(d.id))} />}{d.name === open && <em>offen</em>}</span>
          <b>{d.name}</b><span className="demowhat">{d.what}</span>
          <small>{d.size} · {d.layers} Lagen · {d.parts} Bauteile</small><small>Zum Ausprobieren: {d.shows}</small>
        </button>)}
      </div>
      <div className="dlgbtns"><button onClick={onClose}>Abbrechen</button></div>
    </div>
  </div>, document.body)
}
