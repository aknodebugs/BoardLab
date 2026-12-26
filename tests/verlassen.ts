// Das offene Projekt verlassen (src/renderer/src/verlassen.ts): Jeder Weg wird mit ungespeicherter Arbeit und einer noch nicht
// zurückgeholten Sicherung gegangen. Danach muss beides irgendwo liegen, oder das Projekt ist noch offen.
import { readFileSync } from 'node:fs'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board } from '../src/core/model'
import { Leaving, WAYS, type Answer, type Ports, type Trouble, type Way } from '../src/renderer/src/verlassen'

let bad = 0; const ok = (c: boolean, m: string) => { if (!c) bad++; console.log((c ? '  ok      ' : '  FEHLER  ') + m) }
const mine = emptyBoard('Meins', 50, 40), old = 'Alte Sicherung'
class Desk {
  open: Board | null = mine; clean: Board | null = null; doc = 1; shelf: string[] = []; files: string[] = []; parked = ''; slot = old; asked: Trouble[] = []; failed = 0
  answers: Answer[] = []; broken = false; slow = 0; hang = 0; back = 0; late: Board | null = null; waits = 0; before: (() => void) | null = null; unwanted: boolean[] = []
  ports: Ports = {
    dirty: () => this.open && this.open !== this.clean ? this.open : null, same: (a, b) => a === b, doc: () => this.doc, known: async () => undefined, front: async () => undefined,
    settle: async () => { if (this.slow-- > 0) return false; if (this.late) { this.files.push(this.late.name); if (this.open === this.late) this.clean = this.late; this.late = null } return true },
    ask: async (_b, t) => { this.asked.push(t); this.before?.(); this.before = null; return this.answers.shift() ?? 'stay' },
    save: async () => { if (this.hang) { this.hang--; this.slow = this.back; this.late = this.open; return 'haengt' } this.files.push(this.open!.name); this.clean = this.open; return true },
    shelve: async (b, unwanted) => { await null; if (this.broken) throw new Error('voll'); this.shelf.push(b.name); this.unwanted.push(unwanted) },
    park: async b => { if (this.broken) throw new Error('voll'); this.parked = b.name },
    aside: async () => { if (this.slot) { this.shelf.push(this.slot); this.slot = '' } },
    secure: async () => { if (this.broken) throw new Error('voll'); this.slot = this.open!.name },
    clear: async () => { if (this.slot !== old) this.slot = '' }, failed: () => { this.failed++ }
  }
  l = new Leaving(this.ports)
  /** Wo liegt die Arbeit jetzt noch? Das offene Projekt zählt nur, solange es offen bleibt */
  has(name: string, still = false) { return this.shelf.includes(name) || this.files.includes(name) || this.parked === name || this.slot === name || still && this.open?.name === name }
}
const run = async () => {
  console.log('Alle Wege')
  for (const way of Object.keys(WAYS) as Way[]) {
    const rule = WAYS[way]
    if (rule === 'offen') { const d = new Desk(); await d.l.leave(way); d.l.now(way); ok(way.startsWith('vorschau') && !d.shelf.length, `${way}: das Projekt bleibt dahinter offen`); continue }
    if (rule === 'sichern') { const d = new Desk(); ok(!!await d.l.leave(way) && d.has('Meins') && d.has(old), `${way}: beides liegt auf der Platte`); d.open = emptyBoard('Neuer', 9, 9); d.broken = true; ok(!await d.l.leave(way) && d.failed === 1, `${way}: geht das nicht, wartet es`); continue }
    for (const a of (rule === 'fragen' ? ['save', 'drop', 'stay'] : ['']) as (Answer | '')[]) {
      const d = new Desk(); if (a) d.answers = [a]
      const r = await d.l.leave(way); ok((a === 'stay' ? !r : !!r) && d.has('Meins', !r) && d.has(old) && d.asked.length === (a ? 1 : 0), `${way}${a ? `, Antwort ${a}` : ''}: Projekt und alte Sicherung sind noch da`)
    }
    const d = new Desk(); d.broken = true; d.answers = ['drop']
    const r = await d.l.leave(way); ok(!r && d.has('Meins', true) && (rule === 'fragen' ? d.asked.join() === ',ablage' : d.failed === 1), `${way}: Die Ablage nimmt nichts an, das Projekt bleibt offen, und es wird gesagt`)
  }
  console.log('Sonderfälle')
  let d = new Desk(); d.clean = d.open; ok(!!await d.l.leave('oeffnen') && !d.asked.length && d.shelf.join() === old, 'Gespeichertes: keine Frage, die alte Sicherung ist trotzdem in Sicherheit')
  d = new Desk(); d.broken = true; d.answers = ['drop', 'drop']; ok(!!await d.l.leave('fenster') && d.asked.join() === ',ablage', 'ausdrücklich verworfen, obwohl die Ablage nicht geht: Man kommt noch heraus')
  d = new Desk(); d.answers = ['drop', 'drop']; d.before = () => { d.open = emptyBoard('Von Claude', 20, 20); d.doc++ }; await d.l.leave('neu'); ok(d.asked.length === 2 && d.shelf.includes('Von Claude') && !d.shelf.includes('Meins'), 'Projekt wechselt während der Frage: Es wird für das neue noch einmal gefragt')
  d = new Desk(); d.slow = 1; d.answers = ['save', 'save']; ok(!!await d.l.leave('fenster') && d.asked.join() === 'haengt,' && d.files.length === 1, 'Speichern hängt: Es wird gesagt, und „Speichern" wartet weiter')
  for (const way of Object.keys(WAYS).filter(w => WAYS[w as Way] === 'fragen') as Way[]) {
    d = new Desk(); d.hang = 1; d.back = 99; d.answers = ['save', 'drop']; const r = await Promise.race([d.l.leave(way), new Promise(r => setTimeout(() => r('nie'), 300))]); ok(r !== 'nie' && !!r && d.asked.join() === ',haengt' && d.shelf.includes('Meins'), `${way}: Speichern kommt nie zurück. Es wird gesagt, und mit „In die Ablage" geht es weiter`)
    d = new Desk(); d.hang = 1; d.back = 99; d.answers = ['save', 'stay']; ok(await Promise.race([d.l.leave(way), new Promise(r => setTimeout(() => r('nie'), 300))]) === null && await d.l.leave(way) === null && d.asked.length === 3, `${way}: abgebrochen, danach lässt sich wieder fragen`)
  }
  d = new Desk(); d.hang = 1; d.back = 1; d.answers = ['save', 'save', 'save']; const slowly = d.l.leave('fenster'); ok(!!await slowly && d.asked.join() === ',haengt,haengt' && d.files.join() === 'Meins' && !d.shelf.length, 'weiter warten, dann kommt es doch an')
  d = new Desk(); d.answers = ['drop']; const both = await Promise.all([d.l.leave('oeffnen'), d.l.leave('fenster')]); ok(!!both[0] && !both[1] && d.asked.length === 1, 'nie zwei Fragen zugleich')
  d = new Desk(); d.answers = ['drop']; await d.l.leave('neu'); ok(d.unwanted.join() === 'true', '„Nicht speichern" ist in der Ablage als solches gekennzeichnet')
  d = new Desk(); const n = d.l.now('rueckgaengig'); ok(await n.done && d.shelf.includes('Meins') && d.has(old), 'Strg+Z über einen Projektwechsel: das Verlassene liegt in der Ablage')
  d = new Desk(); d.clean = d.open; const tip = d.l.now('rueckgaengig', emptyBoard('Weiter', 9, 9)); ok(await tip.done && d.shelf.includes('Weiter') && !d.shelf.includes('Meins'), 'schon mehrere Schritte zurück: Der weiteste Stand des Verlassenen kommt in die Ablage')
  d = new Desk(); await d.l.leave('claude'); d.l.now('claude'); await null; ok(d.shelf.filter(x => x === 'Meins').length === 1, 'schon versorgt: nicht doppelt')
  d = new Desk(); await d.l.leave('claude'); d.l.now('claude'); await d.l.leave('claude'); ok(d.shelf.filter(x => x === 'Meins').length === 2, 'wieder offen und wieder verlassen: Es zählt von vorn')

  // Der Ordner für Sicherungen hängt: Nichts kommt zurück, heraus muss man trotzdem
  const never = () => new Promise<void>(() => undefined), stuckDesk = (...a: Answer[]) => { const x = new Desk(); x.answers = a; Object.assign(x.ports, { shelve: never, park: never, aside: never, clear: never }); x.l = new Leaving(x.ports, 20); return x }
  const ends = <T>(p: Promise<T>) => Promise.race([p, new Promise<'nie'>(r => setTimeout(() => r('nie'), 1500))])
  for (const way of ['fenster', 'demo', 'neu'] as Way[]) {
    d = stuckDesk('drop', 'drop'); let r = await ends(d.l.leave(way)); ok(r !== 'nie' && !!r && d.asked.join() === ',ablage', `${way}: Der Sicherungsordner hängt. Es wird gesagt, und mit „Änderungen verwerfen" geht es weiter`)
    d = stuckDesk('save'); r = await ends(d.l.leave(way)); ok(r !== 'nie' && !!r && d.files.join() === 'Meins', `${way}: gespeichert, der hängende Sicherungsordner hält nicht auf`)
    d = stuckDesk(); d.clean = d.open; r = await ends(d.l.leave(way)); ok(r !== 'nie' && !!r && !d.asked.length, `${way}: nichts ungespeichert, es geht einfach weiter`)
  }
  for (const way of ['fenster', 'demo'] as Way[]) { d = stuckDesk('save', 'drop', 'drop'); d.hang = 1; d.back = 99; const r = await ends(d.l.leave(way)); ok(r !== 'nie' && !!r && d.asked.join() === ',haengt,ablage', `${way}: Datei und Sicherungsordner hängen beide. Nach drei Fragen ist man draußen`) }
  d = stuckDesk(); const kept = await ends(d.l.leave('claude')); ok(kept === null && d.failed === 1 && d.open === mine, 'claude: Hängt die Ablage, wird das Projekt nicht ersetzt')
  d = stuckDesk(); Object.assign(d.ports, { known: never }); d.clean = d.open; ok(!!await ends(d.l.leave('fenster')) && await ends(d.l.leave('fenster')) !== 'nie', 'Sicherungen lassen sich nicht einmal lesen: Schließen geht trotzdem')

  console.log('Im Programm')
  const app = readFileSync('src/renderer/src/App.tsx', 'utf8')
  for (const way of Object.keys(WAYS)) ok(new RegExp(`'${way}'`).test(app), `App.tsx geht den Weg „${way}"`)
  // showBoard ist die einzige Stelle, die das offene Projekt setzt, und verlangt einen Schein oder die Aussage, dass es dasselbe bleibt
  const raw = [...app.matchAll(/\bputBoard\(/g)].length; ok(raw === 2, `putBoard nur in showBoard und quietly (${raw})`)
  ok(!/\bas Left\b|\bLeaving\(/.test(app.replace(/new Leaving\(/, '')), 'kein Schein an verlassen.ts vorbei')
  ok(!/mayLeave|gehen sie verloren/.test(app), 'keine zweite Frage nach Ungespeichertem daneben')
}
void run().then(() => { console.log(bad ? `\n${bad} Fehler` : '\nVerlassen: alles in Ordnung'); process.exit(bad ? 1 : 0) })
