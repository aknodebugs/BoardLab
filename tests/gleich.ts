// Derselbe Wunsch gibt dieselbe Platine, auch auf einem ausgelasteten Rechner: Anordnen und Verlegen sind durch den Rechenaufwand
// begrenzt, die Uhr ist nur Notbremse. Hier läuft sie dreimal so schnell wie wirklich:  npx tsx tests/gleich.ts
import { createHash } from 'node:crypto'
import { blockedBy } from '../src/core/design/blocked'
import { parseRequirements } from '../src/core/design/requirements'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const now = Date.now
const build = (text: string, speed: number) => {
  const t0 = now(); Date.now = () => t0 + (now() - t0) * speed
  try {
    const s = new Session(); s.buildDesign({ requirements: parseRequirements(text).req, text: '', approval: 'decide' })
    const b = s.board!
    return { b, id: createHash('md5').update(JSON.stringify([b.bbox, b.tracks, b.vias, b.footprints.map(f => [f.ref, f.at, f.rot])])).digest('hex'), ms: now() - t0 }
  } finally { Date.now = now }
}
for (const text of ['ESP32-C3 mit USB-C 5 V, 1 Status-LED und I2C-Stecker, 2 Lagen', 'ESP32-S3 mit 2 DC-Motoren 9 V je 1 A, Versorgung 9 V Netzteil, USB-C, 2 Lagen']) {
  const a = build(text, 1), c = build(text, 3)
  ok(a.id === c.id, `${text}: gleiches Ergebnis bei dreifacher Uhr (${a.b.tracks.length}/${c.b.tracks.length} Bahnen, ${a.b.vias.length}/${c.b.vias.length} Vias, ${Math.round(a.ms / 1000)} s)`)
  const cut = blockedBy({ ...a.b, tracks: a.b.tracks.filter(t => a.b.nets[t.net] !== 'I2C_SCL' && a.b.nets[t.net] !== 'USB_DP') })
  ok(blockedBy(a.b).hard === 0 && cut.open > 0 && cut.hard >= 2 * cut.open, `ohne Sperre; fehlende Bahnen zählen als Sperre (${cut.open} offen)`)
}
console.log(failed ? `\n${failed} Fehler` : '\nGleicher Wunsch, gleiche Platine: alles in Ordnung')
process.exit(failed ? 1 : 0)
