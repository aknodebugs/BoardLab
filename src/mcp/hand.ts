// Handwerkzeuge: eine Platine, die der Baukasten nicht kann, in wenigen Aufrufen bauen – Schaltplan, Anordnung, Umriss,
// Löcher, Netzregeln und Neuverlegen, jeweils vieles auf einmal. Jeder Aufruf gilt ganz oder gar nicht: Bei einem Fehler
// bleibt das Projekt, wie es war, und die Meldung nennt alle Fehler auf einmal samt Abhilfe. dry_run rechnet nur vor.
import { netIndex } from '../core/review/voltages'
import { few } from './fit'
import type { Session } from './session'
import { isBanned, type Board, type Vec2 } from '../core/model'
import { pointInPoly } from '../core/geom'
import { wild } from '../core/wildcard'
import type { SymPin } from '../core/library/kicadLib'
import { buildNetlist, isPowerDef, unitName } from '../core/schematic/schematic'
import { addPlanes } from '../core/edit/layers'
import { addPour, newPour, removeItems } from '../core/edit/edit'
import { refillZones } from '../core/edit/pour'
import { arrangeRefs } from '../core/edit/labels'
import { relabel } from '../core/design/finish'
import { layoutQuality } from '../core/quality/quality'
import { reroute } from '../core/edit/route/reroute'
import { applyOutline, circleShape, curvesOf, cutShapes, frameShapes, polyShapes, rectPoints, type CutSpec, type OutlinePoint } from '../core/edit/outlineShapes'
import { addMountingHole, SCREWS, type ScrewSize } from '../core/edit/mountingHoles'
import { checkLayout, segSeg } from '../core/edit/copper'
import { netCurrents } from '../core/current/ampacity'
import { ipc2221Width } from '../core/checks'
import { isGround } from '../core/netNames'
import { netRules, rulesOf, type NetClass } from '../core/rules'
import { RAIL_THIN, routeMetrics } from '../core/quality/routeMetrics'
import { direct, netInfo } from '../core/quality/common'
import { FAR } from '../core/edit/route/mend'
import { groundPlanes, lockedText } from '../core/edit/route/planes'
import { feedsToRaise, setDiffPairTool, setNetCurrentTool } from './calc'
import { similar } from './libSearch'
import { besideBoard, courtBox } from './handGeo'
import { detach, detachForeign, parked, placementProblems, placeParts, type PlaceItem } from './handPlace'

const r1 = (v: number) => Math.round(v * 10) / 10, r2 = (v: number) => Math.round(v * 100) / 100, de = (v: number) => String(r2(v)).replace('.', ',')
const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
const same = (a: string, b: string) => a.replace(/^\//, '').toUpperCase() === b.replace(/^\//, '').toUpperCase()

/** Aufruf ganz oder gar nicht: bei Fehler oder dry_run steht danach wieder der alte Stand; Zwischenstände gehen nicht an Zuschauer. */
export function whole<T extends object>(s: Session, dry: boolean | undefined, run: () => T): T & { dry_run?: true } {
  const before = s.need(), watch = s.onBoard
  s.onBoard = undefined
  let after: Board = before
  try { const out = run(); if (dry) return { dry_run: true, ...out }; after = s.need(); return out } finally { s.board = before; s.onBoard = watch; s.board = after }
}

const RANGE_MAX = 500
/** "R1-R4" → R1 … R4; "R1, R2" → beide. Auch langer Strich, "..", "bis" und Leerzeichen. known: So heißt schon ein Teil („X1-2" aus einer fremden Datei) */
export function expandRefs(list: string[], known: (ref: string) => boolean = () => false): string[] {
  return list.flatMap(x => known(x.trim()) ? [x.trim()] : x.replace(/(\d)\s*(?:[-‐‑–—−]|\.{2,3}|…|\sbis\s)\s*(?=(?:[A-Za-z_]+)?\d)/g, '$1-').split(/[,;\s]+/)).filter(Boolean).flatMap(x => {
    const m = known(x) ? null : /^([A-Za-z_]+)(\d+)-(?:([A-Za-z_]+))?(\d+)$/.exec(x)
    if (!m) return [x]
    if (m[3] && m[3] !== m[1]) throw new Error(`Bereich „${x}": Anfang und Ende gehören zu verschiedenen Arten. Zum Beispiel "${m[1]}${m[2]}-${m[1]}${m[4]}" schreiben oder die Teile einzeln nennen.`)
    const a = Math.min(+m[2], +m[4]), n = Math.abs(+m[4] - +m[2]) + 1
    if (n > RANGE_MAX) throw new Error(`Bereich „${x}" umfasst ${n} Teile, möglich sind höchstens ${RANGE_MAX}.`)
    return Array.from({ length: n }, (_, i) => m[1] + (a + i))
  })
}

// ---------- Kurzformen ----------
const METRIC: Record<string, string> = { '0201': '0603', '0402': '1005', '0603': '1608', '0805': '2012', '1206': '3216', '1210': '3225', '1812': '4532', '2010': '5025', '2512': '6332' }
/** Bibliothek und Namensanfang der üblichen Bauformen je Art */
const CHIP: Record<string, [string, string]> = { R: ['Resistor_SMD', 'R'], C: ['Capacitor_SMD', 'C'], L: ['Inductor_SMD', 'L'], LED: ['LED_SMD', 'LED'], D: ['Diode_SMD', 'D'], F: ['Fuse', 'Fuse'] }
const SHORT = new Set(['R', 'C', 'L', 'LED', 'D'])
/** "0603" am Widerstand → volle Kennung */
export function fullFootprint(fp: string, symbol: string): string {
  const metric = METRIC[fp.trim()]; if (!metric) return fp.trim()
  const n = symbol.split(':')[1] ?? symbol, kind = /^LED/.test(n) ? 'LED' : /^C(_|$)/.test(n) ? 'C' : /^R(_|$)/.test(n) ? 'R' : /^L(_|$)/.test(n) ? 'L' : /^D(_|$)/.test(n) ? 'D' : /fuse/i.test(n) ? 'F' : ''
  return kind ? `${CHIP[kind].join(':')}_${fp.trim()}_${metric}Metric` : fp.trim()
}
const plain = (n: string) => n.replace(/~\{([^}]*)\}/g, '$1').replace(/^~/, '').trim().toUpperCase()
/** Pins zu einer Angabe: Nummer oder Name; ein Name kann an mehreren Pins stehen (GND) – dann gelten alle */
export function findPins(pins: SymPin[], key: string, byName: boolean): { nums: string[]; why?: string } {
  const num = pins.filter(p => p.num === key), name = pins.filter(p => plain(p.name) === plain(key)), part = pins.filter(p => plain(p.name).split(/[/|]/).map(x => x.trim()).includes(plain(key)))
  const partNames = [...new Set(part.map(p => p.name))]
  const uniq = (l: SymPin[]) => [...new Set(l.map(p => p.num))]
  // gleicher Name in verschiedenen Teilen (beide „+" eines Doppel-OPV) sind verschiedene Signale
  if (!num.length && new Set(name.map(p => p.unit).filter(Boolean)).size > 1) return { nums: [], why: `„${key}" gibt es in mehreren Teilen des Bauteils: ${name.map(p => `Pin ${p.num} (Teil ${unitName(p.unit)})`).join(', ')} – Nummer angeben` }
  for (const l of byName ? [name, num] : [num, name]) if (l.length) return { nums: uniq(l) }
  if (partNames.length === 1) return { nums: uniq(part) }
  if (partNames.length > 1) return { nums: [], why: `„${key}" steht an mehreren Pins: ${part.map(p => `${p.num}=${p.name}`).join(', ')} – Nummer angeben` }
  const k = plain(key), like = pins.filter(p => k.length > 1 && (plain(p.name).includes(k) || (plain(p.name).length > 1 && k.includes(plain(p.name)))))
  return { nums: [], why: `keinen Pin „${key}". ${like.length ? `Ähnlich: ${few(like.map(p => `${p.num}=${p.name}`), 6)}` : `Pins: ${few(pins.map(p => p.num + (p.name && p.name !== '~' ? '=' + p.name : '')), 60)}`}` }
}

export interface PartArg { refs: string[]; symbol?: string; value?: string; footprint?: string; lcsc?: string; mpn?: string; dnp?: boolean; new_ref?: string }
export interface SchematicArgs { parts?: PartArg[]; nets?: Record<string, string[]>; nc?: string[]; disconnect?: string[]; remove?: string[]; to_board?: boolean; dry_run?: boolean }

export function schematicApply(s: Session, a: SchematicArgs) {
  return whole(s, a.dry_run, () => {
    const joined = () => buildNetlist(s.sch()).issues.filter(i => /sind miteinander verbunden/.test(i.text)).map(i => i.text), wasJoined = joined()
    const errors: string[] = [], bad = new Set<string>(), added: string[] = [], changed: string[] = [], notes: string[] = []
    const tryIt = (f: () => void, refs: string[] = [], at = '') => { try { f() } catch (e) { errors.push(at + (e as Error).message); refs.forEach(r => bad.add(r)) } }
    const inSch = (r: string) => s.sch().symbols.filter(y => y.ref === r && !isPowerDef(s.sch().defs[y.def]))
    const hint = (query: string, kind: 'symbol' | 'footprint') => { try { const i = s.index(), h = (kind === 'symbol' ? similar(i.sym, query.replace(/^[^:]*:/, ''), 3) : similar(i.fp, query.replace(/^[^:]*:/, '').replace(/_/g, ' '), 3)).map(x => `${x.lib}:${x.name}`); return h.length ? ` Ähnlich: ${h.join(', ')}.` : '' } catch { return '' } }

    // 1. entfernen und lösen
    const has = (r: string) => inSch(r).length > 0 || s.need().footprints.some(f => f.ref === r), refsOf = (l: string[], at: string) => { try { return expandRefs(l, has) } catch (e) { errors.push(at + (e as Error).message); return undefined } }
    const gone = refsOf(a.remove ?? [], 'remove: ') ?? []
    for (const r of gone) tryIt(() => {
      const f = s.need().footprints.find(x => x.ref === r)
      if (!inSch(r).length && !f) throw new Error(`${r} gibt es weder im Schaltplan noch auf der Platine.`)
      if (f?.locked) throw new Error(`${r} ist festgesetzt. Erst mit place_parts [{refs: ["${r}"], lock: false}] lösen.`)
      if (inSch(r).length) s.schematicRemovePart({ ref: r })
      if (f) { const b = detach(s.need(), new Set([r])).board; s.board = removeItems(b, b.footprints.flatMap((x, i) => x.ref === r ? [{ k: 'fp' as const, i }] : [])) }
    }, [r], 'remove: ')
    const pinsOf = (spec: string, where: string): string[] => {
      const m = /^([^.:]+)([.:])(.+)$/.exec(spec.trim())
      if (!m) { errors.push(`${where}: „${spec}" nicht verstanden. Form "U1.3" (Nummer) oder "U1:SDA" (Name).`); return [] }
      if (bad.has(m[1])) return []
      const y = inSch(m[1])[0]
      if (!y) { bad.add(m[1]); errors.push(`${where}: Bauteil ${m[1]} gibt es nicht. In parts mit symbol anlegen${refsAll().length ? `; vorhanden: ${few(refsAll(), 60)}` : ''}.`); return [] }
      const hit = findPins(s.sch().defs[y.def].pins, m[3].trim(), m[2] === ':')
      if (hit.why) { errors.push(`${where}: ${m[1]} hat ${hit.why.startsWith('„') ? 'einen mehrdeutigen Pin: ' : ''}${hit.why}.`); return [] }
      const types = s.sch().defs[y.def].pins.filter(p => hit.nums.includes(p.num))
      if (hit.nums.length > 1 && !types.some(p => /^power/.test(p.type)) && !isGround(m[3].trim())) notes.push(`${spec.trim()} steht an ${hit.nums.length} Pins, alle verbunden: ${hit.nums.join(', ')}.`)
      return hit.nums.map(n => `${m[1]}.${n}`)
    }
    const refsAll = () => [...new Set(s.sch().symbols.filter(y => !isPowerDef(s.sch().defs[y.def])).map(y => y.ref))].sort(natural)
    const cut = (a.disconnect ?? []).flatMap(p => pinsOf(p, 'disconnect'))
    if (cut.length) tryIt(() => s.schematicDisconnect({ pins: cut }), [], 'disconnect: ')

    // 2. Bauteile anlegen oder ändern
    for (const [k, p] of (a.parts ?? []).entries()) {
      const refs = refsOf(p.refs, `parts[${k}]: `); if (!refs) continue
      const at = `parts[${k}] (${refs.join(', ')}): `
      if (!refs.length) { errors.push(`parts[${k}]: refs fehlt, z. B. ["R1"] oder ["R1-R4"].`); continue }
      const symbol = p.symbol && (SHORT.has(p.symbol) ? 'Device:' + p.symbol : p.symbol), fresh = refs.filter(r => !inSch(r).length), here = refs.filter(r => !fresh.includes(r))
      // „-" oder „R1–C4" als Name stünde später so in der Stückliste
      const odd = fresh.filter(r => !/^[A-Za-zÄÖÜäöü_][\wÄÖÜäöü+]*$/.test(r))
      if (odd.length) { errors.push(`${at}${odd.map(r => `„${r}"`).join(', ')} geht nicht als Bezeichner. Buchstaben und Zahl wie R1, Bereiche als "R1-R4".`); fresh.forEach(r => bad.add(r)); continue }
      if (fresh.length && !symbol) { errors.push(`${at}${fresh.join(', ')} gibt es noch nicht – zum Anlegen symbol angeben, z. B. "Device:R".`); fresh.forEach(r => bad.add(r)); continue }
      const other = symbol ? here.filter(r => inSch(r)[0].def !== symbol) : []
      if (other.length) { errors.push(`${at}${other.join(', ')} ist schon vergeben (${inSch(other[0])[0].def}). Anderen Bezeichner nehmen oder das alte Teil über remove entfernen.`); continue }
      const fp = p.footprint && fullFootprint(p.footprint, symbol ?? inSch(here[0])[0].def)
      if (fresh.length) {
        try { s.loadSymbol(symbol!) } catch { errors.push(`${at}Symbol ${symbol} gibt es in der Bibliothek nicht.${hint(symbol!, 'symbol')} Sonst search_library.`); fresh.forEach(r => bad.add(r)); continue }
        if (fp && !s.loadFootprint(fp)) { errors.push(`${at}Footprint ${fp} gibt es in der Bibliothek nicht.${hint(fp, 'footprint')} Sonst search_library mit kind "footprint".`); continue }
        for (const ref of fresh) tryIt(() => { const r = s.schematicAddPart({ symbol: symbol!, ref, value: p.value, footprint: fp }) as { warning?: string }; if (r.warning) notes.push(r.warning); added.push(ref) }, [ref], at)
      }
      const old = here.length && (p.value !== undefined || fp !== undefined)
      if (old || p.lcsc !== undefined || p.mpn !== undefined || p.dnp !== undefined) tryIt(() => {
        const list = refs.filter(r => !bad.has(r)), extra = { ...(p.lcsc !== undefined ? { lcsc: p.lcsc } : {}), ...(p.mpn !== undefined ? { mpn: p.mpn } : {}), ...(p.dnp !== undefined ? { dnp: p.dnp } : {}) }
        if (list.length && Object.keys(extra).length) s.setPartFields({ refs: list, ...extra })
        if (old) s.setPartFields({ refs: here, ...(p.value !== undefined ? { value: p.value } : {}), ...(fp !== undefined ? { footprint: fp } : {}) })
        changed.push(...here)
      }, [], at)
      if (p.new_ref) { if (refs.length > 1) errors.push(`${at}new_ref geht nur für ein einzelnes Bauteil.`); else tryIt(() => { s.schematicSetPart({ ref: refs[0], new_ref: p.new_ref }); changed.push(p.new_ref!) }, [], at) }
    }

    // 3. Netze: erst alle Pins auflösen, damit ein Pin in zwei Netzen auffällt
    const by = new Map<string, string>(), plan: { net: string; pins: string[] }[] = []
    for (const [raw, list] of Object.entries(a.nets ?? {})) {
      const net = raw.trim(); if (!net) { errors.push('nets: Ein Netz hat keinen Namen.'); continue }
      const pins = [...new Set(list.flatMap(p => pinsOf(p, `nets "${net}"`)))]
      for (const p of pins) { const was = by.get(p); if (was && !same(was, net)) errors.push(`${p} steht in zwei Netzen: ${was} und ${net}. Einen Eintrag streichen – oder denselben Namen nehmen, wenn beide verbunden sein sollen.`); by.set(p, net) }
      if (pins.length) plan.push({ net, pins })
    }
    for (const n of plan) tryIt(() => s.schematicConnect(n), [], `nets "${n.net}": `)

    // 4. bewusst offen; "U1.*" = alle übrigen
    const open = () => { const nl = buildNetlist(s.sch()), m = new Map<string, { num: string; name: string }[]>(); for (const n of nl.nets) { const p = n.pins[0]; if (n.pins.length > 1 || n.named || p.type === 'no_connect' || s.sch().nc.some(q => Math.abs(q.x - p.at.x) < 0.02 && Math.abs(q.y - p.at.y) < 0.02)) continue; m.set(p.ref, [...(m.get(p.ref) ?? []), { num: p.num, name: p.name === '~' ? '' : p.name }]) } return { nl, m } }
    const freed: Record<string, string> = {}
    const nc = (a.nc ?? []).flatMap(p => { const all = /^([^.:]+)[.:]\*$/.exec(p.trim()); if (!all) return pinsOf(p, 'nc'); const l = open().m.get(all[1]) ?? []; if (l.length) freed[all[1]] = l.map(q => q.num + (q.name ? '=' + q.name : '')).join(', '); return l.map(q => `${all[1]}.${q.num}`) })
    for (const p of nc) if (by.has(p)) errors.push(`nc: ${p} hängt an ${by.get(p)} und kann nicht zugleich offen sein.`)
    if (nc.length) tryIt(() => s.schematicMarkUnconnected({ pins: nc }), [], 'nc: ')

    // Gegenprobe: Kein Netz darf durch die Zeichnung mit einem anderen verbunden sein
    if (!errors.length) for (const t of joined()) if (!wasJoined.includes(t)) errors.push(`${t}. Trennen: einen der Anschlüsse in disconnect nennen – oder denselben Netznamen verwenden, wenn das gewollt ist.`)

    if (errors.length) throw new Error(`Nichts geändert – ${errors.length === 1 ? 'ein Fehler' : errors.length + ' Fehler'}:\n${errors.slice(0, 40).map(e => '- ' + e).join('\n')}${errors.length > 40 ? `\n… und ${errors.length - 40} weitere` : ''}`)

    // 5. auf die Platine
    let board: Record<string, unknown> | undefined
    if (a.to_board !== false && buildNetlist(s.sch()).parts.length) {
      const was = s.need(), padNet = (b: Board) => new Map(b.footprints.flatMap(f => f.pads.map((p, i) => [`${f.ref}|${i}`, b.nets[p.net] ?? ''] as const))), old = padNet(was)
      const r = s.syncToBoard(), now = padNet(s.need()), moved = [...now].filter(([k, n]) => old.has(k) && old.get(k) !== n).map(([k]) => k), at = new Set(moved)
      if (moved.length) {
        const cut = detachForeign(s.need(), s.need().footprints.flatMap(f => f.pads.filter((_, i) => at.has(`${f.ref}|${i}`)))), print = relabel(was, cut.board, new Set(moved.map(k => k.split('|')[0])))
        if (cut.nets.length || print.changed.length) s.commit(print.board)
        if (cut.nets.length) notes.push(`Alte Bahnen an umgehängten Pins entfernt (${cut.nets.map(n => s.need().nets[n]).join(', ')}), sonst schlössen sie beide Netze kurz. Mit route_all neu verlegen.`)
        if (print.changed.length) notes.push(`Aufdruck angepasst: ${print.changed.join('; ')}.`)
        if (print.missing.length) notes.push(`Aufdruck fehlt noch: ${print.missing.join('; ')}.`)
      }
      board = { placed: r.placed.length, ...(r.missing_footprint.length ? { missing_footprint: r.missing_footprint.map(m => m.ref) } : {}), ...(r.pins_without_pad.length ? { pins_without_pad: r.pins_without_pad.slice(0, 30), ...(r.pins_without_pad.length > 30 ? { shortened: [{ field: 'pins_without_pad', total: r.pins_without_pad.length, returned: 30, next: 'zuerst diese beheben, dann sync_to_board' }] } : {}) } : {}), ...(r.different_footprint_on_board.length ? { different_footprint_on_board: r.different_footprint_on_board } : {}) }
    }
    const { nl, m } = open(), errs = nl.issues.filter(i => i.level === 'error').map(i => i.text), single = nl.nets.filter(n => n.named && n.pins.length === 1).map(n => `${n.name} (nur ${n.pins[0].ref}.${n.pins[0].num})`)
    const warn = nl.issues.filter(i => i.level === 'warn' && !/ist nicht angeschlossen|hat nur einen Anschluss/.test(i.text)).map(i => i.text)
    return {
      ...(added.length ? { added: added.length } : {}), ...(changed.length ? { changed: [...new Set(changed)] } : {}), ...(gone.length ? { removed: gone } : {}), parts: nl.parts.length, nets: nl.nets.filter(n => n.pins.length > 1).length,
      open_pins: Object.fromEntries([...m].sort((x, y) => natural(x[0], y[0])).map(([r, p]) => [r, p.map(q => q.num + (q.name ? '=' + q.name : '')).join(', ')])),
      ...(Object.keys(freed).length ? { left_open: freed } : {}), ...(single.length ? { nets_with_one_pin: single } : {}), ...(errs.length ? { errors: errs } : {}), ...(warn.length ? { warnings: warn.slice(0, 20), ...(warn.length > 20 ? { shortened: [{ field: 'warnings', total: warn.length, returned: 20, next: 'run_checks nach dem Beheben' }] } : {}) } : {}), ...(notes.length ? { notes: [...new Set(notes)] } : {}), ...(board ? { board } : {}),
      next: errs.length ? 'Fehler (errors) beheben, dann weiter.' : m.size ? 'open_pins anschließen oder über nc freigeben ("U1.*" = alle übrigen von U1), danach set_net_rules und place_parts.' : 'Alle Pins sind belegt oder freigegeben. Weiter mit set_net_rules (Ströme, Paare), dann place_parts oder auto_place.'
    }
  })
}

// ---------- Anordnung ----------
export interface PlaceArgs { items: PlaceItem[]; keep_tracks?: boolean; dry_run?: boolean }
export function placePartsTool(s: Session, a: PlaceArgs) {
  return whole(s, a.dry_run, () => {
    const items = a.items.map(i => ({ ...i, refs: expandRefs(i.refs, r => s.need().footprints.some(f => f.ref === r)) })), want = new Set(items.flatMap(i => i.refs)), has = (r: string) => s.need().footprints.some(f => f.ref === r)
    // noch nicht übernommene Bauteile gleich mitnehmen
    if ([...want].some(r => !has(r) && s.sch().symbols.some(y => y.ref === r))) s.syncToBoard()
    const pinOf = (spec: string) => {
      if (has(spec.trim())) return { ref: spec.trim(), pads: null }
      const m = /^([^.:]+)([.:])(.+)$/.exec(spec.trim())
      if (!m || !has(m[1])) throw new Error(`next_to "${spec}": ${m ? m[1] + ' liegt nicht auf der Platine' : 'nicht verstanden – Form "U1.3", "U1:SDA" oder "U1"'}.`)
      const f = s.need().footprints.find(x => x.ref === m[1])!, pins = f.pads.filter(p => p.num).map(p => ({ num: p.num, name: p.pin ?? '' }) as SymPin), hit = findPins(pins, m[3].trim(), m[2] === ':')
      if (hit.why) throw new Error(`next_to "${spec}": ${m[1]} hat ${hit.why}.`)
      return { ref: m[1], pads: hit.nums }
    }
    const was = s.need(), r = placeParts(was, items, pinOf, a.keep_tracks)
    // Bezeichner neben die bewegten Teile setzen, sonst liegen sie nach dem Drehen auf Pads und Nachbarn
    s.commit(arrangeRefs(r.board, r.board.footprints.flatMap((f, i) => want.has(f.ref) && !parked(r.board, f) ? [i] : [])).board)
    const print = relabel(was, s.need(), r.moved.filter(ref => !parked(s.need(), s.need().footprints.find(f => f.ref === ref)!))); if (print.changed.length) s.commit(print.board)
    const b = s.need(), problems = placementProblems(b, want), rest = b.footprints.filter(f => f.ref && parked(b, f)).map(f => f.ref)
    return {
      ...(r.failed.length ? { failed: r.failed } : {}), placed: Object.fromEntries(r.moved.map(ref => { const f = b.footprints.find(x => x.ref === ref)!, q = courtBox(f); return [ref, `${r2(f.at.x)}/${r2(f.at.y)} ${((Math.round(f.rot) % 360) + 360) % 360}°${f.side === 'bottom' ? ' unten' : ''}${Math.max(q[2] - q[0], q[3] - q[1]) > 4 ? `, x ${r1(q[0])}…${r1(q[2])}, y ${r1(q[1])}…${r1(q[3])}` : ''}${f.locked ? ', fest' : ''}`] })),
      ...(Object.keys(r.pinDistance).length ? { mm_to_pin: r.pinDistance } : {}), problems, ...(r.notes.length ? { notes: r.notes } : {}),
      ...(r.tracksRemoved ? { tracks_removed: r.tracksRemoved, nets_to_route: r.netsToRoute.map(n => b.nets[n]) } : {}), ...(rest.length ? { still_beside_board: rest } : {}),
      next: r.failed.length ? 'Nur die Einträge aus failed berichtigt noch einmal schicken, der Rest steht.' : problems.length ? 'problems beheben (dx/dy steht dabei), dann view_board.' : rest.length ? 'Übrige Bauteile (still_beside_board) setzen.' : r.tracksRemoved ? 'Mit view_board ansehen, dann route_all (verlegt nur, was offen ist).' : 'Mit view_board ansehen, dann Flächen (set_net_rules pour) und route_all.'
    }
  })
}

// ---------- Umriss und Löcher ----------
/** Bahnen, die über den Rand, durch einen Ausschnitt oder einen Sperrbereich laufen: nach einem neuen Umriss oder Loch */
function cutTracks(b: Board): string[] {
  const edge = rulesOf(b).edge, keep = (b.pourCutouts ?? []).filter(c => c.poly.length >= 3 && isBanned(c, 'track')), nets = new Set<number>()
  const near = (p: Vec2, q: Vec2, l: Vec2[], d: number) => l.some((v, i) => segSeg(p, q, v, l[(i + 1) % l.length]).d < d)
  for (const t of b.tracks) {
    if (nets.has(t.net)) continue
    const r = t.w / 2 - 1e-6
    if (b.outline.some((l, i) => near(t.a, t.b, l, r + edge) || pointInPoly(t.a.x, t.a.y, l) === i > 0) || keep.some(c => (c.layer === '*' || c.layer === t.layer) && (near(t.a, t.b, c.poly, r) || pointInPoly(t.a.x, t.a.y, c.poly)))) nets.add(t.net)
  }
  return nets.size ? [`Bahnen von ${[...nets].map(n => b.nets[n]).join(', ')} laufen über den Rand, einen Ausschnitt oder einen Sperrbereich: mit reroute_nets neu verlegen.`] : []
}
export interface OutlineArgs {
  shape?: 'rect' | 'circle' | 'polygon' | 'frame'; width?: number; height?: number; radius?: number; diameter?: number; points?: OutlinePoint[]
  frame?: { span: number; arms?: number; arm_width?: number; pad_diameter?: number; motor_hole?: number; angle?: number; fillet?: number }
  origin?: Vec2; cutouts?: CutSpec[]; dry_run?: boolean
}
export function setOutlineTool(s: Session, a: OutlineArgs) {
  return whole(s, a.dry_run, () => {
    const b = s.need(), at = a.origin ?? { x: b.bbox.minX, y: b.bbox.minY }, need = (v: number | undefined, name: string) => { if (!v) throw new Error(`shape "${a.shape}" braucht ${name}.`); return v }
    let motors: Vec2[] = [], cuts = a.cutouts ? a.cutouts.map(cutShapes) : null, shapes
    if (!a.shape) { if (!cuts) throw new Error('shape angeben (rect, circle, polygon, frame) oder nur cutouts ändern.'); shapes = curvesOf(b.outline[0]) }
    else if (a.shape === 'rect') { const w = need(a.width, 'width'), h = need(a.height, 'height'); if ((a.radius ?? 0) > Math.min(w, h) / 2) throw new Error(`radius höchstens ${de(Math.min(w, h) / 2)} mm (halbe kurze Seite).`); shapes = polyShapes(rectPoints(at.x, at.y, w, h), a.radius) }
    else if (a.shape === 'circle') { const d = need(a.diameter, 'diameter'); shapes = circleShape({ x: at.x + d / 2, y: at.y + d / 2 }, d) }
    else if (a.shape === 'polygon') { if (!a.points?.length) throw new Error('shape "polygon" braucht points: Eckpunkte in mm der Reihe nach; via = Punkt auf dem Bogen von der vorigen Ecke hierher.'); shapes = polyShapes(a.points, a.radius) }
    else {
      const f = a.frame; if (!f?.span) throw new Error('shape "frame" braucht frame {span: Abstand gegenüberliegender Motorachsen in mm}, dazu width und height für das Mittelteil.')
      const hole = f.motor_hole ?? 0, w = need(a.width, 'width (Mittelteil)'), h = need(a.height ?? a.width, 'height'), arm = f.arm_width ?? 8, spec = { span: f.span, arms: f.arms ?? 4, armWidth: arm, angle: f.angle, padDiameter: f.pad_diameter ?? Math.max(arm, hole ? hole + 3 : arm), motorHole: hole, width: w, height: h, radius: a.radius ?? Math.min(3, w / 4, h / 4), fillet: f.fillet ?? 3 }
      // erst um den Nullpunkt bauen, dann die linke obere Ecke an origin legen
      const box = applyOutline(b, frameShapes({ x: 0, y: 0 }, spec).shapes, []).bbox, r = frameShapes({ x: at.x - box.minX, y: at.y - box.minY }, spec)
      shapes = r.shapes; motors = r.motors; if (r.cuts.length) cuts = [...(cuts ?? []), ...r.cuts]
    }
    const nb = applyOutline(b, a.shape ? shapes : null, cuts), was = new Set(b.footprints.filter(f => f.ref && !parked(b, f)).map(f => f.ref))
    s.commit(nb.pours?.length ? refillZones(nb).board : nb)
    const n = s.need(), bb = n.bbox, lost = n.footprints.filter(f => was.has(f.ref) && parked(n, f)).map(f => f.ref).sort(natural)
    const problems = [...(lost.length ? [`${lost.length === 1 ? 'Ein Bauteil liegt' : `${lost.length} Bauteile liegen`} neben der Platine: ${lost.slice(0, 12).join(', ')}${lost.length > 12 ? ' …' : ''}. Umriss vergrößern oder mit place_parts nach innen setzen.`] : []), ...placementProblems(n), ...cutTracks(n)]
    return {
      outline: { x: r2(bb.minX), y: r2(bb.minY), width: r2(bb.maxX - bb.minX), height: r2(bb.maxY - bb.minY), center: { x: r2((bb.minX + bb.maxX) / 2), y: r2((bb.minY + bb.maxY) / 2) }, arcs: shapes.filter(x => x.t !== 'line').length, cutouts: n.outline.length - 1 },
      ...(motors.length ? { motors: motors.map(m => ({ x: r2(m.x), y: r2(m.y) })) } : {}), ...(problems.length ? { problems } : {}),
      next: problems.length ? 'problems beheben: Bauteile mit place_parts versetzen, Bahnen mit reroute_nets.' : 'add_hole für Befestigungslöcher, dann place_parts.'
    }
  })
}

export interface HoleArgs { size: ScrewSize; at?: Vec2[]; corners?: number; keepout?: number; dry_run?: boolean }
export function addHoleTool(s: Session, a: HoleArgs) {
  return whole(s, a.dry_run, () => {
    const b = s.need(), screw = SCREWS[a.size], keep = a.keepout ?? screw.washer, bb = b.bbox
    if (keep < screw.drill + 1) throw new Error(`keepout ${de(keep)} mm ist zu klein für ${a.size}: Schraubenkopf und Scheibe brauchen rund ${de(screw.washer)} mm.`)
    const inset = a.corners
    if (!a.at?.length && inset === undefined) throw new Error('at (Mittelpunkte in mm) oder corners (Abstand der Lochmitten von beiden Kanten in mm, vier Ecken) angeben.')
    const spots = [...(a.at ?? []), ...(inset !== undefined ? [{ x: bb.minX + inset, y: bb.minY + inset }, { x: bb.maxX - inset, y: bb.minY + inset }, { x: bb.maxX - inset, y: bb.maxY - inset }, { x: bb.minX + inset, y: bb.maxY - inset }] : [])]
    let nb = b; const refs: string[] = []
    for (const p of spots) { const r = addMountingHole(nb, { x: r2(p.x), y: r2(p.y) }, a.size, keep); nb = r.board; refs.push(r.ref) }
    s.commit(nb)
    const off = refs.filter((_, i) => besideBoard(b, spots[i]))
    const problems = [...(off.length ? [`${off.join(', ')} ${off.length === 1 ? 'liegt' : 'liegen'} neben der Platine: x und y in mm prüfen, die Platine reicht von ${de(bb.minX)}/${de(bb.minY)} bis ${de(bb.maxX)}/${de(bb.maxY)}.`] : []), ...placementProblems(s.need(), new Set(refs)), ...cutTracks(s.need())]
    return {
      added: Object.fromEntries(refs.map((r, i) => [r, { x: r2(spots[i].x), y: r2(spots[i].y) }])), drill_mm: screw.drill, keepout_mm: keep,
      note: `Durchgangsloch für ${a.size} nach ISO 273 (fein), Sperrzone ${a.keepout ? 'wie angegeben' : 'so groß wie die Scheibe nach ISO 7089'}: dort kein Kupfer und keine Bauteile. Löcher sind festgesetzt; entfernen mit schematic_apply remove.`,
      problems: problems.map(p => /ragt über den Platinenrand/.test(p) ? p.replace(/:.*/, `: Lochmitte mindestens ${de(keep / 2)} mm von der Kante.`) : p)
    }
  })
}

// ---------- Netze ----------
const currentsByName = (b: Board) => new Map([...netCurrents(b)].map(([n, c]) => [b.nets[n], c.current]))
/** Ströme, die ein Netz vorher hatte und durch eine Änderung der Klassen verloren hat, am Netz selbst eintragen */
export function keepCurrents(b: Board, was: Map<string, number>, nets: string[]): Board {
  const now = currentsByName(b)
  for (const n of nets) { const a = was.get(n); if (a !== undefined && now.get(n) === undefined) b = setNetCurrentTool(b, { net: n, current: a }).board }
  return b
}
export interface NetRuleArgs { rules: { nets: string[]; current?: number; width?: number; clearance?: number; via_drill?: number; via_diameter?: number; name?: string; inner_clearance?: number; pair_gap?: number; pair_skew?: number; pour?: string[]; color?: string; remove?: boolean }[]; dry_run?: boolean }
export function setNetRulesTool(s: Session, q: Partial<NetRuleArgs> & { /** Kurzform: nur Dauerströme, je Netz */ currents?: Record<string, number> }) {
  const a: NetRuleArgs = { ...q, rules: [...(q.rules ?? []), ...Object.entries(q.currents ?? {}).map(([n, current]) => ({ nets: [n], current }))] }
  // „VIN" und „/vin" sind dasselbe Netz: Zwei Ströme dafür gelten nicht still der Reihe nach
  const at = (n: string) => netIndex(s.need(), n), seen = new Map<number, string>(), twice: string[] = [], own = new Set((q.rules ?? []).filter(r => r.current !== undefined).flatMap(r => r.nets.flatMap(n => n.includes('*') ? s.need().nets.flatMap((x, i) => i > 0 && wild(n.replace(/^\//, '')).test(x.replace(/^\//, '')) ? [i] : []) : [at(n)])))
  for (const n of Object.keys(q.currents ?? {})) { const i = at(n); if (i <= 0) continue; if (seen.has(i) || own.has(i)) twice.push(`${n}: dasselbe Netz wie ${seen.get(i) ?? 'in rules'}, nur einen Strom angeben`); seen.set(i, n) }
  if (twice.length) throw new Error(`Nichts geändert:\n${twice.map(t => `- ${t}`).join('\n')}`)
  if (!a.rules.length) throw new Error('rules oder currents angeben, z. B. currents {"VIN": 3, "5V": 1.2}.')
  // Breite, Strom und Paare sind Vorgaben fürs Prüfen; eine Fläche ist Kupfer, und das entsteht bei einem EasyEDA-Projekt dort
  if (a.rules.some(r => r.pour?.length) && s.easyLock?.('add_pour')) throw new Error('Nichts geändert: Diese Platine gehört zu EasyEDA. Flächen dort anlegen (easyeda_board pours), danach easyeda_check. Breite, Strom und Paare gehen hier ohne pour.')
  return whole(s, a.dry_run, () => {
    const out: string[] = [], notes: string[] = [], errors: string[] = []
    const list = [...a.rules], told = new Set<string>()
    for (let k = 0; k <= list.length; k++) {
      // Zum Schluss die Zuleitung: Sie trägt die Summe der Lasten dahinter. Was der Aufrufer selbst genannt hat, bleibt stehen
      if (k === list.length) {
        if (errors.length || !a.rules.some(x => x.current !== undefined) || list.length > a.rules.length) break
        const up = feedsToRaise(s.need(), [...told]); if (!up.length) break
        for (const amps of new Set(up.map(u => u.amps))) list.push({ nets: up.filter(u => u.amps === amps).map(u => u.net), current: amps })
        notes.push(`Zuleitung angehoben, weil dort die Lasten zusammen fließen: ${up.map(u => `${u.net} ${de(u.was)} → ${de(u.amps)} A`).join(', ')} (${few(up[0].from, 6)} gleichzeitig). Klemme, Sicherung und Verpolschutz werden jetzt damit geprüft; diese Netze mit reroute_nets ebenfalls neu verlegen. Laufen nie alle Lasten gleichzeitig, den kleineren Strom für diese Netze selbst angeben.`)
        // Masse führt denselben Strom zurück
        const g = s.need().nets.find((n, i) => i > 0 && isGround(n) && (currentsByName(s.need()).get(n) ?? Infinity) < up[0].amps); if (g) s.board = setNetCurrentTool(s.need(), { net: g, current: up[0].amps }).board
      }
      const r = list[k], at = `rules[${k}] (${r.nets.join(', ')}): `
      try {
        const b = s.need(), have = (n: string) => b.nets.find((x, i) => i > 0 && same(x, n)), hits = [...new Set(r.nets.flatMap(n => n.includes('*') ? b.nets.filter((x, i) => i > 0 && wild(n.replace(/^\//, '')).test(x.replace(/^\//, ''))) : [have(n) ?? n]))]
        const miss = r.nets.filter(n => n.includes('*') ? !hits.length : !have(n))
        if (miss.length) throw new Error(`${miss.join(', ')} gibt es auf der Platine nicht. Vorhanden: ${few(b.nets.slice(1).filter(n => n).sort(natural), 60) || '(keine – erst schematic_apply)'}.`)
        const rules = rulesOf(b), sameSet = (c: NetClass) => c.nets.length === r.nets.length && c.nets.every(n => r.nets.some(m => same(m, n)))
        if (r.remove) {
          const names = rules.classes.filter(c => r.name ? same(c.name, r.name) : sameSet(c)).map(c => c.name), pairs = (rules.diffPairs ?? []).filter(d => hits.some(h => same(h, d.p) || same(h, d.n)))
          for (const d of pairs) s.board = setDiffPairTool(s.need(), { name: d.name, remove: true }).board
          const cur = Object.fromEntries(Object.entries(rulesOf(s.need()).netCurrent ?? {}).filter(([n]) => !hits.some(h => same(h, n))))
          s.board = { ...s.need(), rules: { ...rulesOf(s.need()), netCurrent: cur, classes: rulesOf(s.need()).classes.filter(c => !names.includes(c.name)) } }
          out.push(`${hits.join(', ')}: Regeln entfernt`); continue
        }
        if (r.color !== undefined) for (const h of hits) s.setNetColor({ net: h, color: r.color })
        const pair = r.pair_gap !== undefined || r.pair_skew !== undefined
        if (pair) {
          if (hits.length !== 2) throw new Error(`Ein Paar braucht genau zwei Netze in nets (Plus, Minus), hier sind es ${hits.length}.`)
          const old = rules.diffPairs?.find(d => hits.some(h => same(h, d.p))), stem = hits[0].replace(/^\//, '').replace(/[_-]?(D?[PN+-]|DP|DM|H|L)$/i, '')
          const res = setDiffPairTool(b, { name: r.name ?? old?.name ?? (stem || hits[0]), p: hits[0], n: hits[1], gap: r.pair_gap, width: r.width, skew: r.pair_skew }); s.board = res.board
          out.push(`Paar ${hits.join(' / ')}${r.pair_gap ? `, Spalt ${de(r.pair_gap)} mm` : ''}`)
        }
        const area = (r.pour ?? []).length > 0, amps = currentsByName(b)
        let width = pair ? undefined : r.width
        if (r.current !== undefined) {
          if (k < a.rules.length) for (const h of hits) told.add(h)
          for (const h of hits) s.board = setNetCurrentTool(s.need(), { net: h, current: r.current }).board
          const cu = s.need().copperThickness[s.need().copperLayers[0]] ?? 0.035, w = Math.max(rules.trackWidth, r.current >= 0.3 ? RAIL_THIN : 0, Math.ceil(ipc2221Width(r.current, cu) * 20) / 20)
          if (!pair && width === undefined && !area) { width = w; notes.push(`${hits.join(', ')}: ${de(w)} mm für ${de(r.current)} A (${w > RAIL_THIN ? `gerechnet nach IPC-2221, 10 K, ${de(cu * 1000)} µm außen` : 'Mindestbreite für Versorgung, Richtwert; IPC-2221 verlangt weniger'})${w > 2 ? ' – so breit wird es eng: besser Fläche mit pour ["top"]' : ''}.`) }
          else if (width !== undefined && width < w - 1e-9) notes.push(`${hits.join(', ')}: ${de(width)} mm ist für ${de(r.current)} A schmal, IPC-2221 (10 K) verlangt ${de(w)} mm.`)
        }
        if (width !== undefined || (!pair && (r.clearance !== undefined || r.via_drill !== undefined || r.via_diameter !== undefined || r.inner_clearance !== undefined || r.name))) {
          const now = rulesOf(s.need()), old = now.classes.find(c => r.name ? same(c.name, r.name) : sameSet(c)), name = old?.name ?? r.name ?? `Netz ${r.nets.join(', ')}`.slice(0, 80)
          // die erste passende Klasse gilt: Netze aus älteren Klassen nehmen, neue Klasse nach oben
          s.board = { ...s.need(), rules: { ...now, classes: now.classes.map(c => c === old ? c : { ...c, nets: c.nets.filter(n => !r.nets.some(m => same(m, n))) }).filter(c => c.nets.length) } }
          s.setNetClass({ name, nets: r.nets, track_width: width, clearance: r.clearance, inner_clearance: r.inner_clearance, via_drill: r.via_drill, via_diameter: r.via_diameter })
          const q = rulesOf(s.need()), i = q.classes.findIndex(c => c.name === name); s.board = { ...s.need(), rules: { ...q, classes: [q.classes[i], ...q.classes.filter((_, x) => x !== i)] } }
          out.push(`${name}: ${[width !== undefined && `Breite ${de(width)} mm`, r.clearance !== undefined && `Abstand ${de(r.clearance)} mm`].filter(Boolean).join(', ') || 'angelegt'}`)
        }
        // Eine neue Klasse nimmt das Netz aus der alten: Der Strom, der dort stand, gilt weiter – sonst prüfte ihn danach niemand mehr
        if (r.current === undefined) s.board = keepCurrents(s.need(), amps, hits)
        if (r.current !== undefined) out.push(`${hits.join(', ')}: ${de(r.current)} A`)
        for (const l of r.pour ?? []) for (const h of hits) { const layer = s.layer(l), i = s.need().nets.indexOf(h); if ((s.need().pours ?? []).some(p => p.layer === layer && p.net === i)) continue; const taken = (s.need().pours ?? []).find(p => p.layer === layer && p.outline === s.need().outline[0]); if (taken) notes.push(`${layer} trägt schon eine Fläche für ${s.netName(taken.net)}; ${h} füllt nur, was frei bleibt. Teilflächen mit add_pour points.`); s.board = addPlanes(s.need(), [{ layer, net: h }]); out.push(`${h}: Fläche auf ${layer}`) }
        const thin = s.need().tracks.filter(t => hits.some(h => s.need().nets[t.net] === h) && t.w < (netRules(s.need())[t.net]?.width ?? 0) - 1e-6)
        if (thin.length) notes.push(`${hits.join(', ')}: vorhandene Bahnen sind schmaler – mit reroute_nets neu verlegen.`)
      } catch (e) { errors.push(at + (e as Error).message) }
    }
    if (errors.length) throw new Error('Nichts geändert:\n' + errors.map(e => '- ' + e).join('\n'))
    return { set: out, ...(notes.length ? { notes } : {}) }
  })
}

/** Teilfläche oder ganze Lage; ohne Angaben die leeren Innenlagen (GND, Hauptversorgung) */
export function addPourTool(s: Session, a: { layer?: string; net?: string; points?: Vec2[] }) {
  if (!a.layer && !a.net) return s.addInnerPlanes({})
  if (!a.layer || !a.net) throw new Error('layer und net gehören zusammen; ohne beide füllt add_pour die leeren Innenlagen.')
  if (!a.points) return s.addPour({ layer: a.layer, net: a.net })
  if (a.points.length < 3) throw new Error('points braucht mindestens drei Eckpunkte.')
  const b = s.need(), layer = s.layer(a.layer), net = s.net(a.net), over = Math.max(0, ...(b.pours ?? []).filter(p => p.layer === layer && p.net !== net).map(p => p.priority))
  s.commit(addPour(b, { ...newPour(b, layer, net, a.points), priority: over + 1 }))
  const n = s.need(), k = (n.pours ?? []).length - 1, filled = n.zones.some(z => z.pour === k)
  return { added: `${layer}: ${s.netName(net)}`, pours: k + 1, ...(filled ? {} : { note: 'Die Fläche ist leer: Kein Pad oder Via dieses Netzes liegt darin.' }) }
}

const lengthOf = (b: Board, nets: Set<number>) => { const t = b.tracks.filter(x => nets.has(x.net)); return { length_mm: r2(t.reduce((q, x) => q + Math.hypot(x.a.x - x.b.x, x.a.y - x.b.y), 0)), vias: b.vias.filter(v => nets.has(v.net) && !v.stitch).length, open: checkLayout(b).airwires.filter(w => nets.has(w.net)).length } }
/** Güte der Leitungsführung aus den gewichteten Teilnoten Versorgung, Paare, Verlegung und Rückstrom – nicht die Länge: Ein geführtes Paar darf länger sein */
const routeScore = (b: Board) => { const p = layoutQuality(b).parts.filter(x => x.score !== null && ['supply', 'pairs', 'routing', 'return'].includes(x.key)); return p.reduce((q, x) => q + x.score! * x.weight, 0) / Math.max(1, p.reduce((q, x) => q + x.weight, 0)) }
/** Anteil, den die Paare aus diesen Netzen nebeneinander laufen, und ihr Längenunterschied (schlechtestes Paar) */
const pairQuality = (b: Board, nets: Set<number>) => { const on = (n: string) => [...nets].some(i => same(b.nets[i], n)), l = routeMetrics(b).pairs.filter(p => on(p.p) || on(p.n)); return { run: Math.min(1, ...l.map(p => p.coupled)), skew: Math.max(0, ...l.map(p => p.skew)) } }
/** Ist die neue Verlegung b besser als a? Länger oder mit mehr Vias nur, wenn die Führung messbar gewinnt; ein Paar darf nie schlechter laufen */
function betterRoute(a: Board, b: Board, nets: Set<number>): boolean {
  // Bahnen unter der Mindestbreite ihrer Netzklasse sind Regelfehler: Wer sie behebt, hat gewonnen
  const nr = netRules(a), thin = (x: Board) => x.tracks.reduce((q, t) => q + (nets.has(t.net) && t.w < (nr[t.net]?.trackWidth ?? 0) - 1e-6 ? Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) : 0), 0)
  const l0 = lengthOf(a, nets), l1 = lengthOf(b, nets); if (l1.open !== l0.open) return l1.open < l0.open
  // heraus aus einer Masseebene ist jeden Umweg wert: Der Schlitz trifft alle Leitungen darüber
  const planes = groundPlanes(a), gnd = netInfo(a).ground, slot = (x: Board) => x.tracks.reduce((q, t) => q + (nets.has(t.net) && planes.includes(t.layer) && !gnd.has(t.net) ? Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) : 0), 0)
  if (planes.length && slot(b) < slot(a) - 0.05) return true
  if (thin(b) < thin(a) - 1) return true
  // eine Schleife, nur um nebeneinander zu laufen, ist kein Gewinn
  if (l1.length_mm > 1.2 * l0.length_mm && l1.length_mm > FAR * [...nets].reduce((q, n) => q + direct(b, n), 0)) return false
  const p0 = pairQuality(a, nets), p1 = pairQuality(b, nets), gain = routeScore(b) - routeScore(a)
  if (gain < -0.5 || p1.run < p0.run - 0.02 || (p1.skew > p0.skew + 1.25 && p1.run < p0.run + 0.05)) return false
  if (l1.length_mm > l0.length_mm + 0.05 || l1.vias > l0.vias) return gain >= 0.5
  // derselbe Weg noch einmal ist keine Verbesserung
  return l1.length_mm < l0.length_mm - 0.05 || l1.vias < l0.vias || gain >= 0.5
}
export interface RerouteArgs { nets: string[]; width?: number; dry_run?: boolean }
export function rerouteTool(s: Session, a: RerouteArgs) {
  return whole(s, a.dry_run, () => {
    const b = s.need(), ids = a.nets.map(n => s.net(n)), t0 = Date.now(), base = s.routing(b)
    const thin = a.width ? ids.filter(n => a.width! < (netRules(b)[n]?.trackWidth ?? rulesOf(b).trackWidth) - 1e-6) : []
    if (thin.length) throw new Error(`width ${de(a.width!)} mm liegt unter der Regel für ${thin.map(n => `${s.netName(n)} (${de(netRules(b)[n]?.trackWidth ?? rulesOf(b).trackWidth)} mm)`).join(', ')}. Erst set_net_rules mit kleinerer width für diese Netze, dann reroute_nets ohne width.`)
    const r = reroute(b, ids, { ...base, ...(a.width ? { width: (n: number) => ids.includes(n) ? a.width! : base.width(n) } : {}), passes: 3, budget: s.routeBudget(t0), shouldStop: () => s.stopRouting(t0), onProgress: p => s.step?.(`Durchgang ${p.pass} von ${p.passes}, ${p.step}`) })
    const set = new Set(r.nets), before = lengthOf(b, set)
    if (r.changed) s.commit(r.board)
    // schlechter geführt: der alte Weg bleibt (nicht, wenn eine andere Breite verlangt ist)
    const tried = lengthOf(s.need(), set), kept = r.changed && (!!a.width || betterRoute(b, s.need(), set)); if (r.changed && !kept) s.board = b
    const after = kept ? tried : before, left = after.open
    return { nets: r.nets.map(n => s.netName(n)), changed: kept, before, after, ...(r.changed && !kept ? { rejected: tried } : {}), ...(kept ? {} : { note: 'Die neue Verlegung wäre nicht besser, die alte bleibt. Erst die Bauteile näher zusammen oder den Weg freiräumen (place_parts), dann erneut – oder add_track von Hand.' + (!r.changed && r.closed ? ' ' + lockedText(r.closed) : '') }), next: left ? `Noch ${left} offen: Bauteile verschieben (place_parts) oder andere Netze im Weg mit in nets nehmen.${r.closed ? ' ' + lockedText(r.closed) : ''}` : 'Mit view_board (nets) ansehen.' }
  })
}
