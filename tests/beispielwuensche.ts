// Die Beispielwünsche des Entwurfsfensters: jeder muss sich ohne offene Verbindung und ohne Regelfehler bauen lassen.
//   npx tsx tests/beispielwuensche.ts
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Session } from '../src/mcp/session'
import { runDrc } from '../src/core/drc'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.env.BOARDLAB_LIB ??= join(root, 'resources', 'grundbibliothek')
let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok  ' : ' FEHLER ') + m); if (!c) fails++ }
const src = readFileSync(join(root, 'src/renderer/src/entwurfDialog.tsx'), 'utf8'), list = [.../const EXAMPLES = \[([\s\S]*?)\n\]/.exec(src)![1].matchAll(/'([^']+)'/g)].map(m => m[1])

ok(list.length >= 4, `${list.length} Beispiele gefunden`)
for (const text of list) {
  // mit Frist wie über den MCP-Server (dort 45 s): je Anordnung ein Durchgang. Hier so weit, dass die Rechnerlast nichts entscheidet
  const s = new Session(), t0 = Date.now(); s.deadline = t0 + 900_000
  s.buildDesign({ text, approval: 'decide' } as never)
  const d = runDrc(s.board!), bad = d.violations.filter(v => v.severity === 'error')
  ok(!d.airwires.length && !bad.length, `${text}: ${d.airwires.length} offen, ${bad.length} Regelfehler${bad.length ? ` (${bad.slice(0, 3).map(v => v.text).join('; ')})` : ''} [${Math.round((Date.now() - t0) / 1000)} s]`)
}
console.log(fails ? `\n${fails} FEHLER` : '\nBeispielwünsche: alles in Ordnung')
process.exit(fails ? 1 : 0)
