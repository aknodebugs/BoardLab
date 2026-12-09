// Erzeugt die Bilder der Hilfe aus der laufenden App: stellt je Bild eine Ansicht her, vermisst die markierten
// Bedienelemente und legt Bild + Maße unter src/renderer/public/help ab. Die Nummern, Rahmen und Pfeile zeichnet
// die Hilfe selbst darüber (HelpView.tsx) – so bleiben die Markierungen scharf und lassen sich ohne neues Bild ändern.
//
// Aufruf:  npm run help:shots      (startet bei Bedarf den Web-Dev-Server auf Port 5183)
const { app, BrowserWindow } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const URL = 'http://localhost:5183/'
const OUT = path.join(__dirname, '..', 'src', 'renderer', 'public', 'help')
// Bilder mit eingezeichneten Nummern für die Anleitung auf GitHub (docs/ANLEITUNG.md, erzeugt von tools/docs.ts)
const DOCS = path.join(__dirname, '..', 'docs', 'img')
const W = 1440, H = 960

// Hilfsfunktionen, die in der Seite laufen
const HELPERS = `
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const shown = e => !!e && e.getClientRects().length > 0;
  const all = (s, root = document) => [...root.querySelectorAll(s)];
  const btn = (text, scope = 'body') => all(scope + ' button').find(b => shown(b) && b.textContent.trim().startsWith(text));
  const click = async (text, scope, ms = 600) => { for (let i = 0; i < 24 && !btn(text, scope); i++) await sleep(250); const b = btn(text, scope); if (!b) throw new Error('Knopf fehlt: ' + text); b.click(); await sleep(ms) };
  const tab = async label => { all('nav.rail button.step').find(b => b.dataset.label === label).click(); await sleep(1200) };
  const setVal = (el, v) => { const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })) };
  const box = els => { els = els.filter(shown); if (!els.length) return null; const rs = els.map(e => e.getBoundingClientRect());
    const x0 = Math.max(0, Math.min(...rs.map(r => r.left))), y0 = Math.max(0, Math.min(...rs.map(r => r.top))), x1 = Math.min(innerWidth, Math.max(...rs.map(r => r.right))), y1 = Math.min(innerHeight, Math.max(...rs.map(r => r.bottom)));
    return x1 > x0 && y1 > y0 ? [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)] : null };
  const q = s => box(all(s));
  /** Abschnitt der Seitenleiste: Überschrift mit diesem Text bis vor die nächste Überschrift */
  const section = (title, scope = 'aside') => { const h = all(scope + ' h3').find(x => x.textContent.startsWith(title)); if (!h) return null; const els = [h]; for (let n = h.nextElementSibling; n && n.tagName !== 'H3'; n = n.nextElementSibling) els.push(n); return box(els) };
  const top = (sel, title) => { const a = document.querySelector(sel); const h = all(sel + ' h3').find(x => x.textContent.startsWith(title)); if (a && h) a.scrollTop = h.offsetTop - 8 };
  const loadDemo = async () => { for (const k of ['boardlab:nets', 'boardlab:calc']) localStorage.removeItem(k); await click('Demo-Platine', 'header', 2500) };   // gemerkte Tafeln (Netzübersicht, Rechner) nicht ins nächste Bild mitnehmen
`

// Je Bild: Ansicht herstellen und die Markierungen (Nummer → Rechteck) zurückgeben
const SHOTS = {
  start: `
    await loadDemo(); await tab('Ansicht'); await sleep(2500);
    return { 1: box(['Öffnen…', 'Neu', 'Demo-Platine', 'Bibliothek'].map(t => btn(t, 'header'))), 2: q('nav.rail .steps'), 3: q('.stage .canvas'), 4: q('main > aside'), 5: box([btn('Hilfe', 'header')]), 6: q('nav.rail .assist') }`,
  schematic: `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar'); await click('In den Schaltplan setzen', 'aside', 2500);
    await click('Baustein', '.viewbar'); await sleep(400);
    await click('Einpassen', '.viewbar', 600);
    document.querySelector('.layoutview aside').scrollTop = 260; await sleep(300);   // Seitenleiste ist länger geworden: Prüfung und Platine müssen beide im Bild stehen
    return { 1: q('.layoutview .viewbar'), 2: q('.layoutstage canvas'), 3: section('Prüfung'), 4: section('Platine') }`,
  blocks: `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar');
    const sel = document.querySelector('aside select.search'); setVal(sel, 'ldo3v3'); await sleep(500);
    const fields = all('aside label.field'); const hints = all('aside .advice');
    return { 1: box([btn('Baustein', '.viewbar')]), 2: box([sel, document.querySelector('aside .list.checks')]), 3: box(fields), 4: box([btn('In den Schaltplan setzen', 'aside')]), 5: box(hints) }`,
  'sch-erc': `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar'); await click('In den Schaltplan setzen', 'aside', 2500);
    setVal(document.querySelector('aside select.search'), 'ldo3v3'); await sleep(400);
    await click('In den Schaltplan setzen', 'aside', 2500);
    await click('Baustein', '.viewbar'); await sleep(300);
    await click('Einpassen', '.viewbar', 600);
    top('aside', 'Prüfung'); await sleep(300);
    return { 1: section('Prüfung'), 2: section('Bezeichner'), 3: q('.layoutstage canvas') }`,
  backup: `
    for (let i = 0; i < 20 && !document.querySelector('.advice.restore'); i++) await sleep(300);
    const c = document.querySelector('.advice.restore');
    return { 1: box([c]), 2: box([btn('Wiederherstellen')]), 3: box([btn('Verwerfen')]) }`,
  'sch-connect': `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar');
    setVal(document.querySelector('aside select.search'), 'esp32s3'); await sleep(400);
    await click('In den Schaltplan setzen', 'aside', 3500);
    setVal(document.querySelector('aside select.search'), 'led'); await sleep(400);
    await click('In den Schaltplan setzen', 'aside', 2500);
    await click('Baustein', '.viewbar'); await sleep(300);
    const ta = document.querySelector('textarea.connbox');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ['LED: U1.IO2', 'SDA: U1.IO8; SCL: U1.IO9', 'GND: U1.IO99'].join(String.fromCharCode(10))); ta.dispatchEvent(new Event('input', { bubbles: true })); await sleep(200);
    await click('Verbinden', 'aside', 800);
    await click('Einpassen', '.viewbar', 600);
    // an den Chip heranzoomen, damit die Fähnchen ihren Text zeigen
    const cv = document.querySelector('.layoutstage canvas'), r = cv.getBoundingClientRect();
    for (let i = 0; i < 4; i++) { cv.dispatchEvent(new WheelEvent('wheel', { deltaY: -160, clientX: r.left + r.width * 0.62, clientY: r.top + r.height * 0.45, bubbles: true, cancelable: true })); await sleep(120) }
    await sleep(500);
    const res = ta.nextElementSibling.nextElementSibling;
    return { 1: box([ta, ta.nextElementSibling]), 2: box([res]), 3: q('.layoutstage canvas'), 4: q('aside .dupbox') }`,
  'sch-dup': `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar');
    setVal(document.querySelector('aside select.search'), 'led'); await sleep(400);
    await click('In den Schaltplan setzen', 'aside', 2500);
    await click('Baustein', '.viewbar'); await sleep(300);
    setVal(document.querySelector('aside .dupbox input'), '3'); await sleep(200);
    await click('Kopieren', 'aside .dupbox', 800);
    await click('Einpassen', '.viewbar', 600);
    document.querySelector('.layoutview aside').scrollTop = 120; await sleep(300);
    return { 1: q('aside .dupbox'), 2: q('.layoutstage canvas'), 3: section('Netze') }`,
  layout: `
    await loadDemo(); await tab('Layout'); await sleep(800);
    return { 1: q('.layoutview .viewbar'), 2: q('.layoutstage canvas'), 3: q('.layerbar'), 4: section('Regelprüfung'), 5: q('.layouthint') }`,
  route: `
    await loadDemo(); await tab('Layout'); await click('Leiterbahn', '.viewbar', 500);
    const f = all('.layoutview aside label.field');
    const avoid = all('.layoutview aside label.check').find(l => l.textContent.includes('Hindernissen'));
    return { 1: box([btn('Leiterbahn', '.viewbar')]), 2: box(f.slice(0, 2)), 3: box([f[2]]), 4: box([avoid]) }`,
  assistant: `
    await loadDemo(); await tab('Layout'); await sleep(1200);
    const a = document.querySelector('nav.rail .assist');
    return { 1: box([a.querySelector('.ahead')]), 2: box([a.querySelector('.aideas')]), 3: box([a.querySelector('.ainput textarea')]), 4: box([a.querySelector('.arow select')]), 5: box([a.querySelector('.arow button')]), 6: q('.layoutstage canvas') }`,
  'layout-width': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    // eine Leiterbahn anklicken, deren Pfad über mehrere Stücke läuft (wie ein Mausklick)
    const cv = document.querySelector('.layoutstage canvas'), r = cv.getBoundingClientRect();
    const ev = (t, x, y) => cv.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, button: 0, buttons: t === 'pointerup' ? 0 : 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    let hit = false;
    for (let fy = 0.3; fy <= 0.8 && !hit; fy += 0.035) for (let fx = 0.2; fx <= 0.8; fx += 0.022) {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      ev('pointerdown', x, y); ev('pointerup', x, y); await sleep(35);
      const m = (document.querySelector('aside .widthbox .hint')?.textContent ?? '').match(/^(\\d+) Stücke/);
      if (m && +m[1] >= 4) { hit = true; break }
    }
    await sleep(400);
    const wb = document.querySelector('aside .widthbox');
    return { 1: q('.layoutstage canvas'), 2: box([wb.querySelector('.hint')]), 3: box([wb.querySelector('.libchips')]), 4: box([wb.querySelector('label.field')]) }`,
  'layout-fillet': `
    await loadDemo(); await tab('Layout'); await sleep(800);
    const cv = document.querySelector('.layoutstage canvas'), B = window.__boardlab;
    const ev = (t, x, y, ctrl = false) => cv.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, button: 0, buttons: t === 'pointerup' ? 0 : 1, pointerId: 1, isPrimary: true, pointerType: 'mouse', ctrlKey: ctrl }));
    const tap = async (p, ctrl) => { ev('pointerdown', p.x, p.y, ctrl); ev('pointerup', p.x, p.y, ctrl); await sleep(350) };
    const bb = B.board.bbox, br = B.screen({ x: bb.maxX, y: bb.maxY });
    await tap(br);
    await click('Alle Ecken', '.cornerask', 500);
    setVal(document.querySelector('.cornerask input'), '6'); await sleep(300);
    await tap(B.screen({ x: bb.maxX, y: bb.maxY }), true);
    await sleep(300);
    const p = B.screen({ x: bb.maxX, y: bb.maxY });
    return { 1: q('.cornerask'), 2: [Math.round(p.x - 22), Math.round(p.y - 22), 44, 44], 3: q('.layoutstage canvas') }`,
  'layout-labels': `
    await loadDemo(); await tab('Layout'); await sleep(800);
    const cv = document.querySelector('.layoutstage canvas'), B = window.__boardlab;
    const fp = B.board.footprints.find(f => f.ref === 'U1'), t = fp.texts.find(x => x.text === 'U1' && /SilkS/.test(x.layer));
    let s = B.screen(t.at);
    for (let i = 0; i < 5; i++) { cv.dispatchEvent(new WheelEvent('wheel', { deltaY: -160, clientX: s.x, clientY: s.y, bubbles: true, cancelable: true })); await sleep(120) }
    await sleep(300); s = B.screen(t.at);
    cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: s.x, clientY: s.y, button: 0, buttons: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    await sleep(600);
    const lp = document.querySelector('.labelprops'); lp.scrollIntoView({ block: 'center' }); await sleep(400);
    return { 1: [Math.round(s.x - 45), Math.round(s.y - 30), 90, 60], 2: box([lp]), 3: box([btn('Bezeichner ordnen', 'aside')]) }`,
  'layout-coords': `
    await loadDemo(); await tab('Layout'); await sleep(800);
    const cv = document.querySelector('.layoutstage canvas'), B = window.__boardlab;
    const fp = B.board.footprints.find(f => f.ref === 'C1'), s = B.screen(fp.at);
    cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: s.x, clientY: s.y, button: 0, buttons: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    await sleep(600);
    const lab = t => all('aside label.field').find(l => shown(l) && l.textContent.startsWith(t));
    const pos = lab('Position X / Y'); pos.scrollIntoView({ block: 'center' }); await sleep(300);
    return { 1: box([pos, lab('Drehung')]), 2: box([lab('Nullpunkt')]), 3: [Math.round(s.x - 30), Math.round(s.y - 40), 60, 80] }`,
  gehaeuse: `
    await loadDemo(); await tab('Gehäuse'); await sleep(4000);
    return { 1: q('.casefeat'), 2: q('.stage .canvas'), 3: box([btn('Geschlossen', 'aside'), btn('Offen', 'aside'), btn('Platine', 'aside')]), 4: q('aside .cchecks') }`,
  'gehaeuse-offen': `
    await loadDemo(); await tab('Gehäuse'); await sleep(4000);
    await click('Offen', 'aside', 1500);
    const f = all('.casefeat .cfeat').find(e => /^USB|^J\\d/.test(e.textContent) && e.textContent.includes('Seite')) ?? all('.casefeat .cfeat')[6]; f.dispatchEvent(new MouseEvent("click", { bubbles: true })); await sleep(1500);
    return { 1: box([f]), 2: q('.stage .canvas'), 3: q('aside .cdetail') }`,
  'gehaeuse-platine': `
    await loadDemo(); await tab('Gehäuse'); await sleep(4000);
    await click('Platine', 'aside', 1500);
    const f = all('.casefeat .cfeat').find(e => e.textContent.startsWith('Dom ')); f.dispatchEvent(new MouseEvent("click", { bubbles: true })); await sleep(1500);
    return { 1: box([f]), 2: q('.stage .canvas'), 3: q('aside .cdetail') }`,
  'gehaeuse-waerme': `
    await loadDemo(); await tab('Gehäuse'); await sleep(4000);
    const f = all('.casefeat .cfeat').find(e => e.textContent.startsWith('Wärme im Gehäuse')); f.dispatchEvent(new MouseEvent("click", { bubbles: true })); await sleep(5000);
    const h = all('aside .cheat h3').find(x => x.textContent.startsWith('Vergleich')); document.querySelector('main > aside').scrollTop = 0; f.scrollIntoView({ block: 'center' }); await sleep(600);
    return { 1: box([f]), 2: q('.stage .canvas'), 3: q('aside .heatsent'), 4: box([h, document.querySelector('aside .heatcmp')]) }`,
  'gehaeuse-waerme-details': `
    await loadDemo(); await tab('Gehäuse'); await sleep(4000);
    const f = all('.casefeat .cfeat').find(e => e.textContent.startsWith('Wärme im Gehäuse')); f.dispatchEvent(new MouseEvent("click", { bubbles: true })); await sleep(5000);
    const hs = t => all('aside .cheat h3').find(x => x.textContent.startsWith(t));
    const sec = t => { const h = hs(t); const els = [h]; for (let n = h.nextElementSibling; n && n.tagName !== 'H3' && n.tagName !== 'DETAILS'; n = n.nextElementSibling) els.push(n); return els };
    hs('Gehäuse').scrollIntoView({ block: 'start' }); await sleep(500);
    return { 1: box(sec('Gehäuse')), 2: box(sec('Lüftung')), 3: box(sec('Prüfungen')) }`,
  'layout-view': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    await click('⟳ 90°', '.viewbar', 400); await click('Einpassen', '.viewbar', 300);
    await click('Ansicht: oben', '.viewbar', 900);
    return { 1: box([btn('⟳ 90°', '.viewbar')]), 2: box([btn('Ansicht: unten', '.viewbar')]), 3: q('.layoutstage canvas'), 4: q('.layerbar') }`,
  current: `
    await loadDemo(); await tab('Layout');
    const d = all('.layoutview aside details').find(x => x.querySelector('summary').textContent.startsWith('Strom')); d.open = true; await sleep(300);
    const s = d.querySelector('select'); const opt = [...s.options].find(o => /^(VM|VIN|\\+12V|\\+24V|VBUS|\\+5V)$/i.test(o.textContent)) ?? s.options[1];
    setVal(s, opt.value); await sleep(200); setVal(d.querySelector('input[type=number]'), '4'); await sleep(200);
    await click('A setzen', 'aside details', 900);
    document.querySelector('.layoutview aside').scrollTop = d.offsetTop - 60; await sleep(400);
    return { 1: box([d.querySelector('.row')]), 2: q('.layoutview aside .list.loads'), 3: q('.layoutstage canvas'), 4: box([btn('verbreitern', 'aside details')]) }`,
  'layers-new': `
    await click('Neu', 'header', 600);
    all('.lcard').find(c => c.textContent.startsWith('4 Lagen')).click(); await sleep(400);
    return { 1: q('.dlg .dlgrow'), 2: q('.dlg .lcards'), 3: box([btn('Entwurf mit', '.dlg')]) }`,
  'layers-change': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    const seg = all('.lbsegs button').find(b => b.textContent === '4'); seg.click(); await sleep(700);
    return { 1: q('.layerbar .lbsegs'), 2: q('.dlg .segs'), 3: q('.dlg .stackpic'), 4: q('.dlg .pricebox'), 5: box(all('.dlg label.field')) }`,
  'layers-bar': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    all('.lbsegs button').find(b => b.textContent === '4').click(); await sleep(700);
    await click('Auf 4 Lagen', '.dlg', 1800);
    const rows = all('.layerbar .lrow').filter(r => r.textContent.startsWith('Kupfer innen'));
    return { 1: box(rows), 2: q('.layoutstage canvas') }`,
  order: `
    await loadDemo(); await tab('Stückliste & Export'); await sleep(800);
    const qty = all('main > aside label.field').find(l => l.textContent.startsWith('Stückzahl'));
    return { 1: q('.orderlight'), 2: q('table.tbl.order'), 3: box([qty?.parentElement]), 4: q('table.tbl.price') }`,
  length: `
    await loadDemo(); await tab('Layout');
    const find = () => all('.layoutview aside details').find(x => x.querySelector('summary').textContent.startsWith('Längen'));
    for (const x of all('.layoutview aside details')) x.open = false;
    find().open = true; await sleep(300);
    await click('Paar USB', 'aside details', 600);
    const d = find(); const inp = all('input', d).filter(i => !i.type || i.type === 'text');
    setVal(inp[0], 'PWM'); await sleep(100); setVal(inp[1], 'PWM_*'); await sleep(300);
    await click('Gruppe anlegen', 'aside details', 900);
    const e = find(); e.scrollIntoView({ block: 'start' }); await sleep(500);
    const groups = all('.lengroup', e), form = all('.netclass', e).find(x => !x.classList.contains('lengroup'));
    return { 1: box([groups[0]?.querySelector('.list')]), 2: box([btn('Angleichen', '.lengroup')]), 3: box([groups[1]]), 4: box([form]) }`,
  'layout-nets': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    await click('Netze', '.viewbar', 900);
    const row = all('table.nets tbody tr').find(t => t.querySelector('td.name')?.textContent.trim() === '+12V');
    row.querySelector('td.name').click(); await sleep(1200);
    return { 1: box([btn('Netze', '.viewbar')]), 2: q('.netpanel .filters'), 3: q('table.nets thead'), 4: box([row]), 5: q('.netpanel .netdetail'), 6: q('.layoutstage canvas') }`,
  'layout-testpoints': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    for (const x of all('.layoutview aside details')) x.open = false;
    const d = all('.layoutview aside details').find(x => x.querySelector('summary').textContent.startsWith('Prüfpunkte')); d.open = true; await sleep(300);
    const s = d.querySelector('select'); setVal(s, [...s.options].find(o => o.textContent === '+3V3').value); await sleep(300);
    await click('Prüfpunkt an Netz', 'aside details', 1500);
    document.querySelector('.layoutview aside').scrollTop = d.offsetTop - 60; await sleep(500);
    return { 1: box(all('label.field', d)), 2: box([btn('Prüfpunkt an Netz', 'aside details')]), 3: box([d.querySelector('.advice')]), 4: q('.layoutstage canvas'), 5: box([btn('Passermarken vorschlagen', 'aside details')]) }`,
  calc: `
    await loadDemo(); await tab('Layout'); await sleep(600);
    await click('Rechner', 'header', 900);
    const p = document.querySelector('.calcpanel'), s = p.querySelector('label.field select');
    setVal(s, [...s.options].find(o => o.textContent === '+12V').value); await sleep(700);
    const inputs = all('label.field', p).filter(l => !l.closest('.applyrule'));
    return { 1: q('.calcpanel .calctabs'), 2: box(inputs), 3: q('.calcpanel .calcres'), 4: q('.calcpanel .applyrule') }`,
  'bom-prices': `
    await loadDemo(); await tab('Stückliste & Export'); await sleep(900);
    // die Demo hat keine LCSC-Nummern: wie ein Nutzer im JLC-Optimierer (unter der Stückliste) alle fehlenden Nummern eintragen, dann rechnet die Stückliste
    let fill; for (let i = 0; i < 40 && !fill; i++) { fill = all('main > aside button').find(b => /^Alle \\d+ fehlenden Nummern eintragen/.test(b.textContent.trim())); if (!fill) await sleep(250) }
    if (!fill) throw new Error('Knopf „Alle … fehlenden Nummern eintragen“ fehlt (JLC-Sortiment der Bibliothek nicht geladen?)');
    fill.click(); await sleep(2500);
    const sum = document.querySelector('.bomsum'); const sel = sum.querySelector('select'); setVal(sel, '50'); await sleep(900);
    // nach dem Eintragen rechnet die Seitenleiste noch nach und springt dabei nach oben: erst warten, dann scrollen
    await sleep(3000); sum.scrollIntoView({ block: 'start' }); await sleep(1200); sum.scrollIntoView({ block: 'start' }); await sleep(600);
    const heads = all('table.tbl.bom thead th.pr'), body = all('table.tbl.bom tbody tr').slice(0, 7).flatMap(r => [...r.querySelectorAll('td.pr')]);
    return { 1: box(all('.bomsum > div')), 2: box([sel.closest('label')]), 3: box([...heads, ...body]), 4: q('table.tbl.bom tfoot') }`,
  'sch-fields': `
    await loadDemo(); await tab('Stückliste & Export'); await sleep(900);
    await click('In der Tabelle eintragen', 'body', 1500);
    return { 1: q('.dlg.fields h2'), 2: q('.dlg.fields .fieldhead'), 3: q('.dlg.fields .fieldbar'), 4: q('.dlg.fields .fieldscroll'), 5: q('.dlg.fields .dlgbtns') }`,
  // Fortschrittsfenster beim Verlegen: ein echter Lauf auf der Demo-Platine ohne Leiterbahnen (FILES). Das Fenster steht nur
  // rund 3 s – deshalb wird die Anzeige im zweiten Durchgang angehalten: Ab da kommen die Meldungen des Hintergrund-Fadens
  // nicht mehr an und die Sekundenanzeige bleibt stehen. Gezeigt wird also der letzte echte Stand, nichts Eingetragenes.
  'layout-routejob': `
    for (let i = 0; i < 40 && !document.querySelector('nav.rail button.step'); i++) await sleep(250);
    await tab('Layout'); await sleep(800);
    const go = all('.layoutview aside button').find(b => shown(b) && /^Alle \\d+ Netze verlegen/.test(b.textContent.trim()));
    if (!go) throw new Error('Knopf „Alle … Netze verlegen“ fehlt');
    go.scrollIntoView({ block: 'center' }); await sleep(300);
    const nets = window.__boardlab.board.nets, OW = window.Worker, osi = window.setInterval, ticks = [];
    let held = false, ended = false;
    window.setInterval = (fn, ms, ...a) => { const id = osi(fn, ms, ...a); if (ms === 500) ticks.push(id); return id };
    window.Worker = class extends OW {
      get onmessage() { return super.onmessage }
      set onmessage(h) { super.onmessage = h && (e => { if (held) return; h(e); const d = e.data ?? {};
        if (d.type === 'done' || d.type === 'error') ended = true;
        if (d.type === 'progress' && d.p?.pass >= 2 && d.p.open >= 0 && nets.includes(d.p.step)) { held = true; ticks.forEach(clearInterval) } }) }
    };
    go.click();
    for (let i = 0; i < 300 && !held && !ended; i++) await sleep(50);
    window.Worker = OW; window.setInterval = osi;
    if (!held) throw new Error('Der Lauf war zu Ende, bevor ein zweiter Durchgang lief');
    // die Seite steht jetzt still: zwei Bilder abwarten, damit die Aufnahme den angehaltenen Stand zeigt und keinen älteren
    await sleep(1200); for (let i = 0; i < 2; i++) await Promise.race([new Promise(r => requestAnimationFrame(r)), sleep(300)]); await sleep(300);
    const d = document.querySelector('.routejob .dlg'), b = t => all('button', d).find(x => x.textContent.trim().startsWith(t));
    // nach links erweitert: Die Nummer sitzt auf der linken oberen Ecke und verdeckte sonst den Textanfang
    const wide = r => r && [r[0] - 18, r[1], r[2] + 18, r[3]];
    return { 1: wide(box([d.querySelector('h2'), d.querySelector('.progress')])), 2: wide(box([d.querySelector('.rjline')])), 3: wide(box([d.querySelector('.hint')])), 4: box([b('Stoppen und behalten')]), 5: box([b('Abbrechen')]) }`
}

// Vorlauf vor einem Bild: läuft in der Seite, danach wird sie neu geladen (z. B. Arbeit ohne Speichern → Sicherung)
const PREP = {
  backup: `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar'); await click('In den Schaltplan setzen', 'aside', 2500);
    await sleep(7000);   // die Sicherung wird einige Sekunden nach der letzten Änderung geschrieben
    return 1`
}
// Bilder, die das Chatfenster im angemeldeten Zustand brauchen (tools/help-chat-stub.cjs)
const PRELOADED = ['start', 'assistant']
// Bilder mit eigener Platine: Die Datei liegt für die Aufnahme unter src/renderer/public/_dev (nicht eingecheckt) und wird
// über ?file=… geladen (siehe README, „Im Browser eine Datei direkt laden“); danach wird sie wieder gelöscht.
const FILES = {
  // die Demo-Platine ohne Leiterbahnen, Vias und Bögen: 23 offene Netze
  'layout-routejob': { name: 'Demo-ohne-Bahnen.kicad_pcb', text: () => fs.readFileSync(path.join(__dirname, '..', 'resources', 'demo.kicad_pcb'), 'utf8').split(/\r?\n/).filter(l => !/^\s*\((segment|via|arc) /.test(l)).join('\n') }
}
const DEV = path.join(__dirname, '..', 'src', 'renderer', 'public', '_dev')
/** Legt die Platine eines Bildes ab und wartet, bis der Dev-Server sie ausliefert. Rückgabe: Adresse der Seite mit ?file=… */
async function serveFile(f) {
  fs.mkdirSync(DEV, { recursive: true })
  fs.writeFileSync(path.join(DEV, f.name), f.text())
  const u = '/_dev/' + encodeURIComponent(f.name)
  for (let i = 0; i < 40; i++) {
    try { if ((await (await fetch(URL + u.slice(1))).text()).startsWith('(kicad_pcb')) break } catch { /* Server noch nicht so weit */ }
    await new Promise(r => setTimeout(r, 500))
  }
  return URL + '?file=' + encodeURIComponent(u)
}

// Auf manchen Rechnern (Netzlaufwerk, Fernsitzung) startet der GPU-Prozess sonst nicht
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu-sandbox')

async function serverUp() { try { return (await fetch(URL)).ok } catch { return false } }

app.whenReady().then(async () => {
  let vite = null
  if (!(await serverUp())) {
    console.log('Starte den Web-Dev-Server …')
    vite = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', '--config', 'vite.web.config.ts'], { cwd: path.join(__dirname, '..'), stdio: 'ignore', shell: true })
    for (let i = 0; i < 60 && !(await serverUp()); i++) await new Promise(r => setTimeout(r, 1000))
  }
  fs.mkdirSync(OUT, { recursive: true })
  const only = process.argv.slice(2).filter(a => SHOTS[a])
  const metaFile = path.join(OUT, 'shots.json')
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {}
  const open = preload => new BrowserWindow({ width: W, height: H, useContentSize: true, show: false, paintWhenInitiallyHidden: true, webPreferences: { backgroundThrottling: false, ...(preload ? { preload, sandbox: false } : {}) } })
  const plain = open(), chat = open(path.join(__dirname, 'help-chat-stub.cjs'))
  for (const [name, body] of Object.entries(SHOTS)) {
    if (only.length && !only.includes(name)) continue
    const win = PRELOADED.includes(name) ? chat : plain
    await win.loadURL(FILES[name] ? await serveFile(FILES[name]) : URL)
    await new Promise(r => setTimeout(r, 2000))
    if (PREP[name]) {
      try { await win.webContents.executeJavaScript(`(async () => { ${HELPERS} ${PREP[name]} })()`) } catch (e) { console.error(`${name} (Vorlauf): ${e.message}`) }
      await win.loadURL(URL)
      await new Promise(r => setTimeout(r, 2000))
    }
    try {
      const marks = await win.webContents.executeJavaScript(`(async () => { ${HELPERS} ${body} })()`)
      // unsichtbares Fenster: Neuzeichnen erzwingen, sonst kann das Bild hinter dem Zustand der Seite zurückliegen
      win.webContents.invalidate(); await new Promise(r => setTimeout(r, 900))
      // auf Fensterbreite verkleinern: Bildschirmskalierung spielt keine Rolle, die Dateien bleiben klein
      const raw = await win.webContents.capturePage()
      const img = raw.getSize().width > W ? raw.resize({ width: W, quality: 'best' }) : raw
      const size = img.getSize()
      fs.writeFileSync(path.join(OUT, name + '.jpg'), img.toJPEG(88))
      // Bildschirmskalierung: Maße sind in CSS-Pixeln, das Bild in Gerätepixeln
      const f = size.width / W
      const kept = Object.fromEntries(Object.entries(marks).filter(([, r]) => r).map(([k, r]) => [k, r.map(v => Math.round(v * f))]))
      const lost = Object.keys(marks).filter(k => !marks[k])
      meta[name] = { w: size.width, h: size.height, marks: kept }
      // dieselbe Ansicht mit Rahmen und Nummern für die Anleitung
      await win.webContents.executeJavaScript(`(() => { const m = ${JSON.stringify(marks)}; for (const [k, r] of Object.entries(m)) { if (!r) continue;
        const d = document.createElement('div'); d.className = 'docmark'; d.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;border:2.5px solid #ff7a1a;border-radius:7px;box-shadow:0 0 0 2px #0008;left:' + (r[0] - 3) + 'px;top:' + (r[1] - 3) + 'px;width:' + (r[2] + 6) + 'px;height:' + (r[3] + 6) + 'px';
        const n = document.createElement('b'); n.textContent = k; n.style.cssText = 'position:absolute;left:-13px;top:-13px;width:26px;height:26px;border-radius:50%;background:#ff7a1a;color:#111;font:700 15px/26px system-ui;text-align:center;box-shadow:0 2px 6px #000a';
        d.appendChild(n); document.body.appendChild(d) } })()`)
      win.webContents.invalidate(); await new Promise(r => setTimeout(r, 600))
      const raw2 = await win.webContents.capturePage()
      const img2 = raw2.getSize().width > W ? raw2.resize({ width: W, quality: 'best' }) : raw2
      fs.mkdirSync(DOCS, { recursive: true })
      fs.writeFileSync(path.join(DOCS, name + '.jpg'), img2.toJPEG(84))
      console.log(`${name}: ${size.width}×${size.height}, ${Object.keys(kept).length} Markierungen${lost.length ? ' – nicht gefunden: ' + lost.join(', ') : ''}`)
    } catch (e) { console.error(`${name}: ${e.message}`) }
  }
  fs.writeFileSync(metaFile, JSON.stringify(meta, null, 1))
  for (const f of Object.values(FILES)) fs.rmSync(path.join(DEV, f.name), { force: true })
  try { fs.rmdirSync(DEV) } catch { /* nicht leer: dort liegen eigene Dateien des Entwicklers */ }
  vite?.kill()
  app.quit()
})
