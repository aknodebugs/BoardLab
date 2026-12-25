// build_design und auto_place unter einer knappen Zeitgrenze: Zwischenstand mit nächstem Schritt statt Abbruch durch Claude
import { Session } from '../src/mcp/session'

let bad = 0
const ok = (c: unknown, t: string) => { console.log(`  ${c ? 'ok  ' : 'FEHLER'}  ${t}`); if (!c) bad++ }

const s = new Session()
s.deadline = Date.now() + 9_000
const r = s.buildDesign({ text: '4 Lastausgänge mit je 2 A, 24 V, ESP32-S3, CAN und RS-485', approval: 'decide' }) as unknown as { parts: number; next: string; routing: { open_after: number } | null }
ok(r.parts > 40 && !!r.routing, `knappe Zeit: gebaut wird trotzdem (${r.parts} Bauteile)`)
ok(r.routing!.open_after > 0 && /^Zwischenstand/.test(r.next) && /route_all/.test(r.next), `offene Verbindungen (${r.routing!.open_after}): als Zwischenstand gemeldet, nächster Schritt route_all`)

// Der Rückweg über die Masse steht vor dem Verlegen nicht fest und kostet Sekunden je Kanal: nicht gemessen, und das steht da
s.deadline = Date.now() + 45_000
const p = s.autoPlace({}) as unknown as { power?: { paths: string[]; not_checked?: string } }
ok(p.power && /Masse/.test(p.power.not_checked ?? '') && !p.power.paths.some(x => /^Masse/.test(x)), 'auto_place: Masse-Rückweg als nicht geprüft genannt')

console.log(bad ? `\n${bad} Fehler` : '\nZeitgrenze: alles in Ordnung'); process.exit(bad ? 1 : 0)
