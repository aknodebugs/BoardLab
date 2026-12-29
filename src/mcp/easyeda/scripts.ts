// Code, der im Editor von EasyEDA Pro läuft (Easy.invoke). Schaltplan: Einheit 10 mil, y nach oben; Platine: mil, y nach oben, Winkel
// gegen den Uhrzeigersinn. Alle Angaben kommen als __CLI__.args; umgerechnet wird vorher (core/easyeda/wechsel.ts).
const HEAD = String.raw`
const A = __CLI__.args ?? {}, g = (o, k) => o['getState_' + k]?.();
const pause = ms => new Promise(r => setTimeout(r, ms));
const show = async (u, what) => { const t = await eda.dmt_EditorControl.openDocument(u); if (!t) throw new Error(what + ' ließ sich in EasyEDA nicht öffnen.'); if (!(await eda.dmt_EditorControl.waitForDocumentReady(t, 20000).catch(() => false))) throw new Error(what + ' wird in EasyEDA nicht fertig geladen. EasyEDA einmal ganz beenden, neu starten und das Projekt wieder öffnen. An der Datei liegt es meist nicht: Eine Kopie des Projektordners geht dann oft sofort auf.'); await eda.dmt_EditorControl.activateDocument(t); return t; };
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
// Stehen bleibt, was BoardLab nicht wieder anlegen kann oder der Nutzer festgesetzt hat: Gesperrtes, Vias zwischen Innenlagen (ViaType 1)
// und Vias einer Bauform (Wärmevias unter einem Kühlpad; ihre Kennung ist die des Bauteils mit angehängter Nummer)
const why = t => g(t, 'PrimitiveLock') ? 'locked' : g(t, 'ViaType') === 1 || g(t, 'DesignRuleBlindViaName') ? 'blind_vias' : /^[0-9a-f]{16}e\d+$/.test(g(t, 'PrimitiveId')) ? 'part_vias' : '';
const wipe = async nets => { let n = 0; const kept = {}, stay = []; for (const api of [eda.pcb_PrimitiveLine, eda.pcb_PrimitiveArc, eda.pcb_PrimitiveVia]) { const all = (await copper(api)).filter(t => !nets || nets.includes(g(t, 'Net'))), ids = [];
    for (const t of all) { const k = why(t); if (k) { kept[k] = (kept[k] ?? 0) + 1; stay.push(t); } else ids.push(g(t, 'PrimitiveId')); }
    if (ids.length) { await api.delete(ids); n += ids.length; } } return { n, kept, stay }; };
const gone = w => ({ cleared: w.n, ...(Object.keys(w.kept).length ? { kept: w.kept } : {}) });
/** Liegt das Stück schon auf stehen gebliebenem Kupfer desselben Netzes? Sonst läge es danach doppelt da */
const offLine = (x, y, t) => { const a = g(t, 'StartX') + ox, b = g(t, 'StartY') + oy, c = g(t, 'EndX') + ox - a, d = g(t, 'EndY') + oy - b, k = Math.max(0, Math.min(1, ((x - a) * c + (y - b) * d) / (c * c + d * d || 1))); return Math.hypot(x - a - c * k, y - b - d * k); };
const lies = (l, stay) => stay.some(t => g(t, 'StartX') !== undefined && g(t, 'ArcAngle') === undefined && g(t, 'Net') === l[0] && g(t, 'Layer') === l[1] && offLine(l[2], l[3], t) < 0.5 && offLine(l[4], l[5], t) < 0.5);
const sits = (v, stay) => stay.some(t => g(t, 'X') !== undefined && Math.hypot(g(t, 'X') + ox - v[1], g(t, 'Y') + oy - v[2]) < 0.5);
/** Mehrere Schritte als ein Rückgängig-Schritt; schlägt einer fehl, ist nichts davon geschehen */
const asOne = async run => { const id = await Promise.resolve(eda.pcb_Document.beginCommandGroup?.('BoardLab')).then(r => r?.groupId, () => undefined); try { const r = await run(); if (id) await eda.pcb_Document.commitCommandGroup(id); return r; } catch (e) { if (id) await eda.pcb_Document.rollbackCommandGroup?.(id); throw e; } };
const put = async list => { const all = new Map((await comps()).map(c => [g(c, 'Designator'), c])), miss = [], locked = []; let n = 0;
  for (const p of list) { const c = all.get(p.ref); if (!c) { miss.push(p.ref); continue; }
    const same = Math.abs(g(c, 'X') - p.x + ox) < 0.05 && Math.abs(g(c, 'Y') - p.y + oy) < 0.05 && Math.abs(((g(c, 'Rotation') - (p.rot ?? g(c, 'Rotation'))) % 360 + 540) % 360 - 180) < 0.01 && (!p.layer || g(c, 'Layer') === p.layer);
    if (same) continue; if (g(c, 'PrimitiveLock')) { locked.push(p.ref); continue; }
    await eda.pcb_PrimitiveComponent.modify(g(c, 'PrimitiveId'), { x: p.x - ox, y: p.y - oy, ...(p.rot === undefined ? {} : { rotation: p.rot }), ...(p.layer ? { layer: p.layer } : {}) }); n++; }
  return { moved: n, missing: miss, locked }; };
const shift = l => l.map((v, i) => typeof v !== 'number' ? v : (i < 3 ? i % 2 === 0 : i % 2 === 1) ? v - ox : v - oy);
const flood = async list => { const old = await eda.pcb_PrimitivePour.getAll(); let n = 0;
  // Ersetzt wird nur die eigene Fläche (Name aus Netz und Lage), nicht eine vom Nutzer gezeichnete desselben Netzes
  for (const p of list) { const ids = old.filter(o => g(o, 'Net') === p.net && g(o, 'Layer') === p.layer && !g(o, 'PrimitiveLock') && [p.net + ' ' + p.layer, undefined].includes(g(o, 'PourName'))).map(o => g(o, 'PrimitiveId')); if (ids.length) await eda.pcb_PrimitivePour.delete(ids);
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
const one = async (c, page) => { const id = g(c, 'PrimitiveId'), b = await eda.sch_Primitive.getPrimitivesBBox([id]);
    const pins = (await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(id)).map(p => ({ num: String(g(p, 'PinNumber')), name: String(g(p, 'PinName') ?? ''), x: g(p, 'X'), y: g(p, 'Y'), rot: ((g(p, 'Rotation') % 360) + 360) % 360, nc: !!g(p, 'NoConnected'), raw: p }));
    return { page, id, ref: g(c, 'Designator'), value: g(c, 'OtherProperty')?.Value ?? '', lcsc: g(c, 'SupplierId') ?? '', box: b ? [b.minX, b.minY, b.maxX, b.maxY] : [g(c, 'X') - 40, g(c, 'Y') - 40, g(c, 'X') + 40, g(c, 'Y') + 40], pins }; };
const read = async page => { const parts = [], all = await eda.sch_PrimitiveComponent.getAll();
  for (const c of all) if (g(c, 'ComponentType') === 'part') parts.push(await one(c, page));
  const wires = (await eda.sch_PrimitiveWire.getAll()).map(w => ({ id: g(w, 'PrimitiveId'), net: g(w, 'Net') ?? '', segs: segs(w) }));
  const sheet = all.find(c => g(c, 'ComponentType') === 'sheet'), s = sheet ? await eda.sch_Primitive.getPrimitivesBBox([g(sheet, 'PrimitiveId')]) : null;
  return { parts, wires, sheet: s ? [s.minX, s.minY, s.maxX, s.maxY] : [0, 0, 1170, 825] }; };
const pages = async () => (await eda.dmt_Schematic.getAllSchematicPagesInfo()).filter(p => p.parentSchematicUuid === B.schematic.uuid);
const dir = r => r === 180 ? [-1, 0] : r === 90 ? [0, 1] : r === 270 ? [0, -1] : [1, 0];
const netAt = (S, p) => S.wires.find(w => w.segs.some(s => on(p.x, p.y, s)));
const erc = async () => { await eda.sch_Document.waitForAllDocsConsistent?.(); const r = await eda.sch_Drc.check(true, false, true); return (Array.isArray(r) ? r : []).slice(0, 501).map(d => ({ rule: d.rule, type: d.type, net: d.net ?? '', items: (d.primitives ?? []).slice(0, 60).map(p => (p.designator ? p.designator + '.' : '') + (p.name ?? '')) })); };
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
const out = { removed: [], placed: [], already: [], left_parts: [], left_pins: 0, connected: 0, unchanged: 0, renamed: [], problems: [], open_pins: [], parts: [] };
// Viele Programme warten auf ein Werkzeug nur eine Minute: Vorher aufhören und sagen, was noch fehlt. Derselbe Aufruf macht dort weiter
const T0 = Date.now(), late = () => A.budget > 0 && Date.now() - T0 > A.budget;
const S = new Map(); for (const p of await pages()) { await show(p.uuid, 'Das Schaltplanblatt'); S.set(p.uuid, await read(p.uuid)); }
if (!S.size) throw new Error('Der Schaltplan hat kein Blatt.');
const find = ref => { const l = []; for (const s of S.values()) for (const p of s.parts) if (p.ref === ref) l.push([s, p]); return l; };
const touched = new Set();
// Zuerst alles prüfen, was scheitern kann, dann erst löschen: unbekannte Teilenummern
const dev = new Map(), fresh = (A.parts ?? []).filter(q => { const l = find(q.ref); if (!l.length || (A.remove ?? []).includes(q.ref)) return true; if (l[0][1].lcsc === q.lcsc) out.already.push(q.ref); else out.problems.push(q.ref + ': gibt es schon (' + (l[0][1].lcsc || 'ohne LCSC-Nummer') + '), nicht noch einmal gesetzt'); return false; });
if (fresh.length) {
  const codes = [...new Set(fresh.map(p => p.lcsc))], got = await eda.lib_Device.getByLcscIds(codes), all = Array.isArray(got) ? got : Object.values(got ?? {}).flat();
  // Ohne eigene Nummer zählt der Platz in der Liste nur, wenn die Antwort zu jeder Nummer genau einen Eintrag hat
  all.forEach((d, i) => { const k = d?.supplierId ?? d?.property?.supplierId ?? (Array.isArray(got) && got.length === codes.length ? codes[i] : undefined); if (d && k) dev.set(k, d); });
  const unknown = codes.filter(c => !dev.get(c)); if (unknown.length) throw new Error('Diese LCSC-Nummern kennt die Bibliothek von EasyEDA nicht: ' + unknown.join(', ') + '. Nichts geändert.');
}
/** Leitungen an diesem Pin, und die erste davon, an der noch ein anderer Pin hängt */
const wiresAt = (s, pin) => s.wires.filter(w => w.segs.some(q => on(pin.x, pin.y, q)));
const shared = (s, pin, id) => wiresAt(s, pin).find(w => s.parts.some(p => p.pins.some(q => !(p.id === id && q === pin) && w.segs.some(z => on(q.x, q.y, z)))));
const cut = async (s, pin, id) => { const stuck = shared(s, pin, id); if (stuck) return stuck; for (const w of wiresAt(s, pin)) { await eda.sch_PrimitiveWire.delete(w.id); s.wires.splice(s.wires.indexOf(w), 1); } return null; };
for (const ref of A.remove ?? []) { const l = find(ref); if (!l.length) { out.problems.push(ref + ': nicht im Schaltplan'); continue; } for (const [s, p] of l) { await show(p.page, 'Das Schaltplanblatt'); touched.add(p.page); for (const q of p.pins) await cut(s, q, p.id); await eda.sch_PrimitiveComponent.delete(p.id); s.parts.splice(s.parts.indexOf(p), 1); } out.removed.push(ref); }
if (fresh.length) {
  let page = [...S.keys()][0]; await show(page, 'Das Schaltplanblatt');
  for (const q of fresh) {
    if (find(q.ref).length) { out.problems.push(q.ref + ': steht zweimal in parts, nur einmal gesetzt'); continue; }
    if (out.placed.length && late()) { out.left_parts.push(q.ref); continue; }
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
    if (!c) throw new Error(q.ref + ' ließ sich nicht setzen.');
    await eda.sch_PrimitiveComponent.modify(g(c, 'PrimitiveId'), { designator: q.ref }); touched.add(home);
    // nur das neue Teil dazunehmen: Das ganze Blatt neu zu lesen kostete je Teil rund eine Sekunde
    S.get(home).parts.push({ ...await one(c, home), ref: q.ref, lcsc: q.lcsc }); out.placed.push(q.ref);
  }
}
/** "U1.3", "U1.VOUT", mehrere Nummern "U1.41,40,1" und die Schreibweise aus pins ("U1.41,40,1 GND"). Was es nicht gibt, steht in problems */
const pinsOf = key => { const i = key.indexOf('.'), ref = key.slice(0, i), pin = key.slice(i + 1).trim(), all = find(ref), none = t => out.problems.push(ref + '.' + t + ': diesen Pin gibt es nicht');
  const hit = t => { const by = f => all.flatMap(([s, p]) => p.pins.filter(f).map(q => [s, p, q])), l = by(q => q.num === t); return l.length ? l : by(q => q.name.toLowerCase() === t.toLowerCase()); };
  let l = hit(pin); if (l.length) return l;
  const head = pin.split(' ')[0]; if (head !== pin) l = hit(head).filter(([, , q]) => q.num === head && q.name.toLowerCase() === pin.slice(head.length).trim().toLowerCase()); if (l.length) return l;
  if (!head.includes(',')) { none(pin); return []; }
  for (const t of head.split(',').filter(Boolean)) { const m = hit(t); if (!m.length) none(t); l.push(...m); } return l; };
let cur = null; const go = async page => { if (cur !== page) { await show(page, 'Das Schaltplanblatt'); cur = page; } touched.add(page); };
const wired = new Set();
for (const [net, list] of Object.entries(out.left_parts.length ? {} : A.nets ?? {})) for (const key of list) {
  for (const [s, p, q] of pinsOf(key)) {
    const has = netAt(s, q), id = p.ref + '.' + q.num; wired.add(p); if (has?.net === net) { out.unchanged++; continue; }
    if (out.connected && late()) { out.left_pins++; continue; }
    await go(p.page);
    const stuck = has && shared(s, q, p.id); if (stuck) { out.problems.push(id + ': hängt mit anderen Pins an einer Leitung „' + stuck.net + '". In EasyEDA umhängen.'); continue; }
    // Der Netzname beginnt in der Mitte der Leitung und läuft nach rechts bzw. oben. Links und unten am Teil liefe er sonst auf die Pinnummer: dort die Leitung so lang, dass er davor endet
    // Der neue Platz muss feststehen, bevor die alte Leitung weg ist
    const old = has ? wiresAt(s, q) : [], [dx, dy] = dir(q.rot), room = dx < 0 || dy < 0 ? Math.min(80, Math.ceil((10 * net.length + Math.max(0, 9 * q.num.length - 20) + 2) / 5) * 5) : 0, most = Math.max(STUB, room), free = [...new Set([most, 60, 40, 30, STUB, 15, 10, 5])].filter(n => n <= most).map(len => [q.x, q.y, q.x + dx * len, q.y + dy * len]).filter(z => !s.wires.some(w => !old.includes(w) && w.segs.some(t => cross(z, t))) && !s.parts.some(o => o.pins.some(t => t !== q && on(t.x, t.y, z))));
    if (!free.length) { out.problems.push(id + ': kein freier Platz für die Leitung. Teil in EasyEDA verschieben.' + (has ? ' Der Pin hängt weiter an „' + has.net + '".' : '')); continue; }
    if (has) await cut(s, q, p.id);
    let w = null, z; for (z of free) { w = await eda.sch_PrimitiveWire.create(z, net); if (w) break; }
    if (!w) { for (const o of old) for (const t of o.segs) { const b = await eda.sch_PrimitiveWire.create(t, o.net); if (b) s.wires.push({ id: g(b, 'PrimitiveId'), net: o.net, segs: [t] }); } out.problems.push(id + ': EasyEDA hat die Leitung nicht angelegt.' + (has ? ' Die alte an „' + has.net + '" ist wiederhergestellt.' : '')); continue; }
    if (q.nc) { q.raw.setState_NoConnected(false); await q.raw.done(); q.nc = false; }
    s.wires.push({ id: g(w, 'PrimitiveId'), net, segs: [z] }); out.connected++; if (has) out.renamed.push(id + ': ' + has.net + ' → ' + net);
  }
}
// Trägt ein Bauteil denselben Anschluss mehrfach (GND an 1, 40 und 41) und hängt nur ein Teil davon am Netz, fällt das sonst erst auf der Platine auf
if (!out.left_pins) for (const p of wired) { const s = S.get(p.page), by = new Map(); for (const q of p.pins) if (q.name && q.name !== q.num && !/^(n\.?c\.?|dnc)$/i.test(q.name)) by.set(q.name, [...(by.get(q.name) ?? []), q]);
  for (const [name, l] of by) { const open = l.filter(q => !q.nc && !netAt(s, q)), at = l.find(q => netAt(s, q)); if (at && open.length) out.open_pins.push(p.ref + ': ' + name + ' an Pin ' + open.map(q => q.num).join(', ') + ' ist offen, Pin ' + at.num + ' hängt an ' + (netAt(s, at).net || 'einer Leitung ohne Namen')); } }
for (const key of A.disconnect ?? []) for (const [s, p, q] of pinsOf(key)) { if (!netAt(s, q)) continue; await go(p.page); if (await cut(s, q, p.id)) out.problems.push(p.ref + '.' + q.num + ': hängt mit anderen Pins an einer Leitung'); }
for (const key of out.left_parts.length ? [] : A.unused ?? []) for (const [s, p, q] of pinsOf(key)) { if (netAt(s, q)) { out.problems.push(p.ref + '.' + q.num + ': ist angeschlossen, nicht als frei gekennzeichnet'); continue; } if (q.nc) continue; await go(p.page); q.raw.setState_NoConnected(true); await q.raw.done(); q.nc = true; }
for (const u of touched) { await show(u, 'Das Schaltplanblatt'); await eda.sch_Document.save(); }
const want = new Set([...out.placed, ...(A.show ?? [])]);
for (const s of S.values()) for (const p of s.parts) if (want.has(p.ref) || A.all) out.parts.push({ ref: p.ref, value: p.value, lcsc: p.lcsc, pins: p.pins.map(q => [q.num, q.name, netAt(s, q)?.net ?? (q.nc ? '(frei)' : '')]) });
out.erc = out.left_parts.length || out.left_pins ? null : await erc(); out.seconds = Math.round((Date.now() - T0) / 1000); return out;`

/** Lage der Teile, Lagen und Umriss; save = vorher sichern, damit die Dateien dem Editor entsprechen */
export const STATE = PCB + String.raw`
if (A.save && !(await eda.pcb_Document.save())) throw new Error('EasyEDA hat nicht gespeichert.');
const ids = []; for (const api of [eda.pcb_PrimitivePolyline, eda.pcb_PrimitiveLine, eda.pcb_PrimitiveArc]) for (const x of await api.getAll()) if (g(x, 'Layer') === 11) ids.push(g(x, 'PrimitiveId'));
const b = ids.length ? await eda.pcb_Primitive.getPrimitivesBBox(ids) : null;
return { ...(await state()), edge: b ? [b.minX + ox, b.minY + oy, b.maxX + ox, b.maxY + oy] : null };`

export const LAYERS = PCB + String.raw`
if (!(await eda.pcb_Layer.setTheNumberOfCopperLayers(A.n))) throw new Error('Die Lagenzahl ließ sich nicht ändern.');
await pause(300); await eda.pcb_Document.save(); return true;`

/** Platine einrichten: Schaltplan übernehmen, Umriss, Teile setzen, Flächen */
export const BOARD = PCB + String.raw`
const out = {};
const nets = A.clear === true ? null : A.clear;
// Das Übernehmen des Schaltplans bildet in EasyEDA einen eigenen Schritt: Scheitert es, kommt das Gelöschte zurück
if (A.clear && A.sync) Object.assign(out, gone(await asOne(() => wipe(nets))));
if (A.sync) { let ok = false, err; try { ok = await eda.pcb_Document.importChanges(undefined, true); } catch (e) { err = e; } if (!ok) { if (out.cleared) await eda.pcb_Document.undoLastCommandGroup?.(); throw err ?? new Error('EasyEDA hat den Schaltplan nicht übernommen.'); } await pause(300); }
await asOne(async () => {
if (A.clear && !A.sync) Object.assign(out, gone(await wipe(nets)));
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
});
out.rebuilt = await rebuild(); await eda.pcb_Document.save(); return { ...out, ...(await state()) };`

/** Anordnung, Leiterbahnen, Vias und Flächen von BoardLab übernehmen. Alles in einem Rückgängig-Schritt. */
export const PUSH = PCB + String.raw`
const r = await asOne(async () => {
  const place = await put(A.parts ?? []); let w = null, made = 0;
  if (A.copper) { w = await wipe();
    for (const t of A.lines) { if (lies(t, w.stay)) continue; if (!(await eda.pcb_PrimitiveLine.create(t[0], t[1], t[2] - ox, t[3] - oy, t[4] - ox, t[5] - oy, t[6], false))) throw new Error('Eine Leiterbahn von ' + t[0] + ' ließ sich nicht anlegen.'); made++; }
    for (const v of A.vias) { if (sits(v, w.stay)) continue; if (!(await eda.pcb_PrimitiveVia.create(v[0], v[1] - ox, v[2] - oy, v[4], v[3]))) throw new Error('Ein Via von ' + v[0] + ' ließ sich nicht anlegen.'); made++; } }
  if (A.pours?.length) await flood(A.pours);
  return { place, removed: w?.n ?? 0, created: made, ...(w && Object.keys(w.kept).length ? { kept: w.kept } : {}) }; });
r.rebuilt = await rebuild(); if (!(await eda.pcb_Document.save())) throw new Error('EasyEDA hat nicht gespeichert.');
const s = await state(); return { ...r, tracks: s.tracks, vias: s.vias };`

/** Einzelne Bahnen und Vias entfernen (cut) und zeichnen, sonst bleibt alles stehen. Gesperrtes wird nicht entfernt, sondern genannt. */
export const DRAW = PCB + String.raw`
const near = (a, b) => Math.abs(a - b) < 0.4, ends = t => [g(t, 'StartX') + ox, g(t, 'StartY') + oy, g(t, 'EndX') + ox, g(t, 'EndY') + oy];
// miss: Gesuchtes, das hier nicht liegt. Dann hat sich die Platine seit dem Lesen geändert, und Neues käme zum Alten dazu
const miss = [], find = (all, want, hit) => { const out = new Set(); for (const c of want) { const l = all.filter(t => g(t, 'Net') === c[0] && hit(t, c)); if (!l.length) miss.push(c[0]); for (const t of l) out.add(t); } return [...out]; };
const same = (t, c) => g(t, 'Layer') === c[1] && (e => near(e[0], c[2]) && near(e[1], c[3]) && near(e[2], c[4]) && near(e[3], c[5]) || near(e[0], c[4]) && near(e[1], c[5]) && near(e[2], c[2]) && near(e[3], c[3]))(ends(t));
const lines = find(await copper(eda.pcb_PrimitiveLine), A.cut.lines, same), arcs = A.cut.arcs?.length ? find(await copper(eda.pcb_PrimitiveArc), A.cut.arcs, same) : [];
// Ein Ring aus zwei Halbkreisen: Beide haben dieselben Enden, und nur einer ist gemeint
if (arcs.length > (A.cut.arcs?.length ?? 0)) { if (A.skip) return { locked: [...new Set(arcs.map(t => g(t, 'Net')))], missing: [] }; throw new Error('Zwei Bögen von ' + g(arcs[0], 'Net') + ' haben dieselben Enden, BoardLab kann sie nicht unterscheiden. Nichts geändert. Beide zusammen entfernen oder den einen in EasyEDA löschen.'); }
const vias = find(await eda.pcb_PrimitiveVia.getAll(), A.cut.vias, (t, c) => near(g(t, 'X') + ox, c[1]) && near(g(t, 'Y') + oy, c[2]));
// Erst nachsehen, dann anfassen: Gesperrtes bleibt, und zu einer gesperrten Bahn entsteht keine zweite daneben
const held = [...lines, ...arcs, ...vias].filter(t => why(t));
if ((held.length || miss.length) && A.skip) return { locked: [...new Set(held.map(t => g(t, 'Net')))], missing: [...new Set(miss)] };
if (miss.length) throw new Error('Kupfer von ' + [...new Set(miss)].join(', ') + ' liegt in EasyEDA nicht mehr so da, wie BoardLab es gelesen hat. Nichts geändert. Zuerst easyeda_check, dann noch einmal.');
if (held.length) throw new Error(held.length + ' der betroffenen Leiterbahnen oder Vias sind in EasyEDA gesperrt oder gehören zu einem Bauteil. Nichts geändert.');
const r = await asOne(async () => {
  let cut = 0, made = 0; const drop = async (api, l) => { const ids = [...new Set(l.map(t => g(t, 'PrimitiveId')))]; if (ids.length) { await api.delete(ids); cut += ids.length; } };
  await drop(eda.pcb_PrimitiveLine, lines); await drop(eda.pcb_PrimitiveArc, arcs); await drop(eda.pcb_PrimitiveVia, vias);
  for (const t of A.lines) { if (!(await eda.pcb_PrimitiveLine.create(t[0], t[1], t[2] - ox, t[3] - oy, t[4] - ox, t[5] - oy, t[6], false))) throw new Error('Eine Leiterbahn von ' + t[0] + ' ließ sich nicht anlegen.'); made++; }
  for (const v of A.vias) { if (!(await eda.pcb_PrimitiveVia.create(v[0], v[1] - ox, v[2] - oy, v[4], v[3]))) throw new Error('Ein Via von ' + v[0] + ' ließ sich nicht anlegen.'); made++; }
  return { cut, made }; });
await rebuild(); if (!(await eda.pcb_Document.save())) throw new Error('EasyEDA hat nicht gespeichert.');
const s = await state(); return { ...r, tracks: s.tracks, vias: s.vias };`

/**
 * Autorouter von EasyEDA starten (A.start) oder auf den laufenden Auftrag warten (A.job), höchstens A.wait ms. Benutzt wird die gründliche
 * Stufe: Die schnelle (ULTRA_FAST) legte an Steckern mit engem Raster Kurzschlüsse. Paare kennt der Router nur, wenn sie in EasyEDA angemeldet sind.
 */
export const ROUTE = PCB + String.raw`
const busy = s => /run|pend|queue|wait/i.test(s?.state ?? ''), mine = [], made = [], ended = []; let job = A.job;
if (A.start) {
  // A.start.own nennt die Paare, die BoardLab selbst angemeldet hat. Alle anderen gehören dem Nutzer, auch bei gleichem Namen: Daran hängen Regeln und Längengruppen, sie bleiben
  const have = await eda.pcb_Drc.getAllDifferentialPairs(), list = Array.isArray(have) ? have : [], of = n => list.find(p => p.positiveNet === n || p.negativeNet === n), both = (p, n) => { const x = of(p); return x && x === of(n) ? x : null; };
  for (const [p, n] of A.start.pairs) {
    if (both(p, n)) continue;
    const other = of(p) ?? of(n); if (other) { mine.push(p + '/' + n + ' (schon im Paar ' + other.name + ')'); continue; }
    if (!(await eda.pcb_Drc.createDifferentialPair(p + '_' + n, p, n))) throw new Error('Das Paar ' + p + '/' + n + ' ließ sich in EasyEDA nicht anmelden.');
    made.push(p + '_' + n);
  }
  if (Array.isArray(have)) for (const n of A.start.own ?? []) if (!made.includes(n) && !list.some(x => x.name === n)) ended.push(n);
  for (const [p, n] of A.start.drop ?? []) { const x = both(p, n); if (!x) continue; if (A.start.own?.includes(x.name)) { if (await eda.pcb_Drc.deleteDifferentialPair(x.name).catch(() => false)) ended.push(x.name); } else mine.push(p + '/' + n + ' (Paar ' + x.name + ')'); }
  // Die schnelle Stufe kennt ignoreNets nicht, sie nimmt ihre Angaben aus engineConfig
  const run = () => eda.pcb_Document.startAutoRouting({ optimization: A.start.fast ? EPCB_AutoRoutingOptimization.ULTRA_FAST : EPCB_AutoRoutingOptimization.COMPLETION, existingPrimitiveMode: EPCB_AutoRoutingExistingPrimitiveMode.KEEP, ...(A.start.fast ? { engineConfig: { skipNets: A.start.ignore, grid: { pitch: 2.5 }, ...(A.start.plane ? { layers: [{ id: A.start.plane.layer, use: 'plane', nets: [A.start.plane.net] }] } : {}) } } : A.start.ignore.length ? { ignoreNets: A.start.ignore } : {}) });
  // Direkt nach dem Öffnen oder Zeichnen lehnt EasyEDA den ersten Versuch manchmal ab
  let r, err; for (let i = 0; i < 3 && !r?.jobId; i++) { if (i) await pause(1500); try { r = await run(); } catch (e) { err = e; } }
  if (!r?.jobId) for (const n of made) await eda.pcb_Drc.deleteDifferentialPair(n).catch(() => false);
  if (!r?.jobId) throw new Error('Der Autorouter von EasyEDA ist nicht angelaufen' + (err?.message ? ' (' + String(err.message).slice(0, 160) + ')' : '') + '. Vielleicht rechnet in EasyEDA schon einer. Umriss, Teile und Flächen sind gesetzt und gespeichert.');
  job = r.jobId;
}
if (A.stop) { await eda.pcb_Document.cancelAutoJob(job); return { job, state: 'abgebrochen' }; }
let s; const t0 = Date.now(); do { s = await eda.pcb_Document.getAutoJobStatus(job).catch(() => undefined); if (!s || !busy(s)) break; await pause(400); } while (Date.now() - t0 < A.wait);
if (!s) return { job, state: 'unbekannt', mine, made, gone: ended };
if (busy(s)) return { job, state: 'läuft', progress: s.progress ?? 0, mine, made, gone: ended };
await rebuild(); await eda.pcb_Document.save();
return { job, state: s.state, mine, made, gone: ended, ...(s.error ? { error: String(s.error.message ?? s.error).slice(0, 300) } : {}) };`

/**
 * Stelle auf der Platine zeigen: hinspringen, heranzoomen, einkreisen. Liest nur und speichert nichts; die Zählung am Ende verrät dem Fenster, ob dort
 * Ungespeichertes liegt. EasyEDA zeichnet nur, solange sein Fenster zu sehen ist (vorher activate), und malt Marken immer dünn und weiß: darum ein Ring aus mehreren Kreisen
 */
export const SHOW = PCB + String.raw`
const tab = await eda.dmt_EditorControl.openDocument(B.pcb.uuid), x = A.x - ox, y = A.y - oy, r = A.r ?? 80, near = Math.max(r * 3, 300); let how = '';
await eda.dmt_EditorControl.removeIndicatorMarkers(tab).catch(() => false);
// zoomToRegion schwenkt in 4.1.128 nur, ohne heranzuzoomen. Der Maßstab von zoomTo hängt vom Fenster ab: einmal messen, dann passend setzen
const seen = await eda.dmt_EditorControl.zoomTo(x, y, 10, tab).catch(() => false);
if (seen) { const now = Math.min(Math.abs(seen.right - seen.left), Math.abs(seen.top - seen.bottom)) * 10, k = now / (near * 2); if (now > 0 && (k > 1.3 || k < 0.75)) await eda.dmt_EditorControl.zoomTo(x, y, Math.max(1, Math.min(100, 10 * k)), tab).catch(() => false); }
try { if (await eda.dmt_EditorControl.generateIndicatorMarkers([0, 1, 2, 3, 4, 5].map(i => ({ type: 'circle', x, y, r: r * (1 + i * 0.02) })), { r: 255, g: 60, b: 60, alpha: 1 }, 4, false, tab)) how = 'kreis'; } catch { /* ältere Fassung: ohne Kreis */ }
const parts = (await comps()).map(c => g(c, 'Designator'));
// Krümel bis 0,1 mil zählt BoardLab nicht mit
const real = (await copper(eda.pcb_PrimitiveLine)).filter(t => Math.hypot(g(t, 'EndX') - g(t, 'StartX'), g(t, 'EndY') - g(t, 'StartY')) > 0.1 + 1e-6);
return { how, parts, tracks: real.length, vias: (await eda.pcb_PrimitiveVia.getAllPrimitiveId()).length };`

/** Alles speichern und beide Prüfungen von EasyEDA laufen lassen */
export const CHECK = SCH + String.raw`
const r = { erc: null, drc: null, notes: [] };
for (const p of await pages()) { await show(p.uuid, 'Das Schaltplanblatt'); if (!(await eda.sch_Document.save())) r.notes.push('Der Schaltplan ließ sich nicht speichern.'); }
try { r.erc = await erc(); if (r.erc.length > 500) { r.erc = r.erc.slice(0, 500); r.notes.push('Mehr als 500 Meldungen im Schaltplan, die übrigen sind nicht ausgewertet.'); } } catch (e) { r.notes.push('Schaltplanprüfung: ' + e.message); }
if (B.pcb) { await show(B.pcb.uuid, 'Die Platine'); if (!(await eda.pcb_Document.save())) r.notes.push('Die Platine ließ sich nicht speichern.');
  // Ohne frisch gerechnete Luftlinien meldet EasyEDA nach Änderungen Leiterbahnen an Vias fälschlich als nicht verbunden
  try { await eda.pcb_Document.startCalculatingRatline?.(); await pause(1000); const l = [], walk = n => { if (n?.explanation || n?.errData) { const q = n.explanation?.param ?? {}; l.push({ type: n.errorObjType ?? n.errorType ?? '', rule: n.errorType ?? '', a: n.obj1?.suffix ? n.obj1.typeName + ' ' + n.obj1.suffix : '', b: n.obj2?.suffix ? n.obj2.typeName + ' ' + n.obj2.suffix : '', is: q.minDistance ?? '', min: q.shouldBe ?? '', layer: n.layer ?? '', x: n.pos?.x, y: n.pos?.y }); } for (const c of n?.list ?? []) walk(c); };
    const d = await eda.pcb_Drc.check(true, false, true); for (const n of Array.isArray(d) ? d : []) walk(n); r.drcTotal = l.length; r.drc = l.slice(0, 300); } catch (e) { r.notes.push('Platinenprüfung: ' + e.message); } }
return r;`
