// Musterplatinen und Gegenproben für alle Prüfungen des Programms:  npx tsx tests/golden.ts [--tabelle]
//  1. Dreizehn selbst gebaute, saubere Platinen (golden/boards.ts): Jede Prüfung bleibt still oder nennt genau die aufgeführten Hinweise
//     (Fehlalarme).
//  2. Gegenproben (golden/faults.ts): In eine saubere Platine wird ein Fehler gebaut – genau der erwartete Befund muss dazukommen und
//     sonst nichts (Erkennungsrate).
//  3. Bekannte Lücken: eingebaute Fehler, die das Programm noch nicht findet, und Prüfungen, zu denen es keine Gegenprobe gibt.
// Die Arbeit läuft in mehreren Prozessen, jede Platine in genau einem.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { BAUER, muster } from './golden/boards'
import { alleArten, befunde, neu, paketBefunde, paketDateien, zaehlen, type Befund } from './golden/check'
import { FEHLER } from './golden/faults'

type Zeile = { art: 'muster' | 'fehler'; auf: string; was: string; ok: boolean; luecke?: string; zu?: boolean; soll: string[]; info: string[] }
const kurz = (l: Befund[], k: string, alt?: Set<string>) => l.find(b => b.key === k && !alt?.has(b.key + b.text))?.text.slice(0, 200) ?? ''

/** Eine Musterplatine mit allen Gegenproben, die auf ihr aufbauen */
export function pruefeMuster(name: string): Zeile[] {
  const out: Zeile[] = [], m = muster(name), vor = befunde(m.board, m.katalog), paket = paketBefunde(m.board), alles = [...vor, ...paket]
  const ist = zaehlen(alles), frei = !!m.fehlalarm && !Object.keys(neu(m.fehlalarm.ohne, ist)).length, d = frei ? {} : neu(m.hinweise, ist)
  out.push({ art: 'muster', auf: name, was: m.was, ...(m.fehlalarm ? { luecke: m.fehlalarm.was, zu: frei } : {}), ok: !Object.keys(d).length, soll: [], info: Object.entries(d).map(([k, n]) => n > 0 ? `unerwartet: ${k} ×${n} – ${kurz(alles, k)}` : `fehlt: ${k} ×${-n}`) })
  for (const f of FEHLER) if (f.auf === name) {
    const z: Zeile = { art: 'fehler', auf: name, was: f.was, ok: false, soll: f.soll, info: [], ...(f.luecke ? { luecke: f.luecke } : {}) }
    out.push(z)
    try {
      const b = structuredClone(m.board), k = structuredClone(m.katalog)
      const alt = f.datei ? paket : vor, nach = f.datei ? paketBefunde(m.board, f.datei(paketDateien(m.board), m.board)) : befunde(f.tu!(b, k) ?? b, k), da = new Set(alt.map(x => x.key + x.text))
      const dazu = Object.entries(neu(zaehlen(alt), zaehlen(nach))).map(([q, n]) => n < 0 ? '-' + q : q)
      const fehlt = f.soll.filter(q => !dazu.includes(q)), mehr = dazu.filter(q => !f.soll.includes(q) && !f.neben?.includes(q)), weg = (f.neben ?? []).filter(q => !dazu.includes(q))
      if (f.luecke && !fehlt.length) z.zu = true
      // Eine Lücke gilt als bekannt, solange der erwartete Befund fehlt; sonst darf auch hier nichts Fremdes dazukommen
      z.ok = f.luecke ? z.zu || !mehr.length : !fehlt.length && !mehr.length && !weg.length
      if (!z.ok) z.info.push(...(f.luecke ? [] : fehlt.map(q => `nicht gefunden: ${q}`)), ...mehr.map(q => `unerwartet: ${q} – ${kurz(nach, q, da)}`), ...weg.map(q => `Begleitbefund fehlt: ${q}`))
    } catch (e) { z.info.push(`Abbruch: ${(e as Error).message}`) }
  }
  return out
}

const teil = process.argv.indexOf('--teil')
if (teil >= 0) {
  for (const n of process.argv[teil + 1].split(',')) process.stdout.write(pruefeMuster(n).map(z => '@@' + JSON.stringify(z) + '\n').join(''))
} else {
  const t0 = Date.now(), selbst = fileURLToPath(import.meta.url), namen = Object.keys(BAUER)
  let failed = 0
  const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
  // Auf mehrere Prozesse verteilen, nach Zahl der Gegenproben (die Netzspannungsplatine rechnet je Lauf am längsten)
  const last = (n: string) => (1 + FEHLER.filter(f => f.auf === n).length) * (n === 'netz' ? 12 : 1), gruppen: string[][] = [[], [], [], []]
  for (const n of [...namen].sort((a, b) => last(b) - last(a))) gruppen.sort((a, b) => a.reduce((s, x) => s + last(x), 0) - b.reduce((s, x) => s + last(x), 0))[0].push(n)
  const teile = await Promise.all(gruppen.filter(g => g.length).map(g => new Promise<{ g: string[]; z: Zeile[]; rest: string; code: number | null }>(done => {
    const p = spawn(process.execPath, ['--import', 'tsx', selbst, '--teil', g.join(',')], { stdio: ['ignore', 'pipe', 'pipe'] })
    let s = ''; for (const o of [p.stdout, p.stderr]) o.setEncoding('utf8').on('data', (d: string) => { s += d })
    p.on('close', code => { const l = s.split('\n'); done({ g, code, z: l.filter(x => x.startsWith('@@')).map(x => JSON.parse(x.slice(2)) as Zeile), rest: l.filter(x => x && !x.startsWith('@@')).join('\n') }) })
  })))
  const z = teile.flatMap(t => t.z)
  for (const t of teile) ok(t.code === 0, `Prüflauf ${t.g.join(', ')}${t.code ? `: Rückgabe ${t.code}\n${t.rest.slice(-800)}` : ''}`)

  console.log(`\nSaubere Platinen (${namen.length})`)
  ok(namen.length >= 12 && namen.every(n => z.some(x => x.art === 'muster' && x.auf === n)), 'alle Musterplatinen geprüft')
  for (const x of z.filter(q => q.art === 'muster')) ok(x.ok, `${x.auf}: ${x.was}${x.info.map(i => '\n          ' + i).join('')}`)

  const f = z.filter(q => q.art === 'fehler'), echt = f.filter(q => !q.luecke), luecken = f.filter(q => q.luecke), gefunden = echt.filter(q => q.ok)
  console.log(`\nGegenproben (${f.length})`)
  ok(f.length === FEHLER.length, `alle ${FEHLER.length} Gegenproben gelaufen`)
  for (const x of f) if (!x.ok) ok(false, `${x.auf}: ${x.was}${x.info.map(i => '\n          ' + i).join('')}`)
  ok(gefunden.length === echt.length, `${gefunden.length} von ${echt.length} eingebauten Fehlern genau so gemeldet wie erwartet`)

  // ---------- Tabelle Prüfung gegen Fehler ----------
  const artVon = (k: string) => k.replace(/^-/, '').replace(/^([^:]+):[^:]+:/, '$1:'), zahl = new Map<string, number>()
  for (const x of echt) for (const k of new Set(x.soll.map(artVon))) zahl.set(k, (zahl.get(k) ?? 0) + 1)
  const arten = alleArten(), kennt = arten.filter(a => zahl.has(a)), leer = arten.filter(a => !zahl.has(a)), eine = kennt.filter(a => zahl.get(a) === 1)
  ok([...zahl.keys()].every(k => arten.includes(k)), `jede Gegenprobe gehört zu einer Prüfung, die es gibt${[...zahl.keys()].filter(k => !arten.includes(k)).map(k => ' – unbekannt: ' + k).join('')}`)
  if (process.argv.includes('--tabelle')) { console.log('\nPrüfung → Zahl der Gegenproben'); for (const a of arten) console.log(`  ${a.padEnd(34)} ${zahl.get(a) ?? '–'}`) }
  const nach = (l: string[]) => { const g = new Map<string, string[]>(); for (const a of l) { const [b, k] = a.split(/:(.*)/); g.set(b, [...(g.get(b) ?? []), k]) } return [...g].map(([b, k]) => `    ${b}: ${k.join(', ')}`).join('\n') }
  console.log(`\nBekannte Lücken: Das Programm findet ${luecken.length} eingebaute Fehler nicht`)
  for (const x of luecken) console.log(`  ${x.zu ? 'GESCHLOSSEN (Eintrag „luecke" entfernen)' : 'LÜCKE'}  ${x.was} (${x.auf}) → ${x.luecke}`)
  for (const x of z.filter(q => q.art === 'muster' && q.luecke)) console.log(`  ${x.zu ? 'BEHOBEN (Eintrag „fehlalarm" entfernen)' : 'FEHLALARM'}  ${x.auf} → ${x.luecke}`)
  console.log(`\nPrüfungen mit nur einer Gegenprobe (${eine.length}):\n${nach(eine)}\nPrüfungen ohne Gegenprobe (${leer.length} von ${arten.length}):\n${nach(leer)}`)
  const offen = luecken.filter(x => !x.zu).length, erkannt = f.length - offen - (echt.length - gefunden.length)
  console.log(`\nErkennungsrate ${erkannt} von ${f.length} (${Math.round(100 * erkannt / f.length)} %), saubere Platinen ohne Fehlalarm ${z.filter(q => q.art === 'muster' && q.ok && (!q.luecke || q.zu)).length} von ${namen.length}, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
  console.log(failed ? `\n${failed} Fehler` : '\nAlle Musterplatinen und Gegenproben wie erwartet')
  process.exit(failed ? 1 : 0)
}
