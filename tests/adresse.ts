// Die Adresse für KI-Programme über mehrere Fenster hinweg: Es lauscht immer höchstens eines, ausgeschaltet bleibt aus, und beim Beenden bleibt nichts zurück.
//   npx tsx tests/adresse.ts
import './fixtures/heim'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { holdAccess, savedIn, type AccessHold, type Saved } from '../src/main/adresse'
import { beforeQuit } from '../src/main/beenden'
import type { HttpAccess } from '../src/main/httpAnschluss'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const dir = mkdtempSync(join(tmpdir(), 'boardlab-fenster-')), sleep = (ms: number) => new Promise(r => setTimeout(r, ms)), KEY = 'k'.repeat(40)
/** Rechner mit Anschlüssen: Jeder lässt sich nur einmal öffnen */
const machine = () => { let next = 50000; const open = new Map<number, string>(); return { open, start: (delay = 20) => async (s: Saved): Promise<HttpAccess> => {
  await sleep(delay); const port = s.port || ++next; if (open.has(port)) throw Object.assign(new Error('belegt'), { code: 'EADDRINUSE' })
  open.set(port, s.key); return { url: `http://127.0.0.1:${port}/mcp`, port, count: () => 0, close: async () => { await sleep(5); open.delete(port) } } } } }
let n = 0
const fileWith = (s?: Partial<Saved>) => { const f = join(dir, ++n + '.json'); if (s) writeFileSync(f, JSON.stringify({ on: true, port: 0, key: KEY, ...s })); return f }
const get = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Saved, none = { every: 1e6 }
try {
  console.log('Datei')
  {
    const f = fileWith({ port: 4711 }), s = savedIn(f); ok(s.read().port === 4711 && s.read().on, 'gelesen')
    writeFileSync(f, '{ "on": tr'); ok(s.read().on && s.read().key === KEY, 'gerade nicht lesbar: der letzte Stand gilt, niemand wird hinausgeworfen')
    rmSync(f); ok(!s.read().on, 'gelöscht heißt aus'); ok(!savedIn(fileWith()).read().on, 'nie angelegt heißt aus')
    const g = fileWith({}), a = savedIn(g); a.change(x => ({ ...x, port: 5000 })); ok(get(g).port === 5000 && a.change(() => null) === null && get(g).port === 5000 && readdirSync(dir).every(x => !/sperre|tmp/.test(x)), 'geändert, nichts bleibt liegen; null ändert nichts')
    const lock = g + '.sperre'; writeFileSync(lock, ''); const old = Date.now() / 1000 - 60; utimesSync(lock, old, old); a.change(x => ({ ...x, port: 5001 })); ok(get(g).port === 5001, 'liegengebliebene Sperre eines Absturzes hält nicht auf')
    writeFileSync(lock, ''); let e = ''; try { a.change(x => x) } catch (x) { e = (x as Error).message } ok(/anderes BoardLab-Fenster/.test(e) && statSync(lock).size === 0, 'ändert ein anderes Fenster gerade, wird gewartet und dann gesagt, warum es nicht geht'); rmSync(lock)
    writeFileSync(lock, ''); const ahead = Date.now() / 1000 + 3600; utimesSync(lock, ahead, ahead); a.change(x => ({ ...x, port: 5002 })); ok(get(g).port === 5002, 'Sperre mit einem Datum in der Zukunft (Uhr zurückgestellt) gilt als liegengeblieben')
    mkdirSync(lock); utimesSync(lock, old, old); let e2 = ''; try { a.change(x => ({ ...x, port: 5003 })) } catch (x) { e2 = (x as Error).message } ok(!e2 && get(g).port === 5003 && !existsSync(lock), 'auch ein Ordner an ihrer Stelle hält nicht auf ' + e2)
    // Echte Fenster sind eigene Prozesse: Drei zählen zugleich hoch, keine Änderung darf verloren gehen
    const z = fileWith({ port: 2000 }), code = `import(${JSON.stringify(pathToFileURL(resolve('src/main/adresse.ts')).href)}).then(m=>{const s=m.savedIn(${JSON.stringify(z)});for(let i=0;i<60;i++)s.change(x=>({...x,port:x.port+1}))})`
    const ends = await Promise.all([1, 2, 3].map(() => new Promise(r => spawn(process.execPath, ['--import', 'tsx', '-e', code], { stdio: 'inherit' }).on('close', r)))); ok(ends.every(x => x === 0) && get(z).port === 2180, `drei Prozesse ändern zugleich, nichts geht verloren (${get(z).port - 2000} von 180)`)
  }
  console.log('Ein Fenster')
  {
    const m = machine(), f = fileWith({}), st = savedIn(f), h = holdAccess({ store: { ...st, change: () => { throw new Error('Platte voll') } }, start: m.start(), ...none }); await h.ready
    ok(!m.open.size && !h.state().url && /Platte voll/.test(h.state().problem ?? ''), 'lässt sich der Anschluss nicht merken, wird der Server wieder geschlossen')
    const e = await h.turn('neu').then(() => '', x => (x as Error).message); ok(/Platte voll/.test(e) && !m.open.size, 'ebenso bei einer neuen Kennung'); await h.close()
  }
  {
    const m = machine(), f = fileWith({}), h = holdAccess({ store: savedIn(f), start: m.start(), ...none }); await h.ready; const was = get(f), url = h.state().url
    const bad = holdAccess({ store: savedIn(f), start: async () => { throw new Error('geht nicht') }, ...none }); await bad.ready; await bad.close()
    let fail = false; const st = savedIn(f), g = holdAccess({ store: { read: st.read, change: x => { if (fail) throw new Error('Platte voll'); return st.change(x) } }, start: m.start(), ...none }); await g.ready; await g.close(); await h.close()
    const k = holdAccess({ store: { read: st.read, change: x => { if (fail) throw new Error('Platte voll'); return st.change(x) } }, start: m.start(), ...none }); await k.ready; fail = true
    await k.turn('neu').catch(() => undefined); ok(k.state().url === url && m.open.size === 1 && get(f).key === was.key, 'neue Kennung nicht gespeichert: Die bisherige Adresse läuft weiter')
    const e = await k.turn('aus').then(() => '', x => (x as Error).message); ok(!!e && !m.open.size && !k.state().url, 'Ausschalten schließt auch dann, wenn es sich nicht merken lässt'); fail = false
    await k.turn('an'); ok(m.open.size === 1 && k.state().url === url, 'wieder eingeschaltet: dieselbe Adresse'); await k.close()
  }
  {
    const m = machine(), f = fileWith({}), h = holdAccess({ store: savedIn(f), start: m.start(150), ...none }); await sleep(20); const c = h.close(), t = h.turn('an').catch(() => undefined), u = h.turn('neu').catch(() => undefined); await Promise.all([c, t, u]); await sleep(200)
    ok(!m.open.size, 'schließen, während gerade geöffnet wird, und danach noch geklickt: Nichts lauscht mehr')
  }
  {
    const m = machine(), f = fileWith({}), h = holdAccess({ store: savedIn(f), start: m.start(5), ...none }); await Promise.all([h.turn('an'), h.turn('neu'), h.turn('aus'), h.turn('an'), h.turn('neu')]); ok(m.open.size === 1 && h.state().url.includes(String(get(f).port)), 'schnelle Klicks hintereinander: ein Server, der gemerkte')
    const c = h.credentials(); ok(c?.key === get(f).key && c.url === h.state().url, 'Adresse und Kennung gehören zusammen'); writeFileSync(f, JSON.stringify({ ...get(f), key: 'x'.repeat(40) })); ok(h.credentials() === null, 'in einem anderen Fenster erneuert: keine Mischung aus alter Adresse und neuer Kennung'); await h.close()
  }
  console.log('Schreibgeschützt')
  {
    const m = machine(), f = fileWith({}), hold = () => holdAccess({ store: savedIn(f), start: m.start(5), every: 40 }), a = hold(); await a.ready; const b = hold(); await b.ready; chmodSync(f, 0o444)
    const s = await a.turn('aus').catch((x: Error) => ({ problem: 'Fehler: ' + x.message, on: true, url: '' })); await sleep(400)
    ok(!m.open.size && !b.state().url && !s.on && !b.state().on && /schreibgeschützt/.test(s.problem ?? '') && !/EPERM|EACCES|rename/.test(s.problem ?? ''), 'ausgeschaltet gilt trotzdem, auch im zweiten Fenster, und es steht auf Deutsch da: ' + s.problem)
    const c = hold(); await c.ready; await sleep(100); ok(!m.open.size && !c.state().on, 'ein später geöffnetes Fenster schaltet auch nicht wieder ein')
    const e = await b.turn('an').then(() => '', (x: Error) => x.message), n = await b.turn('neu').then(() => '', (x: Error) => x.message); await sleep(200); ok(/schreibgeschützt/.test(e) && /schreibgeschützt/.test(n) && !/EPERM|EACCES/.test(e + n) && !m.open.size, 'einschalten und erneuern sagen, was zu tun ist: ' + e)
    chmodSync(f, 0o666); const o = await b.turn('an'); await sleep(200); ok(m.open.size === 1 && !!o.url && !o.problem && !existsSync(f + '.aus'), 'Schreibschutz weg: geht wieder, und nichts bleibt liegen'); await Promise.all([a, b, c].map(x => x.close()))
  }
  console.log('Mehrere Fenster')
  {
    const m = machine(), f = fileWith({}), h = holdAccess({ store: savedIn(f), start: m.start(120), ...none }); await sleep(30); savedIn(f).change(s => ({ ...s, on: false })); await h.ready
    ok(!get(f).on && !m.open.size && !h.state().url, 'ausgeschaltet, während ein anderes Fenster gerade öffnet: Aus bleibt aus'); await h.close()
  }
  {
    const m = machine(), f = fileWith({}), a = holdAccess({ store: savedIn(f), start: m.start(40), ...none }), b = holdAccess({ store: savedIn(f), start: m.start(90), ...none }); await Promise.all([a.ready, b.ready])
    ok(m.open.size === 1 && m.open.has(get(f).port), 'zwei Fenster öffnen zugleich ohne gemerkten Anschluss: Nur eines lauscht'); await a.close(); await b.close()
  }
  {
    const m = machine(), f = fileWith(), w = [1, 2, 3].map(i => holdAccess({ store: savedIn(f), start: m.start(i * 20), every: 40 })); await Promise.all(w.map(x => x.turn('an'))); await sleep(500)
    ok(m.open.size === 1 && m.open.get(get(f).port) === get(f).key, 'in drei Fenstern zugleich eingeschaltet: eine Adresse, eine Kennung')
    await w[2].turn('neu'); await sleep(500); ok(m.open.size === 1 && w[2].state().url.includes(String(get(f).port)), 'erneuert: Sie läuft in dem Fenster, in dem geklickt wurde')
    await w[2].close(); await sleep(400); ok(m.open.size === 1 && w.slice(0, 2).filter(x => x.state().url).length === 1, 'geschlossen: Eines der übrigen übernimmt'); await Promise.all(w.map(x => x.close())); ok(!m.open.size, 'alle zu: nichts lauscht mehr')
  }
  {
    // Zufällige Klicks in vier Fenstern, die kommen und gehen; danach muss alles zusammenpassen
    let seed = 7; const rnd = (k: number) => { seed = seed * 1103515245 + 12345 & 0x7fffffff; return seed % k }; let bad = 0, two = 0
    for (let round = 0; round < 12; round++) {
      const m = machine(), f = fileWith(), all: AccessHold[] = [], add = () => { const h = holdAccess({ store: savedIn(f), start: m.start(rnd(30)), every: 25 + rnd(30) }); all.push(h); return h }, jobs: Promise<unknown>[] = []
      for (let i = 0; i < 4; i++) add()
      for (let i = 0; i < 30; i++) { const h = all[rnd(all.length)], k = rnd(8); jobs.push((k < 3 ? h.turn('an') : k < 5 ? h.turn('neu') : k < 7 ? h.turn('aus') : h.close()).catch(() => undefined)); if (k === 7) add(); await sleep(rnd(25)) }
      await Promise.all(jobs); await sleep(450); const s = get(f), want = s.on ? 1 : 0; if (m.open.size > 1) two++; if (m.open.size !== want || want && m.open.get(s.port) !== s.key) bad++
      await Promise.all(all.map(x => x.close())); if (m.open.size) bad++
    }
    ok(!bad && !two, `360 zufällige Klicks in wechselnden Fenstern: Am Ende lauscht genau, was gemerkt ist (${bad} falsch, ${two} doppelt)`)
  }
  console.log('Beenden')
  {
    class App extends EventEmitter { quits = 0; held = false; quit() { this.quits++; this.held = false; this.emit('will-quit', { preventDefault: () => { this.held = true } }) } }
    const app = new App(); let closed = 0, installed = 0
    beforeQuit(app, () => sleep(60).then(() => { closed++ })); beforeQuit(app, () => sleep(120).then(() => { installed++ })); app.quit(); ok(app.held && !closed, 'das Beenden wartet'); await sleep(250); ok(closed === 1 && installed === 1 && app.quits === 2 && !app.held, 'erst wenn alle Schritte fertig sind, geht es zu Ende, jeder läuft einmal')
    const idle = new App(); beforeQuit(idle, () => null); idle.quit(); ok(!idle.held, 'nichts zu tun: kein Aufschub')
    const stuck = new App(), say = console.error; console.error = () => undefined; beforeQuit(stuck, () => new Promise(() => undefined), 80); beforeQuit(stuck, () => Promise.reject(new Error('x'))); stuck.quit(); await sleep(200); console.error = say; ok(stuck.quits === 2 && !stuck.held, 'hängt oder scheitert ein Schritt, endet das Programm trotzdem')
  }
} finally { rmSync(dir, { recursive: true, force: true }) }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
