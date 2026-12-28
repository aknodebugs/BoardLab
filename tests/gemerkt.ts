// Gemerktes der Oberfläche in zwei Fenstern: Beide sind eigene Programme, der Browser-Speicher gehört nur dem ersten.  Start: npx tsx tests/gemerkt.ts
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Gemerkt } from '../src/main/gemerkt'
import { adoptShared, type GemerktApi } from '../src/renderer/src/gemerkt'

let failed = 0
const ok = (c: unknown, t: string) => { if (c) console.log('  ok', t); else { failed++; console.log('  FEHLER', t) } }
const area = (o: Record<string, string> = {}) => { const m = new Map(Object.entries(o)); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) }, removeItem: (k: string) => { m.delete(k) }, key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size } } }
const dir = mkdtempSync(join(tmpdir(), 'gemerkt-')), open = (): [Gemerkt, GemerktApi] => { const g = new Gemerkt(dir, 5); return [g, { all: () => g.all(), one: k => g.one(k), set: (k, v) => g.set(k, v) }] }
try {
  const one = area({ 'boardlab:mode': 'profi', 'boardlab:weg': 'x', fremd: '1' }), [g1, a1] = open(); adoptShared(one, a1)
  ok(g1.one('boardlab:mode') === 'profi' && g1.one('fremd') === undefined, 'was bisher nur im Browser-Speicher stand, ist übernommen, Fremdes nicht'); g1.flush()
  const two = area(), [g2, a2] = open(); adoptShared(two, a2)
  ok(two.m.get('boardlab:mode') === 'profi', 'das zweite Fenster findet die gemerkten Werte')
  a2.set('boardlab:inputs:abc', '{"t":1,"v":{"fw":"Sketch ä"}}'); a2.set('boardlab:weg', null); g2.flush()
  ok(g1.one('boardlab:inputs:abc')?.includes('Sketch ä'), 'das erste Fenster sieht, was das zweite geschrieben hat')
  const next = area(Object.fromEntries(one.m)), [g3, a3] = open(); adoptShared(next, a3)
  ok(next.m.has('boardlab:inputs:abc') && !next.m.has('boardlab:weg') && next.m.get('fremd') === '1', 'nach dem Neustart ist alles da, Gelöschtes kommt nicht zurück')
  a3.set('boardlab:mode', 'a'); a3.set('boardlab:mode', 'b'); await new Promise(r => setTimeout(r, 60)); ok(g2.one('boardlab:mode') === 'b', 'schnelle Änderungen: Es gilt die letzte')
  g3.set('andere:taste', 'x'); g3.set('boardlab:zahl', 5); g3.set('boardlab:groß', 'x'.repeat(5e6 + 1)); g3.flush(); ok(!('boardlab:zahl' in g3.all()) && g3.one('boardlab:groß') === undefined && g3.one('andere:taste') === undefined, 'nur eigene Einträge, nur Text, mit Grenze')
  for (const n of readdirSync(dir)) if (/^[0-9a-f]/.test(n)) { writeFileSync(join(dir, n), '{"k":"boa'); break }
  ok(Object.keys(g3.all()).length >= 2, 'eine halbe Datei stört die anderen nicht')
  ok(!('boardlab:weg' in g3.all(Date.now() + 100 * 24 * 3600e3)), 'der Vermerk über Gelöschtes verfällt')
  {
    const d2 = join(dir, 'viele'), g = new Gemerkt(d2, 5), t = Date.now(); mkdirSync(d2)
    const lay = (k: string, v: string | null, at: number) => writeFileSync(join(d2, createHash('sha1').update(k).digest('hex').slice(0, 24) + '.json'), JSON.stringify({ k, v, t: at }))
    for (let i = 0; i < 350; i++) lay('boardlab:weg' + i, null, t - 1000 + i)
    for (let i = 0; i < 3; i++) lay('boardlab:da' + i, 'x', t - 9e9)
    const a = g.all(), n = readdirSync(d2).length, b = g.all()
    ok(n === 303 && readdirSync(d2).length === 303 && !('boardlab:weg49' in a) && a['boardlab:weg50'] === null && [0, 1, 2].every(i => a['boardlab:da' + i] === 'x') && JSON.stringify(a) === JSON.stringify(b), `nur die jüngsten Vermerke bleiben, Einträge alle (${n} Dateien)`)
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log(failed ? `${failed} FEHLER` : 'Alle Prüfungen bestanden'); process.exit(failed ? 1 : 0)
