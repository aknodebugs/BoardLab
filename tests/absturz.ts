// Die Oberfläche stürzt ab oder hängt: Der Nutzer entscheidet, nichts startet von selbst im Kreis, und Claude erfährt es sofort.
//   npx tsx tests/absturz.ts
import { guard, type Guarded } from '../src/main/absturz'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const tick = () => new Promise(r => setTimeout(r, 5))
function stage(alive: () => boolean = () => false) {
  const on: Record<string, (r: string) => void> = {}, log: string[] = [], boxes: { buttons: string[]; message: string; def: number; click(n: number): void; closed: boolean }[] = []
  const w: Guarded = {
    on: (ev: string, cb: (r: string) => void) => { on[ev] = cb },
    ask: x => new Promise(res => { const b = { buttons: x.buttons!, message: x.message, def: x.defaultId!, click: res, closed: false }; x.signal.addEventListener('abort', () => { b.closed = true; res(x.cancelId!) }); boxes.push(b) }),
    alive: async () => alive(), reload: () => { log.push('neu') }, kill: () => { log.push('beenden'); on.gone('killed') }, close: () => { log.push('zu') }
  }
  let t = 0
  guard(w, { down: (_why, dead) => { log.push(dead ? 'tot' : 'hängt') }, back: () => { log.push('wieder da') } }, () => t, 20)
  return { w, on, log, boxes, later: (ms: number) => { t += ms } }
}
{
  const s = stage(); s.on.gone('crashed'); ok(s.log.join() === 'tot' && s.boxes[0].buttons.join() === 'Oberfläche neu starten,BoardLab schließen', 'Absturz: sofort gemeldet, der Nutzer wird gefragt'); await tick(); ok(s.log.join() === 'tot', 'ohne Klick startet nichts neu')
  s.boxes[0].click(0); await tick(); ok(s.log.join() === 'tot,neu', '„Oberfläche neu starten" lädt sie neu')
  s.on.gone('oom'); s.boxes[1].click(1); await tick(); ok(s.log.at(-1) === 'zu', '„Schließen" schließt')
}
{
  const s = stage(); for (let i = 0; i < 3; i++) { s.on.gone('crashed'); s.boxes[i].click(0); await tick() } ok(s.boxes[1].def === 0 && s.boxes[2].def === 1 && /immer wieder/.test(s.boxes[2].message), 'dritter Absturz kurz nacheinander: rät zum Schließen'); s.later(6 * 60_000); s.on.gone('crashed'); ok(s.boxes[3].def === 0, 'Abstürze von vorhin zählen nicht ewig')
  const e = stage(); e.on.gone('clean-exit'); ok(!e.log.length && !e.boxes.length, 'ordentlich beendet: nichts')
}
{
  const s = stage(); s.on.hang(''); await tick(); ok(s.log.join() === 'hängt' && s.boxes[0].buttons[0] === 'Weiter warten', 'hängt: Der Nutzer kann warten'); s.on.hang(''); ok(s.boxes.length === 1, 'eine Meldung, nicht viele')
  s.on.back(''); await tick(); ok(s.boxes[0].closed && s.log.join() === 'hängt,wieder da', 'antwortet wieder: Die Meldung verschwindet, nichts wird geschlossen')
  s.on.hang(''); await tick(); s.boxes[1].click(1); await tick(); ok(s.log.slice(2).join() === 'hängt,beenden,tot,neu' && s.boxes.length === 2, 'hängende Oberfläche neu starten: ohne zweite Frage')
  s.on.hang(''); await tick(); s.on.gone('crashed'); await tick(); ok(s.boxes[2].closed && s.boxes.length === 4 && s.log.at(-1) === 'tot', 'erst hängend, dann abgestürzt: nur noch die Meldung zum Absturz')
}
{
  // Electron meldet „antwortet nicht" auch 5 s nach jedem aufgehaltenen Schließen
  const s = stage(() => true); s.on.hang(''); await tick(); ok(!s.log.length && !s.boxes.length, 'Fehlalarm: Die Oberfläche antwortet auf Nachfrage, also keine Meldung, und Claude arbeitet weiter')
  let lives = false; const h = stage(() => lives); h.on.hang(''); await tick(); ok(h.log.join() === 'hängt' && h.boxes.length === 1, 'hängt wirklich: gemeldet'); lives = true; await new Promise(r => setTimeout(r, 60)); ok(h.boxes[0].closed && h.log.join() === 'hängt,wieder da', 'antwortet später auf Nachfrage: Meldung weg, auch ohne Nachricht von Electron')
  await new Promise(r => setTimeout(r, 60)); ok(h.log.length === 2, 'danach Ruhe')
  let late!: (v: boolean) => void; const g = stage(); g.w.alive = () => new Promise(r => { late = r }); g.on.hang(''); g.on.gone('crashed'); late(false); await tick(); ok(g.log.join() === 'tot' && g.boxes.length === 1, 'stürzt während der Nachfrage ab: nur die Meldung zum Absturz')
}
console.log(failed ? `\n${failed} Fehler` : '\nAbsturz der Oberfläche: alles in Ordnung')
process.exit(failed ? 1 : 0)
