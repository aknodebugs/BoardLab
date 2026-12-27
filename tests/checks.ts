// Soll/Ist-Prüfungen: Spannung, Strom und Leistung gegen die Simulation, Toleranz und Grenzen, Abstand zur Grenze,
// „unbekannt" mit Grund statt erfundener Werte, Vorschläge aus der Inbetriebnahme-Checkliste, Speichern im Projekt
// (alte Projekte laden, kaputte Einträge fallen weg), Bestellampel, MCP-Werkzeuge.
//   npx tsx tests/checks.ts
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { classify } from '../src/core/packages'
import { emptyConfig, simulateBoard } from '../src/core/circuit/build'
import { bringupChecklist } from '../src/core/bringup/checklist'
import { bandText, checkBand, checkProblem, checksFromBringup, editedCheck, IQ_FACTOR, judge, resultText, runSimChecks, sameBasis, sanitizeChecks, summarize, type SimCheck } from '../src/core/review/expect'
import { loadProject, saveProject } from '../src/core/edit/project'
import { orderCheck } from '../src/core/export/order'
import { Session } from '../src/mcp/session'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 1e-6) => a !== undefined && Math.abs(a - b) <= tol

const board = importKicadPcb(demoKicadPcb(), 'Demo')
const pkgs = new Map(board.footprints.map(f => [f.ref, classify(f)]))
const sim = simulateBoard(board, pkgs, {}, emptyConfig())
const tail = (a: ArrayLike<number>) => { const from = Math.floor(a.length * 0.75); let s = 0; for (let k = from; k < a.length; k++) s += a[k]; return s / (a.length - from) }
const v33 = tail(sim.result.v[sim.built.netNode.get('+3V3')!])
const mk = (p: Partial<SimCheck>): SimCheck => ({ id: 'c' + Math.random().toString(36).slice(2, 6), q: 'V', target: { kind: 'net', net: '+3V3' }, ...p })
const one = (c: SimCheck, b: Board = board, powers?: Record<string, number>) => runSimChecks(b, [c], { pkgs, powers }).results[0]

console.log('Band und Urteil')
ok(near(checkBand(mk({ nom: 3.3, tolPct: 5 })).min, 3.135) && near(checkBand(mk({ nom: 3.3, tolPct: 5 })).max, 3.465), '3,3 V ± 5 % → 3,135 … 3,465 V')
ok(near(checkBand(mk({ nom: 3.3, tolAbs: 0.1 })).min, 3.2) && near(checkBand(mk({ nom: 3.3, tolAbs: 0.1 })).max, 3.4), '3,3 V ± 0,1 V → 3,2 … 3,4 V')
ok(near(checkBand(mk({ nom: 3.3, tolPct: 5, min: 3, max: 3.6 })).min, 3), 'Grenzen gehen dem Sollwert vor')
ok(checkProblem(mk({ nom: 3.3 })) !== '' && checkProblem(mk({ min: 3, max: 2 })) !== '' && checkProblem(mk({ nom: 3.3, tolPct: 5 })) === '', 'ohne Toleranz bzw. mit vertauschten Grenzen unvollständig, sonst vollständig')
ok(checkProblem(mk({ q: 'P', target: { kind: 'net', net: '+3V3' }, max: 1 })) !== '', 'Leistung nur für Bauteile')
{
  const c = mk({ min: 3, max: 3.4 })
  ok(judge(c, 3.4).status === 'ok' && near(judge(c, 3.4).margin, 0), 'genau auf der Grenze besteht (Abstand 0)')
  ok(judge(c, 3.41).status === 'fail' && near(judge(c, 3.41).margin, -0.01), 'knapp darüber fällt, Abstand −0,01 V')
  ok(judge(c, 3.1).status === 'ok' && near(judge(c, 3.1).margin, 0.1), 'Reserve zur nächsten Grenze (0,1 V zur Untergrenze)')
  const o = mk({ max: 1 })
  ok(judge(o, 0.5).status === 'ok' && near(judge(o, 0.5).margin, 0.5) && judge(o, 1.5).status === 'fail', 'nur Obergrenze')
}

console.log('Spannung gegen die Simulation')
{
  const r5 = one(mk({ nom: 3.3, tolPct: 5 }))
  ok(r5.status === 'ok' && near(r5.actual, v33, 1e-9), `+3V3 = ${r5.actual?.toFixed(4)} V entspricht der Simulation und liegt in ± 5 %`)
  ok(near(r5.margin, Math.min(v33 - 3.135, 3.465 - v33), 1e-9), 'Abstand zur Grenze = Reserve zur nächsten Grenze')
  // Lastregelung 5 mΩ (Datenblatt 1117) statt der früher geschätzten 50 mΩ: Der Ausgang liegt nur noch 0,2 mV unter dem Sollwert
  const tight = one(mk({ nom: 3.3, tolAbs: 0.0001 }))
  ok(tight.status === 'fail' && (tight.margin ?? 0) < 0, `± 0,1 mV fällt (Ist ${v33.toFixed(4)} V) mit negativem Abstand`)
  const loose = one(mk({ nom: 3.3, tolAbs: Math.abs(v33 - 3.3) + 1e-4 }))
  ok(loose.status === 'ok', 'knapp größere Toleranz besteht')
  const pct = one(mk({ nom: 3.3, tolPct: 0.001 }))
  ok(pct.status === 'fail', '± 0,001 % fällt')
  ok(/Reserve/.test(resultText(mk({ nom: 3.3, tolPct: 5 }), r5)) && /unter|über/.test(resultText(mk({ nom: 3.3, tolAbs: 0.0001 }), tight)), 'Ergebnistext nennt Reserve bzw. Überschreitung')
  const pin = board.footprints.flatMap(f => f.pads.filter(p => board.nets[p.net] === '+3V3').map(p => ({ ref: f.ref, pad: p.num })))[0]
  const rp = one(mk({ target: { kind: 'pin', ref: pin.ref, pad: pin.pad }, nom: 3.3, tolPct: 5 }))
  ok(rp.status === 'ok' && near(rp.actual, v33, 1e-9), `Pin ${pin.ref}.${pin.pad} am Netz +3V3 zeigt dieselbe Spannung`)
  ok(near(one(mk({ target: { kind: 'net', net: 'GND' }, min: -0.01, max: 0.01 })).actual, 0), 'Masse = 0 V')
}

console.log('Unbekannt mit Grund')
{
  const nan = judge(mk({ nom: 3.3, tolPct: 5 }), NaN), inf = judge(mk({ max: 1 }), Infinity), lim = judge(mk({ max: NaN }), 0.5)
  ok(nan.status === 'unknown' && !!nan.why && inf.status === 'unknown' && lim.status === 'unknown', `keine Zahl gibt kein Urteil: ${nan.why}`)
  const iMax = (max: number) => mk({ q: 'I', target: { kind: 'part', ref: 'R1' }, max })
  ok(!sameBasis(iMax(1e-10), iMax(1e-9)) && sameBasis(iMax(1e-9), iMax(1e-9 * (1 + 1e-12))) && !sameBasis(iMax(1e-12), iMax(0)), 'gleiche Grundlage: 0,1 nA und 1 nA sind verschieden, Rundung nicht')
  const none = one(mk({ target: { kind: 'net', net: 'GIBTS_NICHT' }, min: 0, max: 1 }))
  ok(none.status === 'unknown' && /nicht vor/.test(none.why ?? ''), `unbekanntes Netz: ${none.why}`)
  const noPart = one(mk({ q: 'I', target: { kind: 'part', ref: 'X99' }, min: 0, max: 1 }))
  ok(noPart.status === 'unknown' && /gibt es nicht/.test(noPart.why ?? ''), `unbekanntes Bauteil: ${noPart.why}`)
  const incomplete = one(mk({ nom: 3.3 }))
  ok(incomplete.status === 'unknown' && /Toleranz|Grenzen/.test(incomplete.why ?? ''), 'unvollständige Prüfung: unbekannt mit Hinweis')
  ok(summarize([none, noPart, one(mk({ nom: 3.3, tolPct: 5 }))]).unknown === 2, 'Zusammenfassung zählt unbekannt getrennt')
}

console.log('Strom und Leistung')
{
  const withElem = sim.built.parts.filter(p => p.elems.length > 0 && p.ref)
  const res = withElem.filter(p => /^R\d/.test(p.ref)).sort((a, b) => Math.abs(tail(sim.result.i[b.elems[0]])) - Math.abs(tail(sim.result.i[a.elems[0]])))[0]
  const amps = Math.abs(tail(sim.result.i[res.elems[0]]))
  const ri = one(mk({ q: 'I', target: { kind: 'part', ref: res.ref }, nom: amps, tolPct: 1 }))
  ok(ri.status === 'ok' && near(ri.actual, amps, 1e-12), `Strom durch ${res.ref} = ${amps.toExponential(3)} A aus der Simulation`)
  ok(one(mk({ q: 'I', target: { kind: 'part', ref: res.ref }, max: amps * 0.5 })).status === 'fail', 'Obergrenze unter dem Ist fällt')
  const u2p = sim.power['U2']
  const rp = one(mk({ q: 'P', target: { kind: 'part', ref: 'U2' }, min: u2p * 0.9, max: u2p * 1.1 }))
  ok(rp.status === 'ok' && near(rp.actual, u2p, 1e-12) && /Simulation/.test(rp.how ?? ''), `Leistung U2 = ${u2p.toFixed(3)} W aus der Simulation`)
  const noModel = board.footprints.find(f => f.ref && !sim.built.parts.find(p => p.ref === f.ref)?.elems.length && f.pads.length >= 2)
  if (noModel) {
    const miss = one(mk({ q: 'P', target: { kind: 'part', ref: noModel.ref }, max: 1 }))
    ok(miss.status === 'unknown', `${noModel.ref} ohne Modell und ohne Strom-&-Wärme-Wert: unbekannt (${miss.why})`)
    const fb = one(mk({ q: 'P', target: { kind: 'part', ref: noModel.ref }, max: 1 }), board, { [noModel.ref]: 0.25 })
    ok(fb.status === 'ok' && near(fb.actual, 0.25) && /Strom & Wärme/.test(fb.how ?? ''), `${noModel.ref}: Leistung aus Strom & Wärme (0,25 W)`)
  } else ok(true, '(alle Bauteile haben ein Modell – Rückfall auf Strom & Wärme nicht prüfbar)')
  const pinMulti = board.footprints.find(f => f.pads.filter(p => p.type !== 'np_thru').length > 2 && sim.built.parts.find(p => p.ref === f.ref)?.elems.length)!
  const rm = one(mk({ q: 'I', target: { kind: 'pin', ref: pinMulti.ref, pad: pinMulti.pads.find(p => p.num)!.num }, max: 1 }))
  ok(rm.status === 'unknown' && /zwei Anschlüssen/.test(rm.why ?? ''), `Strom an einem Pin von ${pinMulti.ref} (mehr als zwei Anschlüsse): unbekannt mit Grund`)
  const fuse = board.footprints.find(f => f.pads.filter(p => p.type !== 'np_thru').length === 2 && /^R/.test(f.ref))!
  const drop = one(mk({ target: { kind: 'part', ref: fuse.ref }, min: 0, max: 100 }))
  ok(drop.status !== 'fail' && (drop.status === 'unknown' || (drop.actual ?? -1) >= 0), `Spannungsabfall an ${fuse.ref}: ${drop.status === 'ok' ? drop.actual?.toFixed(3) + ' V' : drop.why}`)
}

console.log('Vorschläge aus der Inbetriebnahme-Checkliste')
{
  const cl = bringupChecklist(board)
  const prop = checksFromBringup(cl)
  ok(prop.length >= 2, `${prop.length} Prüfungen vorgeschlagen (${prop.map(p => p.target.kind === 'net' ? p.target.net : '').join(', ')})`)
  const volt = cl.sections.flatMap(s => s.steps).filter(s => s.id.startsWith('volt:') && s.expect?.min !== undefined)
  ok(volt.every(s => prop.some(p => p.from === s.id && near(p.min, s.expect!.min!) && near(p.max, s.expect!.max!))), 'jede Sollspannung mit Toleranzband kommt mit denselben Grenzen')
  ok(prop.every(p => !!p.source && /Inbetriebnahme/.test(p.source) && checkProblem(p) === ''), 'Herkunft genannt, Prüfung vollständig')
  const est = cl.sections.flatMap(s => s.steps).find(s => s.id.startsWith('volt:') && s.expect?.estimated)
  if (est) ok(!!prop.find(p => p.from === est.id)?.estimated, 'als geschätzt gekennzeichneter Sollwert bleibt geschätzt')
  ok(checksFromBringup(cl, prop).length === 0, 'nochmaliges Übernehmen legt nichts doppelt an')
  ok(prop.every(p => p.id.length > 3) && new Set(prop.map(p => p.id)).size === prop.length, 'Kennungen eindeutig')
  const own = [mk({ nom: 3.3, tolPct: 2, id: 'eigen' })]
  ok(!checksFromBringup(cl, own).some(p => p.target.kind === 'net' && p.target.net === '+3V3'), 'eine vorhandene Prüfung desselben Netzes wird nicht überschrieben')
}

console.log('Ruhestrom aus der Checkliste und Bearbeiten (Herkunft bleibt nur bei gleicher Basis)')
{
  const cl = bringupChecklist(board)
  const iq = cl.sections.flatMap(s => s.steps).find(s => s.id.startsWith('iq:') && s.expect?.nom !== undefined && s.expect.nom > 0)
  const prop = checksFromBringup(cl)
  const ic = prop.find(p => p.from === iq?.id)
  ok(!!iq && !!ic && ic.q === 'I' && ic.target.kind === 'net' && ic.target.net === iq.id.slice(3) && near(ic.max, iq.expect!.nom! * IQ_FACTOR, 1e-12) && ic.min === undefined && ic.nom === undefined, `erwarteter Ruhestrom (${iq?.expect?.text}) wird Obergrenze ${IQ_FACTOR} × Sollwert = ${ic?.max} A`)
  ok(!!ic && ic.estimated === true && /geschätzt/.test(ic.source ?? '') && /Richtwert/.test(ic.source ?? '') && /Inbetriebnahme/.test(ic.source ?? '') && checkProblem(ic) === '', 'Ruhestrom-Prüfung ist als geschätzt gekennzeichnet, nennt Richtwert und Herkunft, ist vollständig')
  ok(checksFromBringup(cl, prop).length === 0, 'Ruhestrom wird beim nochmaligen Übernehmen nicht doppelt angelegt')
  const mine = [mk({ id: 'meins', q: 'I', target: { kind: 'net', net: ic!.target.kind === 'net' ? ic!.target.net : '' }, max: 1 })]
  ok(!checksFromBringup(cl, mine).some(p => p.q === 'I'), 'vorhandene Strom-Prüfung am selben Netz bleibt unangetastet')
  const steps = cl.sections.flatMap(s => s.steps)
  ok(!prop.some(p => p.from?.startsWith('psu:') || p.from?.startsWith('short:') || p.from?.startsWith('heat:')) && steps.some(s => s.id.startsWith('psu:')), 'Labornetzteil, Widerstände und Temperaturen (keine belegte Toleranz bzw. keine Größe) werden nicht übernommen')
  const hasI = prop.filter(p => p.q === 'I').length
  ok(prop.length === prop.filter(p => p.q === 'V').length + hasI && prop.every(p => p.estimated === true || p.q === 'V'), 'nur Spannung mit Band und Ruhestrom kommen als Vorschlag')

  // Bearbeiten: from/estimated nur bei gleicher Größe, gleichem Ziel und gleichem Band
  const v = prop.find(p => p.q === 'V')!
  const base: SimCheck = { ...v, estimated: true, from: 'volt:X', source: 'Inbetriebnahme, Schritt „volt:X": Netzname' }
  const same = editedCheck(base, { id: base.id, q: 'V', target: base.target, min: base.min, max: base.max, source: base.source, name: 'neuer Name' })
  ok(same.from === 'volt:X' && same.estimated === true && same.source === base.source && same.name === 'neuer Name', 'nur Name geändert: Herkunft und „geschätzt" bleiben')
  const viaTol = editedCheck(base, { id: base.id, q: 'V', target: base.target, nom: (base.min! + base.max!) / 2, tolAbs: (base.max! - base.min!) / 2, source: base.source })
  ok(viaTol.from === 'volt:X' && viaTol.estimated === true, 'gleiches Band, anders eingegeben (Sollwert ± Toleranz statt Grenzen): bleibt')
  const band = editedCheck(base, { id: base.id, q: 'V', target: base.target, min: base.min! - 0.5, max: base.max, source: base.source })
  ok(band.from === undefined && band.estimated === undefined && band.source === undefined, 'Band geändert: from und geschätzt entfallen, der Quelltext der Checkliste ebenso')
  const tgt = editedCheck(base, { id: base.id, q: 'V', target: { kind: 'net', net: 'ANDERES' }, min: base.min, max: base.max, source: base.source })
  ok(tgt.from === undefined && tgt.estimated === undefined && tgt.source === undefined, 'Ziel geändert: Herkunft entfällt')
  const qty = editedCheck(base, { id: base.id, q: 'I', target: base.target, min: base.min, max: base.max })
  ok(qty.from === undefined && qty.estimated === undefined, 'Größe geändert: Herkunft entfällt')
  const own = editedCheck(base, { id: base.id, q: 'V', target: base.target, min: base.min! + 0.1, max: base.max, source: 'Datenblatt S. 5' })
  ok(own.from === undefined && own.estimated === undefined && own.source === 'Datenblatt S. 5', 'selbst geschriebene Quelle bleibt, auch wenn das Band ändert')
  const fresh = editedCheck(mk({ id: 'z', nom: 3.3, tolPct: 5 }), mk({ id: 'z', nom: 3.3, tolPct: 5, estimated: true, from: 'x' }))
  ok(fresh.from === undefined && fresh.estimated === undefined, 'eine Prüfung ohne Herkunft bekommt beim Bearbeiten keine')
  ok(editedCheck(undefined, mk({ id: 'n', nom: 3.3, tolPct: 5, estimated: true, from: 'volt:Y' })).from === undefined, 'neue Prüfung trägt keine Herkunft ein')
}

console.log('Projekt speichern und laden')
{
  const checks: SimCheck[] = [mk({ id: 'a1', nom: 3.3, tolPct: 5, source: 'Datenblatt' }), mk({ id: 'a2', q: 'P', target: { kind: 'part', ref: 'U2' }, max: 0.5 })]
  const b2: Board = { ...board, checks }
  const back = loadProject(saveProject(b2))
  ok(JSON.stringify(back.checks) === JSON.stringify(checks), 'Prüfungen überstehen Speichern und Laden unverändert')
  const plain = loadProject(saveProject(board))
  ok(plain.checks === undefined && plain.waivers === undefined, 'altes Projekt ohne Prüfungen und Freigaben lädt, Felder fehlen')
  const doc = JSON.parse(saveProject(b2)); doc.board.checks = [{ id: 'x', q: 'Z', target: { kind: 'net', net: 'A' } }, { q: 'V', target: { kind: 'net', net: '+5V' }, min: 4, max: 'x', bogus: 1 }, 7, null]
  doc.board.waivers = [{ area: 'nirgends', kind: 'k', reason: 'r' }, { area: 'drc', kind: 'k', reason: '' }, 'x']
  const bad = loadProject(JSON.stringify(doc))
  ok(bad.checks?.length === 1 && bad.checks[0].q === 'V' && bad.checks[0].min === 4 && bad.checks[0].max === undefined && !!bad.checks[0].id && !('bogus' in bad.checks[0]), 'kaputte Einträge fallen weg, brauchbare werden bereinigt und bekommen eine Kennung')
  ok(bad.waivers === undefined, 'ungültige Freigaben fallen weg')
  ok(sanitizeChecks('nichts') === undefined && sanitizeChecks([]) === undefined, 'kein Array → keine Prüfungen')
  ok(bandText(checks[0]).includes('±') && bandText(checks[1]).includes('höchstens'), 'Soll als Text')
}

console.log('Bestellampel')
{
  const good = mk({ id: 'g', nom: 3.3, tolPct: 5 }), bad = mk({ id: 'b', nom: 3.3, tolAbs: 0.0001, name: 'Strenge Prüfung' })
  const base = orderCheck(board)
  const run = runSimChecks(board, [good, bad], { pkgs })
  const o = orderCheck({ ...board, checks: [good, bad] }, undefined, 5, { checks: { list: [good, bad], results: run.results } })
  const it = o.items.find(i => i.id === 'sim-check')
  ok(!!it && it.level === 'warn' && /Strenge Prüfung/.test(it.title), `nicht erfüllte Prüfung erscheint als Warnung („${it?.title}")`)
  ok(o.items.filter(i => i.id === 'sim-check').length === 1, 'erfüllte Prüfung erscheint nicht')
  ok(o.items.every(i => i.id !== 'sim-check' || i.level !== 'stop') && o.level === base.level || o.level === 'warn', 'keine Sperre durch die Prüfung')
  const old = orderCheck({ ...board, checks: [good, bad] }, undefined, 5, { checks: { list: [good, bad], results: run.results, stale: true } })
  ok(!old.items.some(i => i.id === 'sim-check') && old.items.some(i => /veraltet/.test(i.title) && i.level === 'info'), 'veraltetes Ergebnis: nur Hinweis „veraltet" statt Warnung')
}

console.log('MCP-Werkzeuge')
{
  const s = new Session(); s.board = board
  const set = s.setCheck({ quantity: 'voltage', net: '+3V3', nominal: 3.3, tolerance_percent: 5, source: 'Netzname' })
  ok(set.check?.status === 'ok' && set.check.expected.includes('±'), 'set_check legt an und liefert das Ergebnis')
  const list = s.listChecks()
  ok(list.checks.length === 1 && list.ok === 1 && list.failed === 0, 'list_checks zeigt die Prüfung mit Ergebnis')
  s.setCheck({ id: set.saved, tolerance_abs: 0.0001, nominal: 3.3 })
  ok(s.listChecks().failed === 1, 'set_check ändert die Toleranz – Prüfung fällt jetzt')
  const rc = s.runChecks({}) as { verdict: string; checks?: { failed: number } }
  ok(rc.checks?.failed === 1 && rc.verdict !== 'nicht bestellfertig' || rc.verdict === 'nicht bestellfertig', 'run_checks nennt die fehlgeschlagene Prüfung')
  let err = ''; try { s.setCheck({ quantity: 'voltage', net: '+3V3' }) } catch (e) { err = (e as Error).message }
  ok(/unvollständig/.test(err), 'ohne Sollwert/Grenzen verweigert')
  s.setCheck({ id: set.saved, remove: true })
  ok(!s.board!.checks && s.listChecks().checks.length === 0, 'löschen entfernt die Prüfung (Feld fällt weg)')
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
