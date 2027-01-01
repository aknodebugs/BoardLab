// Freigaben (Waivers): Fehler sind nie freigebbar, ohne Begründung geht nichts, die Freigabe hängt an Art + Objekten
// (sonst an der Position), überlebt Verschieben und Neuprüfung, verwaist bei Wegfall, zählt nicht mehr gegen „bestellfertig",
// bleibt sichtbar und steht im Bericht; Projekt speichern/laden; MCP-Werkzeug accept_warning.
//   npx tsx tests/waivers.ts
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc, drcWaivable, type Violation } from '../src/core/drc'
import { designReview, designReviewSplit, reviewWaivable } from '../src/core/review/review'
import { orderCheck } from '../src/core/export/order'
import { runChecks } from '../src/core/checks'
import { addWaiver, canWaive, makeWaiver, orphanReason, removeWaiver, sanitizeWaivers, splitWaived, waiverKey, POS_TOL, type Waivable } from '../src/core/review/waivers'
import { checksMarkdown, openWarnings, waiverEntries, waiverMarkdown, type OrderKnown } from '../src/core/review/waiverReport'
import { loadProject, saveProject } from '../src/core/edit/project'
import { scoreDesign } from '../src/core/design/score'
import { moveFootprint } from '../src/core/edit/edit'
import { Session } from '../src/mcp/session'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const throws = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }

// Die Demo selbst ist ohne Warnung: Der Elko an 12 V hat hier zu wenig Reserve
const demo = importKicadPcb(demoKicadPcb(), 'Demo'), board: Board = { ...demo, footprints: demo.footprints.map(f => f.ref === 'C1' ? { ...f, value: '220µF 13V' } : f) }
const W = (o: Partial<Waivable>): Waivable => ({ area: 'drc', kind: 'outside', severity: 'warn', title: 'R1 liegt neben der Platine.', objs: ['R1'], ...o })

console.log('Grundregeln')
{
  ok(/Fehler/.test(throws(() => makeWaiver(W({ severity: 'error' }), 'ist mir egal'))), 'Fehler lassen sich nicht freigeben')
  ok(/Warnungen/.test(throws(() => makeWaiver(W({ severity: 'info' }), 'ist mir egal'))), 'Hinweise brauchen keine Freigabe')
  ok(/Begründung/.test(throws(() => makeWaiver(W({}), ''))) && /Begründung/.test(throws(() => makeWaiver(W({}), '  .'))), 'ohne Begründung keine Freigabe')
  ok(canWaive({ severity: 'warn' }) && !canWaive({ severity: 'error' }) && !canWaive({ severity: 'info' }) && !canWaive({ severity: 'ok' }), 'canWaive nur für Warnungen')
  const w = makeWaiver(W({}), '  Muster-Platine,  bewusst ', '2026-12-09T10:00:00Z')
  ok(w.reason === 'Muster-Platine, bewusst' && w.key === 'drc|outside|R1' && w.date.startsWith('2026-12-09'), 'Begründung bereinigt, Schlüssel Art + Objekt')
  ok(waiverKey(W({ objs: ['C2', 'R1'] })) === waiverKey(W({ objs: ['R1', 'C2'] })), 'Reihenfolge der Objekte egal')
  const p1 = waiverKey(W({ objs: undefined, at: { x: 10.04, y: 5.01 } })), p2 = waiverKey(W({ objs: undefined, at: { x: 10.0, y: 5.0 } }))
  ok(p1 === p2 && p1.includes('@10,5'), 'ohne Objekte gilt die auf 0,1 mm gerundete Position')
  const l = addWaiver(addWaiver(undefined, w), { ...w, reason: 'neu' })
  ok(l.length === 1 && l[0].reason === 'neu', 'gleicher Schlüssel ersetzt die Freigabe')
  ok(removeWaiver(l, w.key) === undefined, 'letzte Freigabe entfernen → Feld fällt weg')
  const sp = splitWaived([W({}), W({ severity: 'error' })], [w], x => x)
  ok(sp.waived.length === 1 && sp.open.length === 1 && sp.open[0].severity === 'error', 'ein Fehler bleibt offen, auch wenn der Schlüssel passt')
  ok(orphanReason(w, [W({ severity: 'error' })])!.includes('Fehler') && !!orphanReason(w, []) && orphanReason(w, [W({})]) === undefined, 'verwaist: kein Befund / jetzt Fehler; sonst zugeordnet')
}

console.log('Regelprüfung: Freigabe überlebt kleine Verschiebung, verwaist bei Wegfall')
{
  // Bauteil R1 außerhalb der Platine → Warnung „outside" mit Bezeichner
  const r1 = board.footprints.findIndex(f => f.ref === 'R1')
  const out = moveFootprint(board, r1, { x: board.bbox.minX - 30 - board.footprints[r1].at.x, y: 0 })
  const d0 = runDrc(out)
  const v = d0.violations.find(x => x.kind === 'outside' && x.refs?.[0] === 'R1')!
  ok(!!v && v.severity === 'warn', 'Ausgangslage: Warnung „liegt neben der Platine" für R1')
  const w = makeWaiver(drcWaivable(v), 'Muster, wird abgeschnitten')
  const b1: Board = { ...out, waivers: [w] }
  const d1 = runDrc(b1)
  ok(d1.warnings === d0.warnings - 1 && d1.waived.length === 1 && !d1.violations.some(x => x.refs?.[0] === 'R1' && x.kind === 'outside'), 'freigegebene Warnung zählt nicht mehr, steht in waived')
  ok(d1.waived[0].waiver.reason === 'Muster, wird abgeschnitten', 'Begründung bleibt am Befund')
  const idx = b1.footprints.findIndex(f => f.ref === 'R1')
  const moved = moveFootprint(b1, idx, { x: 0.3, y: -0.2 })
  ok(runDrc(moved).waived.length === 1, 'nach kleiner Verschiebung (0,3 mm) noch freigegeben')
  const back = moveFootprint(b1, idx, { x: 30 + 10 - 0, y: 0 })
  const dBack = runDrc(back)
  ok(!dBack.violations.some(x => x.refs?.[0] === 'R1' && x.kind === 'outside') && dBack.waived.length === 0, 'Bauteil zurück auf die Platine: Befund weg')
  const ent = waiverEntries(back)
  ok(ent.length === 1 && ent[0].state === 'verwaist' && /nicht mehr/.test(ent[0].why ?? ''), 'die Freigabe ist verwaist und wird mit Grund angezeigt')
  ok(waiverEntries(b1)[0].state === 'aktiv', 'solange der Befund besteht: aktiv')
  // Was nur mit Teiledaten entsteht, ist ohne sie nicht verwaist, sondern nicht prüfbar
  const wb: Board = { ...board, footprints: board.footprints.map((f, i) => i ? f : { ...f, props: { ...f.props, LCSC: 'C25804' } }), waivers: addWaiver([], makeWaiver(W({ area: 'order', kind: 'part-lifecycle', title: 'läuft aus', objs: [board.footprints[0].ref, 'C25804'] }), 'Restbestand gekauft')) }, at = (known?: OrderKnown, b = wb) => waiverEntries(b, { order: [], known })[0]
  ok(at().state === 'aktiv' && /Teiledaten/.test(at().why ?? '') && at({ parts: {} }).state === 'aktiv', 'Freigabe zu einem auslaufenden Teil: ohne Antwort zum Teil nicht verwaist'); ok(at({ parts: { C25804: { stock: 5 } } }).state === 'verwaist', 'mit Teiledaten und ohne Befund: verwaist')
  { const fit = { ...wb, waivers: addWaiver([], makeWaiver(W({ area: 'order', kind: 'part-value', title: 'anderer Wert', objs: [board.footprints[0].ref] }), 'geprüft')) }; ok(at(undefined, fit).state === 'aktiv' && at({ parts: { C25804: { stock: 5 } } }, fit).state === 'verwaist' && /Nicht geprüft/.test(waiverMarkdown(fit, waiverEntries(fit, { order: [] }))), 'Freigabe zu einem unpassenden Teil: ohne Teiledaten nicht prüfbar, und der Bericht sagt es') }
  ok(at({ parts: {} }, { ...wb, footprints: board.footprints.slice(1) }).state === 'verwaist', 'Teil ersetzt: verwaist, auch ohne Antwort zur alten Nummer')
  ok(removeWaiver(back.waivers, w.key) === undefined, 'verwaiste Freigabe lässt sich entfernen')
  // ohne Objekte: Position – „Regeln unter der Fertigungsgrenze" sitzt an der Platinenecke
  const low = { ...board, rules: { ...(runDrc(board).rules), clearance: 0.01 } }
  const dl = runDrc(low), vr = dl.violations.find(x => x.kind === 'rules' && x.severity === 'warn')
  ok(!!vr && !vr.refs, 'Ausgangslage: Warnung ohne Bauteil (Regeln unter der Grenze)')
  if (vr) {
    const wl = makeWaiver(drcWaivable(vr), 'Hersteller akzeptiert 0,01 mm nicht, aber Testplatine')
    ok(!!wl.at && !wl.objs, 'Freigabe ohne Objekte hängt an der Position')
    const sh = (dx: number): Board => ({ ...low, waivers: [wl], bbox: { ...low.bbox, minX: low.bbox.minX + dx } })
    ok(runDrc(sh(0)).waived.some(x => x.item.kind === 'rules'), 'an der Position freigegeben')
    ok(runDrc(sh(POS_TOL * 0.5)).waived.some(x => x.item.kind === 'rules'), `um ${POS_TOL / 2} mm verschoben: weiter freigegeben`)
    ok(!runDrc(sh(POS_TOL * 3)).waived.some(x => x.item.kind === 'rules') && waiverEntries(sh(POS_TOL * 3))[0].state === 'verwaist', `um ${POS_TOL * 3} mm verschoben: verwaist`)
  }
}

console.log('Entwurfsprüfung')
{
  const all = designReview(board), warn = all.find(f => f.severity === 'warn' && f.refs?.length)!
  ok(!!warn, `Ausgangslage: Warnung ${warn?.rule} an ${warn?.refs?.join(',')}`)
  const w = makeWaiver(reviewWaivable(warn), 'laut Datenblatt so erlaubt')
  const b1: Board = { ...board, waivers: [w] }
  const s1 = designReviewSplit(b1)
  ok(s1.waived.length === 1 && !designReview(b1).some(f => f.rule === warn.rule && f.refs?.join() === warn.refs?.join()), 'freigegebene Warnung fehlt in der offenen Liste, steht in waived')
  const errs = all.filter(f => f.severity === 'error')
  if (errs.length) {
    const bad: Board = { ...board, waivers: errs.map(e => ({ key: waiverKey(reviewWaivable(e)), area: 'review', kind: e.rule, objs: e.refs, title: e.title, reason: 'von Hand eingetragen', date: '' })) }
    ok(designReview(bad).filter(f => f.severity === 'error').length === errs.length, 'von Hand eingetragene Freigabe wirkt nicht auf Fehler')
    ok(waiverEntries(bad).every(e => e.state === 'verwaist'), 'solche Freigaben gelten als verwaist („jetzt ein Fehler")')
  }
}

console.log('Bestellampel zählt freigegebene Warnungen nicht mehr')
{
  const o0 = orderCheck(board)
  const warns = o0.items.filter(i => i.level === 'warn')
  ok(warns.length > 0 && o0.level !== 'ok', `Ausgangslage: ${warns.map(i => i.id).join(', ')} (Ampel ${o0.level})`)
  const stops = o0.items.filter(i => i.level === 'stop')
  let b: Board = board
  for (const it of warns) {
    const wv = openWarnings(b).find(x => x.area === 'order' && x.kind === it.id)
    if (wv) b = { ...b, waivers: addWaiver(b.waivers, makeWaiver(wv, 'bewusst: wird von Hand bestückt')) }
  }
  const o1 = orderCheck(b)
  ok(o1.items.filter(i => i.level === 'warn' && i.id !== 'drc-warn' && i.id !== 'dfm-warn').length === 0 && o1.waived.length === warns.filter(i => i.id !== 'drc-warn' && i.id !== 'dfm-warn').length, `freigegebene Punkte verschwinden aus der Liste (${o1.waived.length} in waived)`)
  ok(o1.waived.every(w => w.waiver.reason.length > 2), 'freigegebene Punkte behalten ihre Begründung')
  ok(['ok', 'info'].includes(o1.level) || stops.length > 0, `Ampel nach der Freigabe: ${o1.level}`)
  ok(o1.items.filter(i => i.level === 'stop').length === stops.length, 'Sperren („stop") bleiben alle bestehen')
  // Sperre lässt sich nicht freigeben
  const named = board.footprints.filter(f => f.ref && f.pads.length)
  const dup = { ...board, footprints: board.footprints.map(f => f === named[1] ? { ...f, ref: named[0].ref } : f) }
  const od = orderCheck(dup), st = od.items.find(i => i.level === 'stop')!
  ok(!openWarnings(dup).some(x => x.title === st.title), 'eine Sperre taucht nicht unter den freigebbaren Warnungen auf')
  const forced: Board = { ...dup, waivers: [{ key: 'order||' + st.refs!.slice().sort().join(','), area: 'order', kind: '', objs: st.refs, title: st.title, reason: 'erzwungen', date: '' }] }
  ok(orderCheck(forced).items.some(i => i.level === 'stop'), 'auch eine von Hand eingetragene Freigabe hebt keine Sperre auf')
  // Bewertung und Prüfansicht folgen
  const s0 = scoreDesign(board, { qty: 5 }), s1 = scoreDesign(b, { qty: 5 })
  ok(s1.score >= s0.score, `Bewertung steigt nicht fallend (${s0.score} → ${s1.score})`)
  const rc = runChecks(board)
  ok(rc.length > 0 && !rc.some(f => f.drc && f.severity === 'warn' && f.title.includes('freigegeben')), 'Prüfansicht rechnet weiter (Sammelzeilen nur mit offenen Verstößen)')
}

console.log('Projekt und Bericht')
{
  const w = makeWaiver(reviewWaivable(designReview(board).find(f => f.severity === 'warn' && f.refs?.length)!), 'Teil des Konzepts | mit Strich', '2026-12-09T08:00:00Z')
  const b: Board = { ...board, waivers: [w] }
  const back = loadProject(saveProject(b))
  ok(JSON.stringify(back.waivers) === JSON.stringify(b.waivers), 'Freigaben überstehen Speichern und Laden')
  ok(designReview(back).length < designReview(board).length, 'nach dem Laden wirken sie sofort')
  const md = waiverMarkdown(b)
  ok(md.includes('Freigegebene Warnungen') && md.includes('Teil des Konzepts / mit Strich') && md.includes('09.12.2026') && md.includes(w.title), 'Bericht nennt Warnung, Begründung (Tabellenzeichen entschärft) und Datum')
  ok(waiverMarkdown(board) === '', 'ohne Freigaben kein Bericht')
  const orphMd = waiverMarkdown({ ...b, footprints: [] as Board['footprints'] })
  ok(orphMd.includes('Verwaiste'), 'verwaiste stehen getrennt im Bericht')
  ok(checksMarkdown([], []) === '' && checksMarkdown([{ id: 'a', q: 'V', target: { kind: 'net', net: '+3V3' }, nom: 3.3, tolPct: 5 }], []).includes('nicht geprüft'), 'Prüfbericht')
  ok(sanitizeWaivers([{ area: 'drc', kind: 'k', reason: 'r1x', objs: ['A', 7] }])![0].objs!.join() === 'A', 'beim Laden bereinigt (Objekte nur Text)')
  const old = loadProject(saveProject(board))
  ok(old.waivers === undefined && runDrc(old).waived.length === 0, 'altes Projekt ohne Freigaben läuft wie bisher')
}

console.log('MCP: accept_warning')
{
  const s = new Session(); s.board = board
  const l0 = s.acceptWarning({ action: 'list' }) as { open_warnings: { key: string }[] }
  ok(l0.open_warnings!.length > 0 && l0.open_warnings!.every(w => w.key), `list: ${l0.open_warnings!.length} offene Warnungen mit Schlüssel`)
  const key = l0.open_warnings![0].key
  ok(/Begründung/.test(throws(() => s.acceptWarning({ action: 'accept', keys: [key] }))), 'accept ohne Begründung verweigert')
  ok(/keine offene/i.test(throws(() => s.acceptWarning({ action: 'accept', keys: ['drc|short|X'], reason: 'ja' }))), 'unbekannter Schlüssel (z. B. ein Fehler) verweigert')
  const a = s.acceptWarning({ action: 'accept', keys: [key], reason: 'Nutzer nimmt es bewusst hin' })
  ok(a.accepted === 1 && s.board!.waivers!.length === 1, 'accept legt die Freigabe im Projekt an')
  const l1 = s.acceptWarning({ action: 'list' }) as { open_warnings: unknown[]; accepted: unknown }
  ok(l1.open_warnings!.length === l0.open_warnings!.length - 1 && (l1.accepted as unknown[]).length === 1, 'Warnung wandert von offen zu angenommen')
  const rc = s.runChecks({}) as { accepted: { warnings: number } }
  ok(rc.accepted.warnings >= 0, 'run_checks nennt die Zahl freigegebener Warnungen')
  const r = s.acceptWarning({ action: 'remove', keys: [key] })
  ok(r.removed === 1 && !s.board!.waivers, 'remove nimmt die Freigabe zurück')
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
