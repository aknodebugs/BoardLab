// Code, der im Editor von EasyEDA Pro läuft (Easy.invoke). Schaltplan: Einheit 10 mil, y nach oben; Platine: mil, y nach oben, Winkel
// gegen den Uhrzeigersinn. Alle Angaben kommen als __CLI__.args; umgerechnet wird vorher (core/easyeda/wechsel.ts).
const HEAD = String.raw`
const A = __CLI__.args ?? {}, g = (o, k) => o['getState_' + k]?.();
const pause = ms => new Promise(r => setTimeout(r, ms));
const show = async (u, what) => { const t = await eda.dmt_EditorControl.openDocument(u); if (!t || !(await eda.dmt_EditorControl.waitForDocumentReady(t))) throw new Error(what + ' ließ sich in EasyEDA nicht öffnen.'); await eda.dmt_EditorControl.activateDocument(t); return t; };
// Gleich nach dem Öffnen meldet der Editor sofort „nicht bereit", statt zu warten
let ready = false; for (const t0 = Date.now(); !ready && Date.now() - t0 < 25000;) { ready = await eda.dmt_Project.waitForReady(undefined, 5000).catch(() => false); if (!ready) await pause(400); }
if (!ready) throw new Error('Das Projekt ist in EasyEDA noch nicht fertig geladen. Gleich noch einmal versuchen.');
const boards = await eda.dmt_Board.getAllBoardsInfo(), B = A.board ? boards.find(b => b.name === A.board) : boards[0];
if (!B) throw new Error(A.board ? 'Eine Platine „' + A.board + '" gibt es im Projekt nicht. Vorhanden: ' + boards.map(b => b.name).join(', ') : 'Das Projekt enthält keine Platine.');
if (!A.board && boards.length > 1 && !A.any) throw new Error('Das Projekt enthält mehrere Platinen: ' + boards.map(b => b.name).join(', ') + '. Mit board eine wählen.');
`
const PCB = HEAD + String.raw`
if (!B.pcb) throw new Error('Zu „' + B.name + '" gibt es noch kein PCB.');
await show(B.pcb.uuid, 'Die Platine');
const P = eda.pcb_MathPolygon, off = await eda.pcb_Document.getCanvasOrigin(), ox = off?.offsetX ?? 0, oy = off?.offsetY ?? 0;
const comps = async () => (await eda.pcb_PrimitiveComponent.getAll()).filter(c => g(c, 'Designator'));
const copper = async api => (await api.getAll()).filter(t => { const l = g(t, 'Layer'); return l === undefined || l === 1 || l === 2 || (l >= 15 && l <= 46); });
const wipe = async nets => { let n = 0; for (const api of [eda.pcb_PrimitiveLine, eda.pcb_PrimitiveArc, eda.pcb_PrimitiveVia]) { const ids = (await copper(api)).filter(t => !nets || nets.includes(g(t, 'Net'))).map(t => g(t, 'PrimitiveId')); if (ids.length) { await api.delete(ids); n += ids.length; } } return n; };
const put = async list => { const all = new Map((await comps()).map(c => [g(c, 'Designator'), c])), miss = [], locked = []; let n = 0;
  for (const p of list) { const c = all.get(p.ref); if (!c) { miss.push(p.ref); continue; }
    const same = Math.abs(g(c, 'X') - p.x + ox) < 0.05 && Math.abs(g(c, 'Y') - p.y + oy) < 0.05 && Math.abs(((g(c, 'Rotation') - (p.rot ?? g(c, 'Rotation'))) % 360 + 540) % 360 - 180) < 0.01 && (!p.layer || g(c, 'Layer') === p.layer);
    if (same) continue; if (g(c, 'PrimitiveLock')) { locked.push(p.ref); continue; }
    await eda.pcb_PrimitiveComponent.modify(g(c, 'PrimitiveId'), { x: p.x - ox, y: p.y - oy, ...(p.rot === undefined ? {} : { rotation: p.rot }), ...(p.layer ? { layer: p.layer } : {}) }); n++; }
  return { moved: n, missing: miss, locked }; };
const shift = l => l.map((v, i) => typeof v !== 'number' ? v : (i < 3 ? i % 2 === 0 : i % 2 === 1) ? v - ox : v - oy);
const flood = async list => { const old = await eda.pcb_PrimitivePour.getAll(); let n = 0;
  for (const p of list) { const ids = old.filter(o => g(o, 'Net') === p.net && g(o, 'Layer') === p.layer).map(o => g(o, 'PrimitiveId')); if (ids.length) await eda.pcb_PrimitivePour.delete(ids);
    const poly = P.createPolygon(shift(p.poly)); if (!poly || !(await eda.pcb_PrimitivePour.create(p.net, p.layer, poly, 'solid', false, p.net + ' ' + p.layer, n + 1, 8, false))) throw new Error('Die Kupferfläche ' + p.net + ' ließ sich nicht anlegen.'); n++; }
  return n; };
const rebuild = async () => { try { return (await eda.pcb_PrimitivePour.rebuildAllCopperRegions?.())?.length ?? 0; } catch { return 0; } };
const state = async () => { const parts = []; for (const c of await comps()) { const b = await eda.pcb_Primitive.getPrimitivesBBox([g(c, 'PrimitiveId')]); parts.push({ ref: g(c, 'Designator'), x: g(c, 'X') + ox, y: g(c, 'Y') + oy, rot: g(c, 'Rotation'), layer: g(c, 'Layer'), box: b ? [b.minX + ox, b.minY + oy, b.maxX + ox, b.maxY + oy] : null }); }
  return { parts, tracks: (await copper(eda.pcb_PrimitiveLine)).length, vias: (await eda.pcb_PrimitiveVia.getAllPrimitiveId()).length, pours: (await eda.pcb_PrimitivePour.getAll()).map(p => g(p, 'Net') + ' ' + g(p, 'Layer')), inner: (await eda.pcb_Layer.getAllLayers()).filter(l => l.layerStatus && l.id >= 15 && l.id <= 46 && /SIGNAL|PLANE/i.test(l.type ?? '')).map(l => l.id).sort((a, b) => a - b) }; };
`
const SCH = HEAD + String.raw`
if (!B.schematic) throw new Error('Zu „' + B.name + '" gibt es noch keinen Schaltplan.');
const STUB = 20, near = (a, b) => Math.abs(a - b) < 0.01, flat = l => Array.isArray(l?.[0]) ? l.flat() : l ?? [];
const segs = w => { const l = flat(g(w, 'Line')), r = []; for (let i = 0; i + 3 < l.length; i += 2) r.push([l[i], l[i + 1], l[i + 2], l[i + 3]]); return r; };
const on = (x, y, s) => { const [a, b, c, d] = s, k = (c - a) * (y - b) - (d - b) * (x - a), n = Math.hypot(c - a, d - b) || 1; return Math.abs(k) / n < 0.01 && x >= Math.min(a, c) - 0.01 && x <= Math.max(a, c) + 0.01 && y >= Math.min(b, d) - 0.01 && y <= Math.max(b, d) + 0.01; };
const cross = (s, t) => { if (on(s[0], s[1], t) || on(s[2], s[3], t) || on(t[0], t[1], s) || on(t[2], t[3], s)) return true; const o = (a, b, c, d, x, y) => Math.sign((c - a) * (y - b) - (d - b) * (x - a)); return o(...s, t[0], t[1]) !== o(...s, t[2], t[3]) && o(...t, s[0], s[1]) !== o(...t, s[2], s[3]); };
const read = async page => { const parts = [], all = await eda.sch_PrimitiveComponent.getAll();
  for (const c of all) { if (g(c, 'ComponentType') !== 'part') { continue; } const id = g(c, 'PrimitiveId'), b = await eda.sch_Primitive.getPrimitivesBBox([id]);
    const pins = (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id)).map(p => ({ num: String(g(p, 'PinNumber')), name: String(g(p, 'PinName') ?? ''), x: g(p, 'X'), y: g(p, 'Y'), rot: ((g(p, 'Rotation') % 360) + 360) % 360, nc: !!g(p, 'NoConnected'), raw: p }));
    parts.push({ page, id, ref: g(c, 'Designator'), value: g(c, 'OtherProperty')?.Value ?? '', lcsc: g(c, 'SupplierId') ?? '', box: b ? [b.minX, b.minY, b.maxX, b.maxY] : [g(c, 'X') - 40, g(c, 'Y') - 40, g(c, 'X') + 40, g(c, 'Y') + 40], pins }); }
  const wires = (await eda.sch_PrimitiveWire.getAll()).map(w => ({ id: g(w, 'PrimitiveId'), net: g(w, 'Net') ?? '', segs: segs(w) }));
  const sheet = all.find(c => g(c, 'ComponentType') === 'sheet'), s = sheet ? await eda.sch_Primitive.getPrimitivesBBox([g(sheet, 'PrimitiveId')]) : null;
  return { parts, wires, sheet: s ? [s.minX, s.minY, s.maxX, s.maxY] : [0, 0, 1170, 825] }; };
const pages = async () => (await eda.dmt_Schematic.getAllSchematicPagesInfo()).filter(p => p.parentSchematicUuid === B.schematic.uuid);
const dir = r => r === 180 ? [-1, 0] : r === 90 ? [0, 1] : r === 270 ? [0, -1] : [1, 0];
const netAt = (S, p) => S.wires.find(w => w.segs.some(s => on(p.x, p.y, s)));
const erc = async () => { await eda.sch_Document.waitForAllDocsConsistent?.(); const r = await eda.sch_Drc.check(true, false, true); return (Array.isArray(r) ? r : []).map(d => ({ rule: d.rule, type: d.type, net: d.net ?? '', items: (d.primitives ?? []).slice(0, 60).map(p => (p.designator ? p.designator + '.' : '') + (p.name ?? '')) })); };
`

/** Neues Projekt anlegen. Kurz nach dem Start nimmt der Editor den Aufruf an, antwortet aber nie: Darum die eigene Zeitgrenze, wiederholt wird draußen. */
export const CREATE = String.raw`
const A = __CLI__.args, r = await Promise.race([eda.dmt_Project.createProject(A.name, A.name, undefined, undefined, '', undefined, 'eprj3'), new Promise(r => setTimeout(() => r('zeit'), 9000))]);
if (r === 'zeit') return { late: true };
if (!r) throw new Error('EasyEDA hat das Projekt nicht angelegt. Vielleicht gibt es den Namen schon.');
return { id: r };`
/** Neues Projekt öffnen: Schaltplan und Platine legt EasyEDA danach nacheinander selbst an. Wer nicht wartet und selbst anlegt, hat zwei. */
export const FILL = String.raw`
const A = __CLI__.args, pause = ms => new Promise(r => setTimeout(r, ms));
if (!(await eda.dmt_Project.openProject(A.id)) || !(await eda.dmt_Project.waitForReady())) throw new Error('Das neue Projekt ließ sich nicht öffnen.');
let l = []; for (let i = 0; i < 50; i++) { l = await eda.dmt_Board.getAllBoardsInfo(); if (l.some(b => b.pcb && b.schematic?.page?.length)) break; await pause(300); }
if (!l.some(b => b.pcb && b.schematic?.page?.length)) throw new Error('EasyEDA hat im neuen Projekt keinen Schaltplan und keine Platine angelegt.');
for (const b of l) for (const [u, api] of [[b.schematic?.page?.[0]?.uuid, eda.sch_Document], [b.pcb?.uuid, eda.pcb_Document]]) { if (!u) continue; const t = await eda.dmt_EditorControl.openDocument(u); if (t && await eda.dmt_EditorControl.waitForDocumentReady(t)) { await eda.dmt_EditorControl.activateDocument(t); await api.save(); } }
const i = await eda.dmt_Project.getCurrentProjectInfo();
return { folder: i.teamUuid, name: i.name };`

export const LIST = HEAD.replace('const boards', 'A.any = true;\nconst boards') + String.raw`return { boards: boards.map(b => ({ name: b.name, schematic: !!b.schematic, pcb: !!b.pcb })) };`

/** Teile suchen: nur, was eine LCSC-Nummer hat */
export const SEARCH = String.raw`
const l = await eda.lib_Device.search(__CLI__.args.query, undefined, undefined, undefined, 30, 1);
return l.map(d => ({ lcsc: d.supplierId ?? d.property?.supplierId ?? '', name: d.name, manufacturer: d.manufacturer ?? '', package: d.footprint?.name ?? d.footprintName ?? '', text: (d.description ?? '').slice(0, 160) }));`

/**
 * Schaltplan ändern: Teile entfernen, setzen, Pins mit Netzen verbinden. Verbunden wird über den Netznamen an einem kurzen Leitungsstück je
 * Pin. Jedes Stück muss frei liegen: Zwei Stücke, die sich berühren, verbindet EasyEDA, ohne einen Fehler zu melden.
 */
export const SCHEMATIC = SCH + String.raw`
const out = { removed: [], placed: [], connected: 0, unchanged: 0, renamed: [], problems: [], parts: [] };
const S = new Map(); for (const p of await pages()) { await show(p.uuid, 'Das Schaltplanblatt'); S.set(p.uuid, await read(p.uuid)); }
if (!S.size) throw new Error('Der Schaltplan hat kein Blatt.');
const find = ref => { const l = []; for (const s of S.values()) for (const p of s.parts) if (p.ref === ref) l.push([s, p]); return l; };
const touched = new Set();
const cut = async (s, pin, id) => { for (const w of s.wires.filter(w => w.segs.some(q => on(pin.x, pin.y, q)))) { if (s.parts.some(p => p.pins.some(q => !(p.id === id && q === pin) && w.segs.some(z => on(q.x, q.y, z))))) return w; await eda.sch_PrimitiveWire.delete(w.id); s.wires.splice(s.wires.indexOf(w), 1); } return null; };
for (const ref of A.remove ?? []) { const l = find(ref); if (!l.length) { out.problems.push(ref + ': nicht im Schaltplan'); continue; } for (const [s, p] of l) { await show(p.page, 'Das Schaltplanblatt'); touched.add(p.page); for (const q of p.pins) await cut(s, q, p.id); await eda.sch_PrimitiveComponent.delete(p.id); s.parts.splice(s.parts.indexOf(p), 1); } out.removed.push(ref); }
if (A.parts?.length) {
  const codes = [...new Set(A.parts.map(p => p.lcsc))], got = await eda.lib_Device.getByLcscIds(codes), dev = new Map((Array.isArray(got) ? got : Object.values(got ?? {}).flat()).filter(Boolean).map((d, i) => [d.supplierId ?? codes[i], d]));
  const raw = Array.isArray(got) && got.length === codes.length ? got : null; if (raw) raw.forEach((d, i) => d && dev.set(codes[i], d));
  const unknown = codes.filter(c => !dev.get(c)); if (unknown.length) throw new Error('Diese LCSC-Nummern kennt die Bibliothek von EasyEDA nicht: ' + unknown.join(', ') + '. Nichts gesetzt.');
  let page = [...S.keys()][0]; await show(page, 'Das Schaltplanblatt');
  for (const q of A.parts) {
    if (find(q.ref).length) { out.problems.push(q.ref + ': gibt es schon, nicht noch einmal gesetzt'); continue; }
    const d = dev.get(q.lcsc), probe = await eda.sch_PrimitiveComponent.create({ uuid: d.uuid, libraryUuid: d.libraryUuid }, -3000, -3000, undefined, 0, false, true, true);
    if (!probe) throw new Error(q.ref + ' ließ sich nicht setzen.');
    const id = g(probe, 'PrimitiveId'), b = await eda.sch_Primitive.getPrimitivesBBox([id]), pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id);
    // Platz mit Rand: links und rechts für Leitungsstück und Netznamen, oben und unten für die Beschriftung
    const px = pins.map(p => g(p, 'X')), py = pins.map(p => g(p, 'Y')), m = [Math.min(b.minX, ...px) + 3000 - 70, Math.min(b.minY, ...py) + 3000 - 25, Math.max(b.maxX, ...px) + 3000 + 70, Math.max(b.maxY, ...py) + 3000 + 25];
    const free = s => { const [x0, y0, x1, y1] = s.sheet, used = [...s.parts.map(p => { const x = p.pins.map(q => q.x), y = p.pins.map(q => q.y); return [Math.min(p.box[0], ...x) - 65, Math.min(p.box[1], ...y) - 20, Math.max(p.box[2], ...x) + 65, Math.max(p.box[3], ...y) + 20]; }), ...s.wires.flatMap(w => w.segs.map(z => [Math.min(z[0], z[2]) - 5, Math.min(z[1], z[3]) - 5, Math.max(z[0], z[2]) + 5, Math.max(z[1], z[3]) + 5])), [x1 - 420, y0, x1, y0 + 130]];
      for (let y = Math.floor((y1 - 20 - m[3]) / 10) * 10; y + m[1] >= y0 + 20; y -= 10) for (let x = Math.ceil((x0 + 20 - m[0]) / 10) * 10; x + m[2] <= x1 - 20; x += 10) if (!used.some(u => x + m[0] < u[2] && x + m[2] > u[0] && y + m[1] < u[3] && y + m[3] > u[1])) return [x, y]; return null; };
    let at = null, home = null; for (const [k, s] of S) { at = free(s); if (at) { home = k; break; } }
    if (!at) { await eda.sch_PrimitiveComponent.delete(id); const n = await eda.dmt_Schematic.createSchematicPage(B.schematic.uuid); await eda.dmt_Project.waitForReady(); if (!n) throw new Error('Das Blatt ist voll, und ein weiteres ließ sich nicht anlegen.'); await show(n, 'Das neue Blatt'); page = n; S.set(n, await read(n)); at = free(S.get(n)) ?? [500, 400]; home = n; }
    else if (home === page) await eda.sch_PrimitiveComponent.delete(id);
    else { await eda.sch_PrimitiveComponent.delete(id); await show(home, 'Das Schaltplanblatt'); page = home; }
    const c = await eda.sch_PrimitiveComponent.create({ uuid: d.uuid, libraryUuid: d.libraryUuid }, at[0], at[1], undefined, 0, false, true, true);
    await eda.sch_PrimitiveComponent.modify(g(c, 'PrimitiveId'), { designator: q.ref }); touched.add(home);
    S.set(home, await read(home)); out.placed.push(q.ref);
  }
}
const pinsOf = key => { const i = key.indexOf('.'), ref = key.slice(0, i), pin = key.slice(i + 1), l = []; for (const [s, p] of find(ref)) for (const q of p.pins) if (q.num === pin) l.push([s, p, q]); if (!l.length) for (const [s, p] of find(ref)) for (const q of p.pins) if (q.name.toLowerCase() === pin.toLowerCase()) l.push([s, p, q]); return l; };
let cur = null; const go = async page => { if (cur !== page) { await show(page, 'Das Schaltplanblatt'); cur = page; } touched.add(page); };
for (const [net, list] of Object.entries(A.nets ?? {})) for (const key of list) {
  const l = pinsOf(key); if (!l.length) { out.problems.push(key + ': diesen Pin gibt es nicht'); continue; }
  for (const [s, p, q] of l) {
    const has = netAt(s, q), id = p.ref + '.' + q.num; if (has?.net === net) { out.unchanged++; continue; }
    await go(p.page);
    if (has) { const stuck = await cut(s, q, p.id); if (stuck) { out.problems.push(id + ': hängt mit anderen Pins an einer Leitung „' + stuck.net + '". In EasyEDA umhängen.'); continue; } out.renamed.push(id + ': ' + has.net + ' → ' + net); }
    if (q.nc) { q.raw.setState_NoConnected(false); await q.raw.done(); q.nc = false; }
    const [dx, dy] = dir(q.rot); let done = false;
    for (const len of [STUB, 15, 10, 30, 5]) { const z = [q.x, q.y, q.x + dx * len, q.y + dy * len];
      if (s.wires.some(w => w.segs.some(t => cross(z, t))) || s.parts.some(o => o.pins.some(t => t !== q && on(t.x, t.y, z)))) continue;
      const w = await eda.sch_PrimitiveWire.create(z, net); if (!w) continue; s.wires.push({ id: g(w, 'PrimitiveId'), net, segs: [z] }); out.connected++; done = true; break; }
    if (!done) out.problems.push(id + ': kein freier Platz für die Leitung. Teil in EasyEDA verschieben.');
  }
}
for (const key of A.disconnect ?? []) { const l = pinsOf(key); if (!l.length) out.problems.push(key + ': diesen Pin gibt es nicht'); for (const [s, p, q] of l) { if (!netAt(s, q)) continue; await go(p.page); if (await cut(s, q, p.id)) out.problems.push(key + ': hängt mit anderen Pins an einer Leitung'); } }
for (const key of A.unused ?? []) { const l = pinsOf(key); if (!l.length) out.problems.push(key + ': diesen Pin gibt es nicht'); for (const [s, p, q] of l) { if (netAt(s, q)) { out.problems.push(key + ': ist angeschlossen, nicht als frei gekennzeichnet'); continue; } if (q.nc) continue; await go(p.page); q.raw.setState_NoConnected(true); await q.raw.done(); q.nc = true; } }
for (const u of touched) { await show(u, 'Das Schaltplanblatt'); await eda.sch_Document.save(); }
const want = new Set([...out.placed, ...(A.show ?? [])]);
for (const s of S.values()) for (const p of s.parts) if (want.has(p.ref) || A.all) out.parts.push({ ref: p.ref, value: p.value, lcsc: p.lcsc, pins: p.pins.map(q => [q.num, q.name, netAt(s, q)?.net ?? (q.nc ? '(frei)' : '')]) });
out.erc = await erc(); return out;`

/** Lage der Teile, Lagen und Umriss; save = vorher sichern, damit die Dateien dem Editor entsprechen */
export const STATE = PCB + String.raw`
if (A.save && !(await eda.pcb_Document.save())) throw new Error('EasyEDA hat nicht gespeichert.');
const ids = []; for (const api of [eda.pcb_PrimitivePolyline, eda.pcb_PrimitiveLine, eda.pcb_PrimitiveArc]) for (const x of await api.getAll()) if (g(x, 'Layer') === 11) ids.push(g(x, 'PrimitiveId'));
const b = ids.length ? await eda.pcb_Primitive.getPrimitivesBBox(ids) : null;
return { ...(await state()), edge: b ? [b.minX + ox, b.minY + oy, b.maxX + ox, b.maxY + oy] : null };`

export const LAYERS = PCB + String.raw`
if (!(await eda.pcb_Layer.setTheNumberOfCopperLayers(A.n))) throw new Error('Die Lagenzahl ließ sich nicht ändern.');
await pause(300); await eda.pcb_Document.save(); return true;`

/** Platine einrichten: Schaltplan übernehmen, Umriss, Teile setzen, Flächen, verlegen */
export const BOARD = PCB + String.raw`
const out = {};
if (A.clear) out.cleared = await wipe(A.clear === true ? null : A.clear);
if (A.sync) { if (!(await eda.pcb_Document.importChanges(undefined, true))) throw new Error('EasyEDA hat den Schaltplan nicht übernommen.'); await pause(300); }
if (A.outline) { for (const api of [eda.pcb_PrimitivePolyline, eda.pcb_PrimitiveLine, eda.pcb_PrimitiveArc]) { const ids = (await api.getAll()).filter(x => g(x, 'Layer') === 11).map(x => g(x, 'PrimitiveId')); if (ids.length) await api.delete(ids); }
  const r = A.outline; if (!(await eda.pcb_PrimitivePolyline.create('', 11, P.createPolygon(r.poly ? shift(r.poly) : ['R', r.x - ox, r.y - oy, r.w, r.h, 0, r.r ?? 0]), 10, false))) throw new Error('Der Umriss ließ sich nicht anlegen.'); }
if (A.place?.length) out.place = await put(A.place);
if (A.keepouts) { const mine = (await eda.pcb_PrimitiveRegion.getAll()).filter(r => /^BoardLab/.test(g(r, 'RegionName') ?? '')).map(r => g(r, 'PrimitiveId')); if (mine.length) await eda.pcb_PrimitiveRegion.delete(mine);
  for (const [i, k] of A.keepouts.entries()) { const [x0, y0, x1, y1] = k.box; if (!(await eda.pcb_PrimitiveRegion.create(k.layer, P.createPolygon([x0 - ox, y0 - oy, 'L', x1 - ox, y0 - oy, x1 - ox, y1 - oy, x0 - ox, y1 - oy, x0 - ox, y0 - oy]), k.rules, 'BoardLab ' + (i + 1), 5, false))) throw new Error('Die Sperrfläche ließ sich nicht anlegen.'); } }
if (A.holes) { const mine = (await eda.pcb_PrimitivePad.getAll()).filter(q => /^BL\d+$/.test(String(g(q, 'PadNumber') ?? ''))).map(q => g(q, 'PrimitiveId')); if (mine.length) await eda.pcb_PrimitivePad.delete(mine);
  for (const [i, [x, y, d]] of A.holes.entries()) if (!(await eda.pcb_PrimitivePad.create(12, 'BL' + (i + 1), x - ox, y - oy, 0, ['ELLIPSE', d, d], '', ['ROUND', d], 0, 0, 0, false, 0))) throw new Error('Das Loch ließ sich nicht anlegen.'); }
if (A.texts) { const key = t => [t[0], t[1], Math.round(t[2] / 4), Math.round(t[3] / 4)].join('|'), now = A.texts.map(t => [t[0], t[4] ? 4 : 3, t[1], t[2]]), gone = new Set([...(A.oldTexts ?? []), ...now].map(key));
  const old = (await eda.pcb_PrimitiveString.getAll()).filter(t => gone.has(key([g(t, 'Text'), g(t, 'Layer'), g(t, 'X') + ox, g(t, 'Y') + oy]))).map(t => g(t, 'PrimitiveId')); if (old.length) await eda.pcb_PrimitiveString.delete(old);
  for (const [t, x, y, h, back, rot] of A.texts) if (!(await eda.pcb_PrimitiveString.create(back ? 4 : 3, x - ox, y - oy, t, 'default', h, Math.max(6, h * 0.15), 5, rot, false, 0, back, false))) throw new Error('Der Text „' + t + '" ließ sich nicht anlegen.'); }
if (A.pours?.length) out.poured = await flood(A.pours);
if (A.route) {
  const r = A.route, job = await eda.pcb_Document.startAutoRouting({ optimization: EPCB_AutoRoutingOptimization.ULTRA_FAST, existingPrimitiveMode: r.keep ? EPCB_AutoRoutingExistingPrimitiveMode.KEEP : EPCB_AutoRoutingExistingPrimitiveMode.REMOVE, engineConfig: r.config });
  let s; const t0 = Date.now(); while (Date.now() - t0 < A.routeMs) { await pause(400); s = await eda.pcb_Document.getAutoJobStatus(job.jobId); if (!/run|pend|queue|wait/i.test(s.state ?? '')) break; }
  if (/run|pend|queue|wait/i.test(s?.state ?? 'run')) { await eda.pcb_Document.cancelAutoJob(job.jobId); s = { ...s, state: 'abgebrochen' }; }
  out.routing = { state: s.state, seconds: Math.round((Date.now() - t0) / 100) / 10, ...(s.error ? { error: String(s.error.message ?? s.error).slice(0, 300) } : {}) };
}
out.rebuilt = await rebuild(); await eda.pcb_Document.save(); return { ...out, ...(await state()) };`

/** Anordnung, Leiterbahnen, Vias und Flächen von BoardLab übernehmen. Alles in einem Rückgängig-Schritt. */
export const PUSH = PCB + String.raw`
const grouped = await Promise.resolve(eda.pcb_Document.beginCommandGroup?.('BoardLab')).then(r => r?.groupId, () => undefined);
let r; try {
  const place = await put(A.parts ?? []); let gone = 0, made = 0;
  if (A.copper) { gone = await wipe();
    for (const t of A.lines) { if (!(await eda.pcb_PrimitiveLine.create(t[0], t[1], t[2] - ox, t[3] - oy, t[4] - ox, t[5] - oy, t[6], false))) throw new Error('Eine Leiterbahn von ' + t[0] + ' ließ sich nicht anlegen.'); made++; }
    for (const v of A.vias) { if (!(await eda.pcb_PrimitiveVia.create(v[0], v[1] - ox, v[2] - oy, v[4], v[3]))) throw new Error('Ein Via von ' + v[0] + ' ließ sich nicht anlegen.'); made++; } }
  if (A.pours?.length) await flood(A.pours);
  r = { place, removed: gone, created: made };
  if (grouped) await eda.pcb_Document.commitCommandGroup(grouped);
} catch (e) { if (grouped) await eda.pcb_Document.rollbackCommandGroup?.(grouped); throw e; }
r.rebuilt = await rebuild(); if (!(await eda.pcb_Document.save())) throw new Error('EasyEDA hat nicht gespeichert.');
const s = await state(); return { ...r, tracks: s.tracks, vias: s.vias };`

/** Alles speichern und beide Prüfungen von EasyEDA laufen lassen */
export const CHECK = SCH + String.raw`
const r = { erc: null, drc: null, notes: [] };
for (const p of await pages()) { await show(p.uuid, 'Das Schaltplanblatt'); if (!(await eda.sch_Document.save())) r.notes.push('Der Schaltplan ließ sich nicht speichern.'); }
try { r.erc = await erc(); } catch (e) { r.notes.push('Schaltplanprüfung: ' + e.message); }
if (B.pcb) { await show(B.pcb.uuid, 'Die Platine'); if (!(await eda.pcb_Document.save())) r.notes.push('Die Platine ließ sich nicht speichern.');
  // Ohne frisch gerechnete Luftlinien meldet EasyEDA nach Änderungen Leiterbahnen an Vias fälschlich als nicht verbunden
  try { await eda.pcb_Document.startCalculatingRatline?.(); await pause(1000); const l = [], walk = n => { if (n?.explanation || n?.errData) { const q = n.explanation?.param ?? {}; l.push({ type: n.errorObjType ?? n.errorType ?? '', rule: n.errorType ?? '', a: n.obj1?.suffix ? n.obj1.typeName + ' ' + n.obj1.suffix : '', b: n.obj2?.suffix ? n.obj2.typeName + ' ' + n.obj2.suffix : '', is: q.minDistance ?? '', min: q.shouldBe ?? '', layer: n.layer ?? '', x: n.pos?.x, y: n.pos?.y }); } for (const c of n?.list ?? []) walk(c); };
    const d = await eda.pcb_Drc.check(true, false, true); for (const n of Array.isArray(d) ? d : []) walk(n); r.drcTotal = l.length; r.drc = l.slice(0, 300); } catch (e) { r.notes.push('Platinenprüfung: ' + e.message); } }
return r;`
