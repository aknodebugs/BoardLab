// Zu schmale Bahnen in zufällig erzeugten Schaltungen: Führt eine Bahn nach dem Nennstrom des Teils mehr, als sie trägt, muss sie gemeldet werden,
// gleich wie das Teil heißt, welchen Bezeichner es hat und was daneben liegt.
//   npx tsx tests/zufall.ts [Anzahl] [Startwert]
import { trackLoads } from '../src/core/current/ampacity'
import { schaltung } from './fixtures/schaltung'
import { fall, TEILE, zufall } from './fixtures/zufall'

const n = +(process.argv[2] ?? 1500), rnd = zufall(+(process.argv[3] ?? 21)), missed: string[] = []; let must = 0, calm = 0, small = 0
for (let i = 0; i < n; i++) {
  const f = fall(rnd, i % TEILE.length), l = trackLoads(f.bauen(schaltung(f.teile, { [f.netz]: f.strom }))).find(x => x.name === f.netz)!, weak = l.weak.length > 0
  if (f.wahr > f.cap * 1.0001) { must++; if (!weak) missed.push(`${f.text}: ${f.wahr} A fließen, ${f.cap.toFixed(2)} A trägt sie`) }
  else if (f.strom > f.cap) { small++; if (!weak) calm++ }
}
for (const m of missed.slice(0, 20)) console.log('  FEHLER  still: ' + m)
console.log(`${n} Schaltungen: ${must} zu schmal, davon ${must - missed.length} gemeldet; ${small} mit genug Kupfer für das Teil, davon ${calm} ohne Meldung`)
if (missed.length || must < n / 4 || calm < small / 3) { console.error('nicht bestanden'); process.exit(1) }
console.log('alle Prüfungen bestanden')
