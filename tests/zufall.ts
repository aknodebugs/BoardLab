// Zu schmale Bahnen in zufällig erzeugten Schaltungen: Führt eine Bahn nach dem Nennstrom des Teils mehr, als sie trägt, muss sie gemeldet werden,
// gleich wie das Teil heißt, welchen Bezeichner es hat und was daneben liegt.
//   npx tsx tests/zufall.ts [Anzahl] [Startwert]
import { trackLoads } from '../src/core/current/ampacity'
import { schaltung } from './fixtures/schaltung'
import { fall, GRUPPEN, gruppe, TEILE, zufall, type Fall } from './fixtures/zufall'

const n = +(process.argv[2] ?? 1500), rnd = zufall(+(process.argv[3] ?? 21)), missed: string[] = []; let must = 0, calm = 0, small = 0
for (let i = 0; i < n; i++) {
  const f = fall(rnd, i % TEILE.length), l = trackLoads(f.bauen(schaltung(f.teile, { [f.netz]: f.strom }))).find(x => x.name === f.netz)!, weak = f.bahnen.every(t => l.weak.includes(t))
  if (f.wahr > f.cap * 1.0001) { must++; if (!weak) missed.push(`${f.text}: ${f.wahr} A fließen, ${f.cap.toFixed(2)} A trägt sie`) }
  else if (f.strom > f.cap) { small++; if (!f.bahnen.some(t => l.weak.includes(t))) calm++ }
}
// Viele kleine Teile hinter einer schmalen Bahn: Jedes für sich zählt nicht als Last, zusammen schon. Jedes Stück der Bahn muss gemeldet werden
const groups = Array.from({ length: Math.ceil(n / 5) }, (_, i): Fall => gruppe(rnd, i % GRUPPEN.length)); let gMust = 0, gMissed = 0, gSmall = 0, gCalm = 0
for (const f of groups) {
  const l = trackLoads(f.bauen(schaltung(f.teile, { [f.netz]: f.strom }))).find(x => x.name === f.netz)!, weak = f.bahnen.filter(t => l.weak.includes(t))
  if (f.wahr > f.cap * 1.0001) { gMust++; if (weak.length < f.bahnen.length) { gMissed++; missed.push(`${f.text}: ${f.wahr.toFixed(2)} A fließen, ${f.cap.toFixed(2)} A trägt sie, gemeldet ${weak.length} von ${f.bahnen.length}`) } }
  else if (f.strom > f.cap) { gSmall++; if (!weak.length) gCalm++ }
}
for (const m of missed.slice(0, 20)) console.log('  FEHLER  still: ' + m)
console.log(`${n} Schaltungen: ${must} zu schmal, davon ${must - missed.length + gMissed} gemeldet; ${small} mit genug Kupfer für das Teil, davon ${calm} ohne Meldung`)
console.log(`${groups.length} Gruppen kleiner Teile: ${gMust} zu schmal, davon ${gMust - gMissed} gemeldet; ${gSmall} mit genug Kupfer, davon ${gCalm} ohne Meldung`)
if (missed.length || must < n / 4 || gMust < groups.length / 5 || calm < small / 3) { console.error('nicht bestanden'); process.exit(1) }
console.log('alle Prüfungen bestanden')
