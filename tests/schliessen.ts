// Fenster schließen (src/main/schliessen.ts): erst wenn die Oberfläche fertig ist
import { readFileSync } from 'node:fs'
import { CloseGate } from '../src/main/schliessen'
let bad = 0; const ok = (c: boolean, m: string) => { if (!c) bad++; console.log((c ? '  ok      ' : '  FEHLER  ') + m) }, wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const make = (say = false) => { const n = { sent: 0, stuck: 0, closed: 0, quit: 0 }, g = new CloseGate({ send: () => { n.sent++ }, stuck: async () => { n.stuck++; return say }, close: () => { n.closed++ }, quit: () => { n.quit++ } }, 30); return { g, n } }
const run = async () => {
  let { g, n } = make(); ok(g.request(), 'Oberfläche noch nicht da: schließt sofort')
  g.alive(true); ok(!g.request(), 'Schließen wartet'); g.heard(); await wait(60); ok(!n.stuck && !n.closed, 'der Nutzer darf überlegen')
  g.answer(false); ok(!n.closed && !g.request() && n.sent === 2, 'Abbrechen: Das Fenster bleibt, das nächste Schließen fragt wieder'); g.heard(); g.answer(true); ok(n.closed === 1 && !n.quit && g.request(), 'fertig: Es schließt'); g.answer(true); ok(n.closed === 1, 'späte Antwort zählt nicht')
  ;({ g, n } = make()); g.alive(true); g.quit(); g.request(); g.answer(true); ok(n.quit === 1 && !n.closed, 'Beenden beendet danach das ganze Programm')
  ;({ g, n } = make()); g.alive(true); g.quit(); g.request(); g.answer(false); g.request(); g.answer(true); ok(!n.quit && n.closed === 1, 'abgebrochenes Beenden: danach schließt nur das Fenster')
  ;({ g, n } = make(true)); g.alive(true); g.request(); await wait(60); ok(n.stuck === 1 && n.closed === 1, 'keine Antwort: Der Nutzer entscheidet, trotzdem schließen')
  ;({ g, n } = make(false)); g.alive(true); g.request(); await wait(50); ok(n.stuck >= 1 && !n.closed, 'keine Antwort, weiter warten'); g.answer(true); ok(n.closed === 1, 'dann doch noch eine')
  ;({ g, n } = make()); g.alive(true); g.request(); g.alive(false); ok(!n.closed && g.request(), 'Oberfläche stürzt während der Frage ab: Das Fenster bleibt für die Meldung stehen, das nächste Schließen geht')
  ;({ g, n } = make(true)); g.alive(true); g.request(); g.heard(); g.request(); await wait(60); ok(n.sent === 2 && n.stuck === 1 && n.closed === 1, 'Oberfläche hängt erst nach der Frage: Noch einmal schließen fragt nach und führt heraus')
  ;({ g, n } = make(true)); g.alive(true); g.request(); g.heard(); g.request(); g.heard(); await wait(60); ok(!n.stuck && !n.closed, 'sie lebt noch: Die Frage bleibt, sonst nichts')
  ;({ g, n } = make()); g.alive(true); g.release(); ok(g.request(), 'Neustart für ein Update: keine zweite Frage')
  const quit = ['index', 'update', 'assistant', 'knowledge', 'liveView'].map(f => readFileSync(`src/main/${f}.ts`, 'utf8')).join('\n').match(/on\('before-quit'.*/g) ?? []
  ok(quit.length === 1 && /\.quit\(\)/.test(quit[0]!), 'before-quit räumt nichts ab: Der Nutzer kann das Beenden noch abbrechen')
}
void run().then(() => { console.log(bad ? `\n${bad} Fehler` : '\nSchließen: alles in Ordnung'); process.exit(bad ? 1 : 0) })
