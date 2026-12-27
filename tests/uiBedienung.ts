// Bedienung des Fensters ohne Fenster: Zahlen eintippen, Dialoge, Texte, Umbruch:  npx tsx tests/uiBedienung.ts
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BOARD_MAX, BOARD_MIN, settled, typed } from '../src/renderer/src/numInput'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const src = (f: string) => readFileSync(fileURLToPath(new URL('../src/' + f, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')

console.log('Geteilte Ansicht')
{
  // Gleicher key bei zwei Geschwistern: React baut den Editor beim Wechsel des Schritts nicht ab, er bleibt mit dem alten Projekt stehen
  const app = src('renderer/src/App.tsx'), key = (name: string) => new RegExp(`<${name} [^\\n]*? key=\\{([^\\n]*?)\\} (?:dirty|netFocus)=`).exec(app)?.[1] ?? ''
  const l = key('LayoutEditor'), s = key('SchematicEditor')
  ok(!!l && !!s && l !== s && l.includes('proj') && s.includes('proj'), `Layout und Schaltplan haben verschiedene Kennungen (${l} / ${s})`)
  ok(/if \(docSeq\.current !== editDoc\)/.test(app), 'Eine Änderung aus einem früheren Projekt ersetzt das offene nicht')
}

console.log('Zahlen eintippen')
{
  // Ziffer für Ziffer, wie im Feld: Der Text bleibt stehen, übernommen wird nur, was schon gilt
  const type = (t: string, old: number, min: number, max: number) => { let v = old; for (let i = 1; i <= t.length; i++) v = typed(t.slice(0, i), min, max) ?? v; return settled(t, v, min, max).value }
  for (const [t, old, want] of [['100', 80, 100], ['25', 80, 25], ['160', 60, 160], ['42.5', 60, 42.5], ['42,5', 60, 42.5], ['120', 80, 120]] as const) ok(type(t, old, BOARD_MIN, BOARD_MAX) === want, `„${t}“ ergibt ${want} mm`)
  ok(typed('1', 5) === undefined && typed('', 5) === undefined && typed('-', 5) === undefined, 'Ein Zwischenstand unter der Grenze gilt noch nicht')
  const low = settled('2', 80, BOARD_MIN, BOARD_MAX), high = settled('8000', 80, BOARD_MIN, BOARD_MAX)
  ok(low.value === BOARD_MIN && low.over === 'min' && high.value === BOARD_MAX && high.over === 'max', `Beim Verlassen gilt die Grenze (${BOARD_MIN} bis ${BOARD_MAX} mm), und das Feld meldet sie`)
  ok(settled('', 80, 5).value === 80 && settled('abc', 80, 5).value === 80, 'Ein leeres Feld behält den alten Wert')
  ok(type('0.3', 0.2, 0.05, 9) === 0.3, '„0.3“ lässt sich auch bei einer Untergrenze von 0,05 eintippen')
}

console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
