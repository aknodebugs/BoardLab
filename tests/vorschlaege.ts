// Vorschläge von critique_board: Empfohlen wird nur, was auf einer Kopie der Platine nachgerechnet hilft; reroute_nets behält die alte
// Verlegung, wenn die neue schlechter wäre:  npx tsx tests/vorschlaege.ts [Platine …]   (ohne Angabe die schnelle Auswahl)
import { resolve } from 'node:path'
import { buildWish, WISHES } from '../tools/bench-design'
import { runDrc } from '../src/core/drc'
import { checkLayout } from '../src/core/edit/copper'
import type { Board } from '../src/core/model'
import { critique, type Step } from '../src/core/quality/critique'
import { adviceLabel, critiqueAdvice } from '../src/core/quality/critiqueText'
import { layoutQuality } from '../src/core/quality/quality'
import { boardRelease } from '../src/core/quality/verdict'
import { untidy } from '../src/core/edit/route/neat'
import { registerTools } from '../src/mcp/tools'
import { Session, setAppLibraryDir } from '../src/mcp/session'
import { muster } from './golden/boards'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
setAppLibraryDir(resolve('resources/grundbibliothek'))
interface Item { nr: number; topic: string; what: string; fix?: Step[]; untested_fix?: Step[]; tradeoff_fix?: Step[]; effect?: string }
interface Res { isError?: boolean; content: { type: string; text?: string }[] }
type Tools = Record<string, (a: object) => Promise<Res>>
const toolsOf = (s: Session, hooks: object = {}): Tools => { const T: Tools = {}; registerTools({ registerTool: (n: string, _d: unknown, f: never) => { T[n] = f }, server: {} } as never, s, hooks); return T }
const json = (r: Res) => { const t = r.content.find(c => c.type === 'text')!.text!; if (r.isError) throw new Error(t); return JSON.parse(t) as Record<string, any> } // eslint-disable-line @typescript-eslint/no-explicit-any
const state = (b: Board) => { const e = runDrc(b).violations.filter(v => v.severity === 'error' && v.kind !== 'open'); return { note: layoutQuality(b).score ?? -1, open: checkLayout(b).airwires.length, short: e.filter(v => v.kind === 'short').length, errors: e.length } }
const show = (x: ReturnType<typeof state>) => `Note ${x.note}, offen ${x.open}, Kurzschlüsse ${x.short}, Regelfehler ${x.errors}`
const board = (name: string): Session => { if (WISHES[name]) return buildWish(WISHES[name]); const s = new Session(); if (name === 'demo') s.openProject({ path: 'demo' }); else s.board = muster(name).board; return s }

async function main() {
  const names = process.argv.slice(2), only = names.length > 0

  if (!only) {
    console.log('reroute_nets behält die alte Lage, wenn die neue schlechter ist')
    const s = board('demo'), T = toolsOf(s), b0 = s.need()
    for (const [nets, pre] of [[['USB_DP', 'USB_DM'], true], [['USB_DP', 'USB_DM'], false], [['+12V'], false]] as [string[], boolean][]) {
      s.board = b0
      if (pre) json(await T.set_net_rules({ rules: [{ nets, name: 'USB', pair_gap: 0.2 }] }))
      const b = s.need(), r = json(await T.reroute_nets({ nets })), q = layoutQuality(s.need()).score!, was = layoutQuality(b).score!
      ok(q >= was && (r.changed || s.need() === b), `${nets.join('/')}${pre ? ' als Paar eingetragen' : ''}: changed ${r.changed}, Note ${was} → ${q}`)
      if (r.changed) { const k = [b, s.need()].map(x => untidy(x).filter(u => r.nets.includes(x.nets[u.net]) || nets.includes(x.nets[u.net])).length); ok(k[1] < k[0], `länger (${r.before.length_mm} → ${r.after.length_mm} mm), dafür sauberer geführt (${k[0]} → ${k[1]} Stellen): übernommen`) }
      else ok(r.changed === false && r.after.length_mm === r.before.length_mm && r.rejected?.length_mm > r.before.length_mm, `länger (${r.before.length_mm} → ${r.rejected?.length_mm} mm) ohne Gewinn: nicht übernommen, die verworfene Lage steht dabei`)
    }
    s.board = b0
    const better = json(await T.reroute_nets({ nets: ['USB_DP'] }))
    ok(better.changed === true && layoutQuality(s.need()).score! > layoutQuality(b0).score!, `Paar läuft danach nebeneinander: übernommen (Note ${layoutQuality(b0).score} → ${layoutQuality(s.need()).score})`)
    // Zu schmal für die Netzklasse ist ein Regelfehler: Die breitere Lage gilt
    s.board = b0; json(await T.set_net_rules({ rules: [{ nets: ['NRST'], name: 'breit', width: 0.5 }] }))
    ok(json(await T.reroute_nets({ nets: ['NRST'] })).changed === true && !runDrc(s.need()).violations.some(v => v.severity === 'error'), 'verlangte Breite der Netzklasse: neu verlegt, kein Regelfehler')

    console.log('Zeitgrenze und Fenster')
    s.board = b0
    const plain = critique(b0, boardRelease(b0)).items.filter(i => i.fix.length)
    ok(plain.length > 3 && plain.every(i => adviceLabel(i) === 'Möglicher Weg, nicht durchgerechnet: ' && critiqueAdvice(i).length > 0), 'Fenster: ohne Probe als „nicht durchgerechnet" gekennzeichnet')
    ok(adviceLabel({ fix: [] }) === 'Abhilfe: ', 'reiner Hinweis ohne Aufruf bleibt „Abhilfe"')
    const live = json(await toolsOf(s, { live: true }).critique_board({})).items as Item[]
    ok(live.every(i => !i.fix?.length) && live.filter(i => i.untested_fix?.length).length === plain.length && live.filter(i => i.untested_fix).every(i => /^nicht durchgerechnet/.test(i.effect ?? '')), 'Assistent im Fenster: keine Proberechnung, kein Aufruf als Empfehlung')
    const short = (s.critiqueBoard({}, 2500).info as { items: Item[] }).items
    ok(short.some(i => /^nicht durchgerechnet/.test(i.effect ?? '') && i.untested_fix?.length && !i.fix?.length), 'Zeit um: der Rest steht als „nicht durchgerechnet" da')
    ok(s.need() === b0, 'die offene Platine bleibt unberührt')
    const open = (l: Item[]) => l.filter(i => /^nicht durchgerechnet/.test(i.effect ?? '')).length, more = (ms: number) => (s.critiqueBoard({}, ms).info as { items: Item[] }).items
    // Auf einem ausgelasteten Rechner reichen 2,5 s nicht für die nächste Probe: dann mit mehr Zeit nochmal
    let again = more(2500); for (let k = 2; k <= 5 && open(again) >= open(short); k++) again = more(2500 * k)
    ok(open(again) < open(short), `ein zweiter Aufruf rechnet weiter (${open(short)} → ${open(again)} offen)`)
    s.board = { ...b0 }; s.cancelled = () => true; let stopped = false; try { s.critiqueBoard({}) } catch { stopped = true } s.cancelled = undefined
    ok(stopped, 'Abbruch durch den Nutzer beendet auch die Proberechnung')

    console.log('Was nicht hilft, steht nicht als Empfehlung da')
    s.board = b0; const items = json(await T.critique_board({})).items as Item[]
    ok(items.every(i => i.fix?.length ? /\d+ → \d+/.test(i.effect ?? '') : true), 'jede Empfehlung nennt ihre gerechnete Wirkung')
    ok(items.some(i => !i.fix?.length && /^Durchgerechnet, hilft nicht/.test(i.effect ?? '')), 'wirkungslose Vorschläge offen benannt')
    const m = new Mini(40, 30); m.two('R1', 8, 10, 'A', 'B').two('R2', 30, 20, 'A', 'B'); s.board = m.board
    const o = (json(await T.critique_board({})).items as Item[]).find(i => i.topic === 'Offene Verbindung')
    ok(!!o?.fix?.length && /offene Verbindungen? \d+ → \d+/.test(o.effect ?? ''), `offene Verbindung: ${o?.effect}`)
  }

  console.log('Allen Empfehlungen folgen')
  for (const name of only ? names : ['demo', 'usbc', 'buck', 'funk', 'pixel', 'regler', 'usb-led']) {
    const s = board(name), T = toolsOf(s), start = state(s.need()); let now = start, longest = 0, steps = 0
    const log: string[] = []
    for (let round = 0; round < 12; round++) {
      const t0 = Date.now(), l = json(await T.critique_board({})).items as Item[]; longest = Math.max(longest, Date.now() - t0)
      const i = l.find(x => x.fix?.length); if (!i) break
      for (const f of i.fix!) json(await T[f.tool](f.args as object))
      const next = state(s.need()), told = /Note (\d+) → (\d+)/.exec(i.effect ?? ''); steps++
      log.push(`${i.topic}: ${i.effect ?? ''}`)
      if (next.note < now.note || next.open > now.open || next.short > now.short || next.errors > now.errors) ok(false, `${name}, Schritt ${steps} (${i.what}): ${show(now)} → ${show(next)}`)
      if (told && (+told[1] !== now.note || +told[2] !== next.note)) ok(false, `${name}: versprochen ${told[0]}, gekommen ${now.note} → ${next.note}`)
      now = next
    }
    console.log(log.map(x => '        ' + x).join('\n'))
    ok(now.note >= start.note && now.open <= start.open && now.short <= start.short && now.errors <= start.errors, `${name}: nach ${steps} Schritten ${show(start)} → ${show(now)}`)
    ok(longest < 26_000, `${name}: längste Antwort ${(longest / 1000).toFixed(1)} s`)
  }
  console.log(failed ? `\n${failed} FEHLER` : '\nAlles in Ordnung.'); process.exit(failed ? 1 : 0)
}
void main()
