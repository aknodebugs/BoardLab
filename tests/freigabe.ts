// Freigabeseite und interaktive Stückliste: Bestätigungen gelten nur für ihren Stand, das Bündel nennt Offenes, die HTML-Seite kommt ohne Netz aus
import { runInNewContext } from 'node:vm'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import type { Board } from '../src/core/model'
import { bomLines } from '../src/core/export/jlc'
import { bomPage } from '../src/core/export/bomPage'
import { cleanSignoff, sign, signoffText, signStates, stockView } from '../src/core/export/signoff'
import { openPackage, releaseBundle } from '../src/core/export/bundle'
import { fabPackage } from '../src/core/export/fabPackage'
import { loadProject, saveProject } from '../src/core/edit/project'
import { unzipSync, strFromU8 } from 'fflate'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
async function main() {
  const b = importKicadPcb(demoKicadPcb(), 'Demo'), T = Date.UTC(2026, 0, 2, 12), confirm = ['Drehung ansehen', 'Belegung vergleichen']
  console.log('Bestätigungen')
  const s = sign(b, confirm[0], true, T), moved: Board = { ...s, footprints: s.footprints.map((f, i) => i ? f : { ...f, at: { x: f.at.x + 1, y: f.at.y } }) }
  ok(signStates(s, confirm)[0].at === T && !signStates(s, confirm)[1].at, 'gesetzter Haken mit Zeit, der andere bleibt offen')
  ok(signStates(moved, confirm)[0].stale === true && !signStates(moved, confirm)[0].at, 'Bauteil verschoben: Haken gilt nicht mehr')
  ok(!signStates(sign(s, confirm[0], false), confirm)[0].at && sign(moved, confirm[1], true).signoff!.items.length === 1, 'zurücknehmen; alte Stände fallen weg')
  const back = loadProject(saveProject({ ...s, signoff: { ...s.signoff!, by: 'Muster' } })); ok(signStates(back, confirm)[0].at === T && back.signoff?.by === 'Muster', 'übersteht Speichern und Laden')
  ok(cleanSignoff({ items: 'x' }) === null && cleanSignoff({ items: [{ text: 1 }, { text: 'a', at: 1, sum: 's' }] })!.items.length === 1, 'Unlesbares fällt weg')
  console.log('Bestand')
  const l = bomLines(b), codes = [...new Set(l.map(x => x.lcsc).filter(Boolean))], P = (stock: number) => ({ stock, prices: [], price: 0 }) as never
  const none = stockView(b, undefined, 5), all = stockView(b, Object.fromEntries(codes.map(c => [c, P(1e6)])), 5, T), bad = stockView(b, Object.fromEntries(codes.map((c, i) => [c, i === 0 ? P(0) : i === 1 ? P(1) : i === 2 ? null : P(1e6)])), 5, T)
  ok(none.at === undefined && none.ok === 0 && none.unknown.length === l.length, 'nicht abgefragt zählt nie als vorhanden')
  ok(all.ok === codes.length && !all.short.length && (codes.length < 3 || bad.gone.length === 1 && bad.short.length === 1 && bad.unknown.length === all.unknown.length + 1), `ausreichend, zu wenig, nicht lieferbar, unbekannt (${codes.length} Nummern)`)
  const x4 = stockView({ ...b, footprints: b.footprints }, codes[0] ? { [codes[0]]: P(l.filter(q => q.lcsc === codes[0]).reduce((n, q) => n + q.refs.length, 0) * 5) } : {}, 5, T); ok(!x4.short.length && (!codes.length || x4.ok === 1), 'genau so viele wie nötig reicht')
  console.log('Freigabe.txt')
  const text = signoffText('Demo\nX', 'B', new Date(T), { verdict: 'fast fertig', states: [...signStates(s, confirm), { text: 'Alt', stale: true }], by: 'Muster', blockers: ['Verbindung offen'], todo: [], notChecked: ['Auftrag'], stock: bad })
  ok(/\[x\] Drehung ansehen \(/.test(text) && /\[ \] Belegung vergleichen/.test(text) && /\[ \] Alt \(war bestätigt/.test(text) && text.indexOf('[ ] Belegung') > text.indexOf('NICHT bestätigt'), 'Bestätigtes und nicht Bestätigtes getrennt')
  ok(/Freigabe Demo X, Revision B/.test(text) && /Freigegeben von: Muster/.test(text) && /- Verbindung offen/.test(text) && /- Auftrag/.test(text), 'Name, Sperren und nicht Geprüftes')
  ok(/nicht abgefragt/.test(signoffText('A', 'A', new Date(T), { verdict: 'x', states: [], blockers: [], todo: [], notChecked: [], stock: none })) && /kein Name eingetragen/.test(signoffText('A', 'A', new Date(T), { verdict: 'x', states: [], blockers: [], todo: [], notChecked: [] })), 'ohne Abfrage und ohne Namen steht das da')
  console.log('Interaktive Stückliste')
  const info = { project: 'Demo </script><b>', rev: 'A', date: '02.01.2026' }, evil = { ...b, footprints: b.footprints.map(f => f.ref !== l[0].refs[0] ? f : { ...f, value: '"><img src=x onerror=alert(1)></script>' }) }, { html, parts } = bomPage(evil, info), n = l.reduce((k, q) => k + q.refs.length, 0)
  ok(parts === n && (html.match(/<g class="t"/g) ?? []).length === n && (html.match(/data-l="/g) ?? []).length === bomLines(evil).length, `${n} Bauteile, jedes genau einmal im Bild und in der Liste`)
  ok(!/https?:|src=x onerror=alert\(1\)>|<img/.test(html.replace(/&#\d+;/g, '')) && /default-src 'none'/.test(html) && (html.match(/<\/script>/g) ?? []).length === 2, 'keine Adresse, nichts wird nachgeladen, fremder Text bleibt Text')
  const data = JSON.parse(/<script id="d"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]) as { key: string; parts: { i: number; l: number; r: string }[] }
  ok(data.parts.length === n && new Set(data.parts.map(p => p.i)).size === n && bomPage(b, info).html !== html && !bomPage(evil, { ...info, rev: 'B' }).html.includes(data.key), 'andere Revision: eigene Haken')
  const js = /<script>(\(\(\)=>[\s\S]*?)<\/script>/.exec(html)![1]; ok((() => { try { runInNewContext(`(()=>{return;${js}})()`); return true } catch { return false } })(), 'das Skript ist gültig')
  ok(bomPage({ ...b, footprints: [] }, info).parts === 0, 'leere Platine')
  const dnp = { ...b, footprints: b.footprints.map(f => f.ref === l[0].refs[0] ? { ...f, dnp: true } : f) }; ok(bomPage(dnp, info).parts === n - 1, 'nicht bestückte Teile fehlen')
  console.log('Bündel')
  const pk = await fabPackage(b, { dx: 0.3, date: new Date(T) }), bu = await releaseBundle(pk, { rev: 'A', date: new Date(T), sign: { verdict: 'fast fertig', states: signStates(s, confirm), blockers: [], todo: [], notChecked: [] } }), z = unzipSync(bu.zip), page = Object.keys(z).find(k => /Bestuecken\.html$/.test(k))
  ok(!!page && /<!doctype html>/.test(strFromU8(z[page])) && /\[ \] Belegung/.test(strFromU8(z['Freigabe.txt'])), 'Seite und Freigabe liegen darin')
  const o = await openPackage(bu.zip); ok(o.sums?.state === 'ok' && !o.files.some(f => /\.html$/.test(f.name)), 'Bündel lässt sich wieder prüfen, die Seite zählt nicht als Fertigungsdatei')
  if (process.argv[2]) { const { writeFileSync } = await import('node:fs'); writeFileSync(process.argv[2], bomPage(b, { ...info, project: 'Demo' }).html) }
  console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
}
void main()
