// Interaktive Stückliste: eine HTML-Datei zum Bestücken von Hand, ohne Internet. Position anklicken, die Stellen leuchten auf der Platine,
// abhaken. Der Stand der Haken bleibt im Browser des Geräts. Die Datei lädt nichts nach und sendet nichts (Content-Security-Policy).
import type { Board, Footprint, Side } from '../model'
import { isPin } from '../model'
import { padOutline } from '../geom'
import { footprintBox } from '../edit/edit'
import { sumOf } from '../review/approvals'
import { pinOne, polarityOf, type PlanInfo } from './assemblyPlan'
import { bomGroups } from './jlc'
import { assemblyKind } from './order'

const n = (v: number) => String(Math.round(v * 1000) / 1000)
const esc = (t: string) => t.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
interface Part { ref: string; side: Side; hint: string }
interface Line { value: string; fp: string; code: string; hand: boolean; parts: Part[] }

/** Worauf beim Aufsetzen zu achten ist; leer = nichts Besonderes */
function hintOf(f: Footprint): string {
  const p = polarityOf(f), pins = f.pads.filter(q => isPin(q)).length
  if (p === 'unknown') return 'Polung nicht aus den Daten zu entnehmen, mit dem Datenblatt prüfen'
  if (p) return p.mark === 'K' ? 'Kathode am roten K' : 'Pluspol am roten +'
  if (pins > 2) return pinOne(f) ? 'Punkt = Anschluss 1' : 'Kein Pad heißt „1“, Lage mit dem Datenblatt vergleichen'
  return ''
}
function drawing(b: Board, side: Side, parts: Footprint[], id: ReadonlyMap<Footprint, number>): string {
  const bb = { ...b.bbox }; for (const f of parts) { const [x0, y0, x1, y1] = footprintBox(f); bb.minX = Math.min(bb.minX, x0); bb.minY = Math.min(bb.minY, y0); bb.maxX = Math.max(bb.maxX, x1); bb.maxY = Math.max(bb.maxY, y1) }
  const X = (x: number) => side === 'top' ? x - bb.minX : bb.maxX - x, Y = (y: number) => y - bb.minY, w = bb.maxX - bb.minX, h = bb.maxY - bb.minY, path = (l: readonly { x: number; y: number }[]) => l.map((p, i) => `${i ? 'L' : 'M'}${n(X(p.x))} ${n(Y(p.y))}`).join('') + 'Z'
  const g = parts.map(f => {
    const [x0, y0, x1, y1] = footprintBox(f), x = Math.min(X(x0), X(x1)), y = Y(Math.min(y0, y1)), bw = Math.abs(x1 - x0), bh = Math.abs(y1 - y0), r = Math.max(0.18, Math.min(0.5, Math.min(bw, bh) * 0.12))
    const p = polarityOf(f), one = pinOne(f), up = bh > bw * 1.4, s = Math.max(0.35, Math.min(2.4, (up ? bw : bh) * 0.62, (up ? bh : bw) / Math.max(2, f.ref.length) * 1.4)), cx = x + bw / 2, cy = y + bh / 2
    const mark = p && p !== 'unknown' ? `<circle class="pol" cx="${n(X(p.pad.at.x))}" cy="${n(Y(p.pad.at.y))}" r="${n(Math.max(r, 0.35))}"/><text class="polt" x="${n(X(p.pad.at.x))}" y="${n(Y(p.pad.at.y) + Math.max(r, 0.35) * 0.55)}" font-size="${n(Math.max(r, 0.35) * 1.5)}">${p.mark}</text>` : one && f.pads.filter(q => isPin(q)).length > 2 ? `<circle class="one" cx="${n(X(one.at.x))}" cy="${n(Y(one.at.y))}" r="${n(r)}"/>` : ''
    return `<g class="t" data-i="${id.get(f)}"><rect x="${n(x)}" y="${n(y)}" width="${n(bw)}" height="${n(bh)}"/><path class="pad" d="${f.pads.filter(q => isPin(q)).map(q => path(padOutline(q))).join('')}"/>${mark}<text class="ref" ${up ? `transform="translate(${n(cx + s * 0.35)} ${n(cy)}) rotate(-90)"` : `x="${n(cx)}" y="${n(cy + s * 0.35)}"`} font-size="${n(s)}">${esc(f.ref)}</text></g>`
  })
  const m = Math.max(1, Math.max(w, h) * 0.02)
  return `<svg data-s="${side}" viewBox="${n(-m)} ${n(-m)} ${n(w + 2 * m)} ${n(h + 2 * m)}" role="img" aria-label="${side === 'top' ? 'Oberseite' : 'Unterseite, von unten gesehen'}"><path class="edge" fill-rule="evenodd" d="${b.outline.map(path).join('')}"/>${g.join('')}</svg>`
}

/** Gibt es etwas zu bestücken? Ohne ein solches Teil entsteht die Seite nicht, etwa wenn alle Bauteile unbestückt bleiben */
export const hasBomPage = (board: Board) => bomGroups(board).some(g => g.parts.some(f => assemblyKind(f) !== 'none'))
/** Seite zum Bestücken; parts = Zahl der Bauteile darauf (0 = es gibt nichts zu bestücken) */
export function bomPage(board: Board, info: PlanInfo): { html: string; parts: number } {
  const id = new Map<Footprint, number>(), all: Footprint[] = [], lines: (Line & { ids: number[] })[] = []
  for (const { line: l, parts } of bomGroups(board)) {
    const fs = parts.filter(f => assemblyKind(f) !== 'none'); if (!fs.length) continue
    for (const f of fs) { id.set(f, all.length); all.push(f) }
    lines.push({ value: l.value, fp: l.footprint, code: l.lcsc || l.mpn || '', hand: fs.some(f => assemblyKind(f) === 'hand'), parts: fs.map(f => ({ ref: f.ref, side: f.side, hint: hintOf(f) })), ids: fs.map(f => id.get(f)!) })
  }
  const sides = (['top', 'bottom'] as const).filter(s => s === 'top' || all.some(f => f.side === s)), key = 'boardlab-bestuecken-' + sumOf([info.project || board.name, info.rev, lines.map(l => [l.value, l.code, l.ids.map(i => [all[i].ref, all[i].side, n(all[i].at.x), n(all[i].at.y), all[i].rot, all[i].lib])])])
  const rows = lines.map((l, i) => `<tr data-l="${i}" tabindex="0"><td><input type="checkbox" aria-label="${esc(l.value)} erledigt"></td><td class="q">${l.parts.length}</td><td><b>${esc(l.value)}</b><small>${esc(l.fp)}${l.code ? ` · ${esc(l.code)}` : ' · ohne Teilenummer'}${l.hand ? ' · von Hand löten' : ''}</small><span class="refs">${l.parts.map((p, k) => `<button data-p="${l.ids[k]}" title="${esc([p.side === 'top' ? 'Oberseite' : 'Unterseite', p.hint].filter(Boolean).join(', '))}">${esc(p.ref)}</button>`).join('')}</span></td></tr>`).join('')
  const data = JSON.stringify({ key, parts: lines.flatMap((l, i) => l.parts.map((p, k) => ({ i: l.ids[k], l: i, s: p.side, r: p.ref, h: p.hint }))) }).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, ' ')
  const title = `${info.project || board.name} · Revision ${info.rev || 'nicht angegeben'}`
  return { parts: all.length, html: `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Bestücken: ${esc(title)}</title><style>${CSS}</style></head><body>
<header><div><h1>${esc(title)}</h1><p>${esc([info.date, info.author, `${all.length} Bauteile, ${lines.length} Positionen`].filter(Boolean).join(' · '))}</p></div>
<div class="prog"><b id="n">0</b> von ${all.length} gesetzt<i><em id="bar"></em></i></div></header>
<main><section class="list"><div class="tools"><input id="find" type="search" placeholder="Wert, Bezeichner oder Nummer suchen" aria-label="Suchen"><label><input type="checkbox" id="todo">Nur offene</label><button id="reset">Alle Haken löschen</button></div>
<table><tbody>${rows}</tbody></table><p id="none" hidden>Nichts gefunden.</p></section>
<section class="view"><div class="tools">${sides.map((s, i) => `<button class="side${i ? '' : ' on'}" data-s="${s}">${s === 'top' ? 'Oberseite' : 'Unterseite (von unten)'}</button>`).join('')}<span id="hint" role="status">Position in der Liste oder Bauteil im Bild anklicken.</span></div>
${sides.map(s => drawing(board, s, all.filter(f => f.side === s), id)).join('')}</section></main>
<footer>Pfeil hoch und runter wechselt die Position, Leertaste hakt ab. Die Haken bleiben in diesem Browser gespeichert. Die Datei braucht kein Internet. Teile, die nicht bestückt werden, fehlen hier.</footer>
<script id="d" type="application/json">${data}</script><script>${JS}</script></body></html>` }
}

const CSS = `:root{color-scheme:light dark;--bg:#f6f7f9;--fg:#1c2230;--dim:#5b6577;--line:#d5dae3;--card:#fff;--hit:#d9480f;--done:#2b8a3e;--pad:#b9c0cc;--box:#e9ecf1}
@media(prefers-color-scheme:dark){:root{--bg:#14171e;--fg:#e8ebf1;--dim:#98a2b5;--line:#2e3542;--card:#1c212b;--hit:#ff8a4c;--done:#51cf66;--pad:#55607a;--box:#262d3a}}
*{box-sizing:border-box}body{margin:0;font:14px/1.4 system-ui,Segoe UI,Arial,sans-serif;background:var(--bg);color:var(--fg);height:100vh;display:flex;flex-direction:column}
header{display:flex;justify-content:space-between;gap:20px;align-items:center;padding:10px 16px;border-bottom:1px solid var(--line)}h1{font-size:17px;margin:0}header p{margin:2px 0 0;color:var(--dim);font-size:12.5px}
.prog{min-width:180px;font-size:13px}.prog i{display:block;height:6px;border-radius:3px;background:var(--line);margin-top:5px;overflow:hidden}.prog em{display:block;height:100%;width:0;background:var(--done)}
main{flex:1;min-height:0;display:grid;grid-template-columns:minmax(300px,2fr) 3fr}.list,.view{min-height:0;overflow:auto;padding:0 12px 12px}.view{border-left:1px solid var(--line);display:flex;flex-direction:column;overflow:hidden}
.tools{position:sticky;top:0;z-index:1;background:var(--bg);display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 0}#find{flex:1;min-width:140px}input[type=search],button{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:5px 9px}button{cursor:pointer}
table{width:100%;border-collapse:collapse}tr{border-top:1px solid var(--line);cursor:pointer}td{padding:7px 6px;vertical-align:top}.q{font-variant-numeric:tabular-nums;color:var(--dim);text-align:right}td small{display:block;color:var(--dim)}tr.on{background:var(--card);box-shadow:inset 3px 0 var(--hit)}tr.ok b{color:var(--done)}tr input{width:18px;height:18px}
.refs{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}.refs button{padding:1px 7px;font-size:12px}.refs button.ok{color:var(--done);border-color:var(--done);text-decoration:line-through}.refs button.on{background:var(--hit);color:#fff;border-color:var(--hit)}
.side.on{border-color:var(--hit);color:var(--hit)}#hint{color:var(--dim)}svg{flex:1;min-height:0;width:100%;display:none}svg.on{display:block}
.edge{fill:var(--card);stroke:var(--fg);stroke-width:.2}.t{cursor:pointer}.t rect{fill:var(--box);stroke:var(--dim);stroke-width:.06}.pad{fill:var(--pad)}.ref{fill:var(--fg);font-weight:700;text-anchor:middle}.one{fill:var(--fg)}.pol{fill:#c00000}.polt{fill:#fff;font-weight:700;text-anchor:middle}
.t.ok rect{stroke:var(--done);stroke-width:.14}.t.ok .ref{fill:var(--done)}.t.on rect{fill:var(--hit);stroke:var(--hit);stroke-width:.4}.t.on .ref{fill:#fff}
footer{padding:8px 16px;border-top:1px solid var(--line);color:var(--dim);font-size:12px}@media(max-width:800px){body{height:auto}main{display:block}.view{border:0;height:60vh}}`

const JS = `(()=>{const D=JSON.parse(document.getElementById('d').textContent),$=s=>document.querySelector(s),A=s=>[...document.querySelectorAll(s)],rows=A('tr[data-l]'),by=rows.map((_,l)=>D.parts.filter(p=>p.l===l));
let done=new Set(),cur=-1,one=-1;try{const l=JSON.parse(localStorage.getItem(D.key)||'[]');if(Array.isArray(l))done=new Set(l.filter(i=>D.parts.some(p=>p.i===i)))}catch(e){}
const keep=()=>{try{localStorage.setItem(D.key,JSON.stringify([...done]))}catch(e){}};
const side=s=>{A('svg').forEach(x=>x.classList.toggle('on',x.dataset.s===s));A('.side').forEach(x=>x.classList.toggle('on',x.dataset.s===s))};
const draw=()=>{const f=$('#find').value.trim().toLowerCase(),t=$('#todo').checked;let seen=0;rows.forEach((r,l)=>{const p=by[l],d=p.filter(x=>done.has(x.i)).length,c=r.querySelector('input');c.checked=d===p.length;c.indeterminate=d>0&&d<p.length;r.classList.toggle('ok',d===p.length);r.classList.toggle('on',l===cur);r.hidden=!!f&&!r.textContent.toLowerCase().includes(f)||t&&d===p.length&&l!==cur;if(!r.hidden)seen++});
const hit=x=>one>=0?x===one:cur>=0&&by[cur].some(p=>p.i===x);A('.t').forEach(g=>{const i=+g.dataset.i;g.classList.toggle('ok',done.has(i));g.classList.toggle('on',hit(i))});A('.refs button').forEach(b=>{const i=+b.dataset.p;b.classList.toggle('ok',done.has(i));b.classList.toggle('on',i===one)});
$('#n').textContent=done.size;$('#bar').style.width=(D.parts.length?100*done.size/D.parts.length:0)+'%';$('#none').hidden=seen>0};
const pick=(l,i)=>{cur=l;one=i===undefined?-1:i;const p=i===undefined?by[l]:by[l].filter(x=>x.i===i),on=$('svg.on'),s=on&&p.some(x=>x.s===on.dataset.s)?on.dataset.s:p[0].s;side(s);const other=p.filter(x=>x.s!==s).length,h=[...new Set(p.map(x=>x.h).filter(Boolean))];$('#hint').textContent=[p.length===1?p[0].r:p.length+' Stellen',...h,other?other+' davon auf der anderen Seite':''].filter(Boolean).join(' · ');draw();rows[l].scrollIntoView({block:'nearest'})};
const set=(l,i)=>{const p=i===undefined?by[l]:by[l].filter(x=>x.i===i),all=p.every(x=>done.has(x.i));p.forEach(x=>all?done.delete(x.i):done.add(x.i));keep();draw()};
rows.forEach((r,l)=>r.addEventListener('click',e=>{if(e.target.matches('input')){e.preventDefault();setTimeout(()=>{pick(l);set(l)})}else if(e.target.dataset.p!==undefined){const i=+e.target.dataset.p;if(one===i)set(l,i);else pick(l,i)}else pick(l)}));
A('.t').forEach(g=>g.addEventListener('click',()=>{const i=+g.dataset.i,l=D.parts.find(p=>p.i===i).l;if(one===i)set(l,i);else{pick(l,i);if(rows[l].hidden){$('#find').value='';pick(l,i)}}}));A('.side').forEach(b=>b.addEventListener('click',()=>side(b.dataset.s)));
$('#find').addEventListener('input',draw);$('#todo').addEventListener('change',draw);$('#reset').addEventListener('click',()=>{if(done.size&&confirm('Alle Haken löschen?')){done.clear();keep();draw()}});
document.addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey)return;const T=e.target,R=T.closest('tr[data-l]');if(T.matches('input[type=search]')||e.key===' '&&T.matches('input,button'))return;const L=R?+R.dataset.l:cur;const v=rows.map((r,l)=>r.hidden?-1:l).filter(l=>l>=0);if(!v.length)return;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();const k=v.indexOf(L),d=e.key==='ArrowDown'?1:-1;const g=v[Math.max(0,Math.min(v.length-1,k<0?0:k+d))];pick(g);rows[g].focus({preventScroll:true})}else if(e.key===' '&&v.includes(L)){e.preventDefault();if(L!==cur)pick(L);one>=0?set(L,one):set(L)}});
side('top');draw()})()`
