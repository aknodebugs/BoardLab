// Erneuert alle Bilder der Hilfe mit einem Befehl:  npm run help:shots
//   einzelne Bilder:            npx electron tools/help-shots.cjs start calc …
//   Stand behalten/wiederverwenden (spart das Bauen):  … --stand=<Ordner>
// Ablauf: Oberfläche in einen Temp-Ordner bauen, Beispieldaten erzeugen (tools/help-shots-data.ts), beides ausliefern
// (tools/help-shots-server.ts), je Bild ein frisches unsichtbares Fenster öffnen, die Ansicht herstellen, die markierten Bedienelemente
// vermessen und Bild + Maße unter src/renderer/public/help ablegen. Was der Hauptprozess liefern würde (Assistent, Update,
// Sperre), kommt aus tools/help-chat-stub.cjs. Die Nummern und Rahmen zeichnet die Hilfe selbst darüber (HelpView.tsx) –
// so bleiben sie scharf und lassen sich ohne neues Bild ändern. In den Bildern stehen nur die Beispielplatine und erzeugte Daten.
const { app, BrowserWindow, nativeTheme } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.join(__dirname, '..'), PORT = 5193, URL = `http://127.0.0.1:${PORT}/`
const OUT = path.join(ROOT, 'src', 'renderer', 'public', 'help')
// Bilder mit eingezeichneten Nummern für die Anleitung auf GitHub (docs/ANLEITUNG.md, erzeugt von tools/docs.ts)
const DOCS = path.join(ROOT, 'docs', 'img')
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
  const until = async (f, ms = 90000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await sleep(100) } throw new Error('Zeit abgelaufen: ' + f) };
  /** Layout: Reiter der linken Tafel, Werkzeug, aufklappbarer Abschnitt rechts */
  const panel = async t => { const b = document.querySelector('.le-panel [data-tab=' + t + ']'); if (b.getAttribute('aria-selected') !== 'true') b.click(); await sleep(500) };
  const fold = async t => { for (const x of all('.le-side details')) x.open = false; const d = all('.le-side details').find(x => x.querySelector('summary').textContent.startsWith(t)); if (!d) throw new Error('Abschnitt fehlt: ' + t); d.open = true; await sleep(300); const a = document.querySelector('.le-side'); a.scrollTop += d.getBoundingClientRect().top - a.getBoundingClientRect().top - 12; await sleep(300); return d };
  /** Schaltplan: alles mit einem Rahmen wählen, falls nichts gewählt ist */
  const pickAll = async () => { if (document.querySelector('aside .dupbox')) return; const cv = document.querySelector('.layoutstage canvas'), r = cv.getBoundingClientRect(), ev = (t, x, y) => cv.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, button: 0, buttons: t === 'pointerup' ? 0 : 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    ev('pointerdown', r.left + 12, r.top + 70); await sleep(80); ev('pointermove', r.left + r.width / 2, r.top + r.height / 2); await sleep(80); ev('pointermove', r.right - 12, r.bottom - 60); await sleep(80); ev('pointerup', r.right - 12, r.bottom - 60); await sleep(400) };
  const loadDemo = async () => { for (const k of ['boardlab:nets', 'boardlab:calc']) localStorage.removeItem(k); await click('Demo-Platinen', 'header', 300); document.querySelector('.democard').click(); await new Promise(r => setTimeout(r, 2500)); await until(() => document.querySelector('.boardname')) };   // gemerkte Tafeln (Netzübersicht, Rechner) nicht ins nächste Bild mitnehmen
`

// Je Bild: Ansicht herstellen und die Markierungen (Nummer → Rechteck) zurückgeben
const SHOTS = {
  'easy-start': `
    await until(() => document.querySelectorAll('.easytile li').length > 2); await sleep(600);
    const t = document.querySelector('.easytile'), l = all('ul', t);
    return { 1: box([l[0]]), 2: box([t.querySelector('.sub'), l[1]]), 3: box([btn('Projekt wählen', '.easytile')]) }`,
  'easy-finding': `
    await until(() => document.querySelector('.easytile li button')); document.querySelector('.easytile li button').click();
    await until(() => /Befund/.test(document.querySelector('.srcstrip .what')?.textContent ?? '')); await until(() => document.querySelector('.finding .toeasy')); await sleep(5000);
    const f = document.querySelector('.finding .toeasy').closest('.finding'); f.scrollIntoView({ block: 'center' }); await sleep(500);
    return { 1: q('.srcstrip'), 2: box([f.querySelector('b'), f.querySelector('.hits') ?? f.querySelector('b')]), 3: box([f.querySelector('.toeasy')]) }`,
  'easy-round': `
    await until(() => document.querySelector('.easytile li button')); document.querySelector('.easytile li button').click();
    await until(() => /Befund/.test(document.querySelector('.srcstrip .what')?.textContent ?? '')); await tab('Layout'); await click('Neu laden', '.srcstrip', 300);
    await until(() => document.querySelector('.srcstrip .tally')); await click('Änderungen im Bild', '.srcstrip', 1500);
    return { 1: q('.srcstrip .tally'), 2: box([btn('Änderungen im Bild', '.srcstrip')]), 3: q('.le-diff') }`,
  'easy-ki': `
    await until(() => document.querySelector('.claudestrip .tally')); await sleep(2500); await tab('Ansicht'); await sleep(4000);
    return { 1: box(all('.claudestrip > b, .claudestrip > .tally')), 2: q('.claudestrip > .what'), 3: box([document.querySelector('.claudestrip .note'), btn('Anhalten', '.claudestrip')]) }`,
  'start': `
    await loadDemo(); await tab('Ansicht'); await sleep(4000);
    return { 1: box(['Öffnen…', 'Neu', 'Demo-Platinen', 'Bibliothek'].map(t => btn(t, 'header'))), 2: q('nav.rail .steps'), 3: q('.stage .canvas'), 4: q('main > aside'), 5: q('header .helpbtn'), 6: q('nav.rail .assist') }`,
  'view-tools': `
    await loadDemo(); await tab('Ansicht'); await sleep(4000);
    return { 1: q('.headbar'), 2: q('main .stage > .viewbar'), 3: q('.vtools'), 4: q('main > aside') }`,
  'head-bar': `
    await loadDemo(); await tab('Ansicht'); await sleep(4000);
    await click('Elektrik', '.headbar', 2500);
    return { 1: q('.headbar .apstrip'), 2: box([document.querySelector('.headbar .marks'), document.querySelector('.headbar .elbtn')]), 3: q('aside .elpanel table') }`,
  'claude-live': `
    await until(() => document.querySelector('.cstages')); await sleep(2500); await tab('Ansicht'); await sleep(4000);
    return { 1: box(all('.claudestrip > b, .claudestrip > .what')), 2: box([document.querySelector('.claudestrip .note'), btn('Anhalten', '.claudestrip')]), 3: q('.cstages') }`,
  'verdict': `
    await loadDemo(); await tab('Prüfung'); await until(() => document.querySelector('aside .verdict:not([aria-busy=true])')); await sleep(1500);
    return { 1: q('aside .vptabs'), 2: q('aside .verdict'), 3: box([all('aside details').find(d => /^Offene Punkte/.test(d.querySelector('summary')?.textContent ?? ''))]) }`,
  'critique': `
    await loadDemo(); await tab('Prüfung'); await until(() => document.querySelector('aside .critnr')); await sleep(600);
    document.querySelector('aside .critnr').click(); await until(() => document.querySelector('.le-marks')); await sleep(1500);
    const r = document.querySelector('.layoutstage canvas').getBoundingClientRect();
    return { 1: [Math.round(r.left + r.width / 2 - 24), Math.round(r.top + r.height / 2 - 24), 48, 48], 2: q('.le-marks') }`,
  'net-volts': `
    await loadDemo(); await tab('Ansicht'); await sleep(3000); await click('Elektrik', '.headbar', 2500);
    document.querySelector('[data-help=net-volts]').scrollIntoView({ block: 'center' }); await sleep(500);
    return { 1: q('table.volts'), 2: q('.voltadd') }`,
  'schematic': `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar'); await click('In den Schaltplan setzen', 'aside', 2500);
    await click('Baustein', '.viewbar'); await sleep(400);
    document.querySelector('button[aria-label="Ganzen Schaltplan zeigen"]').click(); await sleep(600);
    document.querySelector('.layoutview aside').scrollTop = 260; await sleep(300);   // Seitenleiste ist länger geworden: Prüfung und Platine müssen beide im Bild stehen
    return { 1: q('.layoutview .viewbar'), 2: q('.layoutstage canvas'), 3: section('Prüfung'), 4: section('Platine') }`,
  'blocks': `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar');
    const sel = document.querySelector('aside select.search'); setVal(sel, 'ldo3v3'); await sleep(500);
    const go = btn('In den Schaltplan setzen', 'aside'), vor = e => go.compareDocumentPosition(e) & 2, fields = all('aside label.field').filter(vor), hints = all('aside .advice').filter(e => !vor(e)).slice(0, 1);
    return { 1: box([btn('Baustein', '.viewbar')]), 2: box([sel, document.querySelector('aside .list.checks')]), 3: box(fields), 4: box([btn('In den Schaltplan setzen', 'aside')]), 5: box(hints) }`,
  'sch-erc': `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar'); await click('In den Schaltplan setzen', 'aside', 2500);
    setVal(document.querySelector('aside select.search'), 'ldo3v3'); await sleep(400);
    await click('In den Schaltplan setzen', 'aside', 2500);
    await click('Baustein', '.viewbar'); await sleep(300);
    document.querySelector('button[aria-label="Ganzen Schaltplan zeigen"]').click(); await sleep(600);
    top('aside', 'Prüfung'); await sleep(300);
    return { 1: section('Prüfung'), 2: section('Bezeichner'), 3: q('.layoutstage canvas') }`,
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
    document.querySelector('button[aria-label="Ganzen Schaltplan zeigen"]').click(); await sleep(600);
    // an den Chip heranzoomen, damit die Fähnchen ihren Text zeigen
    const cv = document.querySelector('.layoutstage canvas'), r = cv.getBoundingClientRect();
    for (let i = 0; i < 4; i++) { cv.dispatchEvent(new WheelEvent('wheel', { deltaY: -160, clientX: r.left + r.width * 0.62, clientY: r.top + r.height * 0.45, bubbles: true, cancelable: true })); await sleep(120) }
    await sleep(500);
    const res = document.querySelector('textarea.connbox').nextElementSibling.nextElementSibling;
    return { 1: box([ta, ta.nextElementSibling]), 2: box([res]), 3: q('.layoutstage canvas'), 4: q('aside .dupbox') }`,
  'sch-dup': `
    await click('Neu', 'header', 500); await click('Entwurf mit', '.dlg', 1500);
    await click('Baustein', '.viewbar');
    setVal(document.querySelector('aside select.search'), 'led'); await sleep(400);
    await click('In den Schaltplan setzen', 'aside', 2500);
    await click('Baustein', '.viewbar'); await sleep(300);
    await pickAll();
    setVal(document.querySelector('aside .dupbox input'), '3'); await sleep(200);
    await click('Kopieren', 'aside .dupbox', 800);
    document.querySelector('button[aria-label="Ganzen Schaltplan zeigen"]').click(); await sleep(600);
    document.querySelector('.layoutview aside').scrollTop = 120; await sleep(300);
    return { 1: q('aside .dupbox'), 2: q('.layoutstage canvas'), 3: section('Netze') }`,
  'sch-fields': `
    await loadDemo(); await tab('Stückliste & Export'); await sleep(900);
    await click('In der Tabelle eintragen', 'body', 1500);
    return { 1: q('.dlg.fields h2'), 2: q('.dlg.fields .fieldhead'), 3: q('.dlg.fields .fieldbar'), 4: q('.dlg.fields .fieldscroll'), 5: q('.dlg.fields .dlgbtns') }`,
  'backup': `
    await until(() => document.querySelector('.advice.restore')); await sleep(500);
    return { 1: q('.advice.restore'), 2: box([btn('Wiederherstellen')]), 3: box([btn('Verwerfen')]) }`,
  'assistant': `
    await loadDemo(); await tab('Layout'); await sleep(1200);
    const a = document.querySelector('nav.rail .assist');
    return { 1: box([a.querySelector('.ahead')]), 2: box([a.querySelector('.aideas')]), 3: box([a.querySelector('.ainput textarea')]), 4: box([a.querySelector('.awho')]), 5: box([a.querySelector('.arow button')]), 6: q('.layoutstage canvas') }`,
  'layout-editor': `
    await loadDemo(); await tab('Layout'); await sleep(3000);
    return { 1: q('.layoutview .le-panel'), 2: q('.layoutview .le-top'), 3: q('.layoutview .le-tools'), 4: q('.layoutview .le-status'), 5: q('.layoutview .le-side') }`,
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
    await panel('props');
    const lp = document.querySelector('.labelprops'); lp.scrollIntoView({ block: 'center' }); await sleep(400);
    return { 1: [Math.round(s.x - 45), Math.round(s.y - 30), 90, 60], 2: box([lp]), 3: box([btn('Bezeichner ordnen', 'aside')]) }`,
  'layout-coords': `
    await loadDemo(); await tab('Layout'); await sleep(800);
    const cv = document.querySelector('.layoutstage canvas'), B = window.__boardlab;
    const fp = B.board.footprints.find(f => f.ref === 'C1'), s = B.screen(fp.at);
    cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: s.x, clientY: s.y, button: 0, buttons: 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    cv.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: s.x, clientY: s.y, button: 0, buttons: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' }));
    await sleep(600);
    await panel('props');
    const lab = t => all('.le-panel label.field').find(l => shown(l) && l.textContent.startsWith(t));
    const pos = lab('Position X / Y'); pos.scrollIntoView({ block: 'center' }); await sleep(300);
    return { 1: box([pos, lab('Drehung')]), 2: box([lab('Nullpunkt')]), 3: [Math.round(s.x - 30), Math.round(s.y - 40), 60, 80] }`,
  'gehaeuse': `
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
    document.querySelector('main > aside').scrollTop = 0; f.scrollIntoView({ block: 'center' }); await sleep(600);
    return { 1: box([f]), 2: q('.stage .canvas'), 3: q('aside .heatsent'), 4: box([all('aside .cheat h3').find(x => x.textContent.startsWith('Vergleich')), document.querySelector('aside .heatcmp')]) }`,
  'gehaeuse-waerme-details': `
    await loadDemo(); await tab('Gehäuse'); await sleep(4000);
    const f = all('.casefeat .cfeat').find(e => e.textContent.startsWith('Wärme im Gehäuse')); f.dispatchEvent(new MouseEvent("click", { bubbles: true })); await sleep(5000);
    const hs = t => all('aside .cheat h3').find(x => x.textContent.startsWith(t));
    const sec = t => { const h = hs(t); const els = [h]; for (let n = h.nextElementSibling; n && n.tagName !== 'H3' && n.tagName !== 'DETAILS'; n = n.nextElementSibling) els.push(n); return els };
    hs('Gehäuse').scrollIntoView({ block: 'start' }); await sleep(500);
    return { 1: box(sec('Gehäuse')), 2: box(sec('Lüftung')), 3: box(sec('Prüfungen')) }`,
  'current': `
    await loadDemo(); await tab('Layout'); await sleep(1500);
    let d = await fold('Strom je');
    const s = d.querySelector('select'), opt = [...s.options].find(o => /^(VM|VIN|\\+12V|\\+24V|VBUS|\\+5V)$/i.test(o.textContent)) ?? s.options[1];
    setVal(s, opt.value); await sleep(200); setVal(d.querySelector('input[type=number]'), '4'); await sleep(200);
    await click('A setzen', '.le-side details', 1500);
    d = await fold('Strom je');
    return { 1: box([d.querySelector('.row')]), 2: q('.le-side .list.loads'), 3: q('.layoutstage canvas'), 4: box([btn('verbreitern', '.le-side details')]) }`,
  'layers-new': `
    await click('Neu', 'header', 600);
    all('.lcard').find(c => c.textContent.startsWith('4 Lagen')).click(); await sleep(400);
    return { 1: q('.dlg .dlgrow'), 2: q('.dlg .lcards'), 3: box([btn('Entwurf mit', '.dlg')]) }`,
  'layers-change': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    const seg = all('.le-count button').find(b => b.textContent === '4'); seg.click(); await sleep(700);
    return { 1: q('.le-count'), 2: q('.dlg .segs'), 3: q('.dlg .stackpic'), 4: q('.dlg .pricebox'), 5: box(all('.dlg label.field')) }`,
  'system': `
    const P = x => ({ x, y: 0, z: 0, rot: 0, flip: false }), E = (board, ref) => ({ board, ref });
    localStorage.setItem('boardlab:verbund', JSON.stringify({ path: null, saved: '', sys: { name: 'Messgerät', boards: ['Grundplatine', 'Modul', 'Anzeige'].map((name, i) => ({ id: 'p' + (i + 1), name, path: 'D:/Messgerät/' + name + '.boardlab', pose: P([0, 80, 85][i]) })), plugs: [{ a: E('p1', 'J2'), b: E('p2', 'J3') }], cables: [{ a: E('p1', 'J5'), b: E('p3', 'J6'), mode: 'straight', len: 300, area: 0.25 }] } }));
    document.querySelector('.sysbtn').click(); await until(() => all('.sysview aside .syscard').some(c => /Pins liegen aufeinander/.test(c.textContent))); await sleep(9000);
    const cards = all('.sysview aside .syscard');
    return { 1: q('.systabs'), 2: q('.syscanvas'), 3: box(cards.slice(0, 3)), 4: box([cards.find(c => /J2/.test(c.textContent) && /J3/.test(c.textContent))]) }`,
  'system-bench': `
    const P = x => ({ x, y: 0, z: 0, rot: 0, flip: false }), E = (board, ref) => ({ board, ref });
    localStorage.setItem('boardlab:verbund', JSON.stringify({ path: null, saved: '', sys: { name: 'Messgerät', boards: ['Grundplatine', 'Modul', 'Anzeige'].map((name, i) => ({ id: 'p' + (i + 1), name, path: 'D:/Messgerät/' + name + '.boardlab', pose: P([0, 80, 85][i]) })), plugs: [{ a: E('p1', 'J2'), b: E('p2', 'J3') }], cables: [{ a: E('p1', 'J5'), b: E('p3', 'J6'), mode: 'straight', len: 300, area: 0.25 }] } }));
    document.querySelector('.sysbtn').click(); await until(() => all('.sysview aside .syscard').some(c => /Pins liegen aufeinander/.test(c.textContent))); await sleep(6000);
    await click('Messen', '.systabs', 500); await until(() => document.querySelector('.sysview .wbstats')); await sleep(3000);
    return { 1: q('.sysview .wbtabs'), 2: q('.sysview .wbverdict'), 3: q('.sysview .wbstats'), 4: box(all('.sysview table').slice(0, 1)) }`,
  'length': `
    await loadDemo(); await tab('Layout'); await sleep(1500);
    await fold('Längen'); await click('Übernehmen', '.le-side details[open]', 600);
    let d = await fold('Längen'); const by = p => all('input', d).find(i => i.placeholder.startsWith(p));
    setVal(by('Neue Gruppe'), 'PWM'); await sleep(100); setVal(by('Netze:'), 'PWM_*'); await sleep(300);
    await click('Gruppe anlegen', '.le-side details', 900);
    d = await fold('Längen');
    const groups = all('.lengroup', d), form = all('.netclass', d).find(x => !x.classList.contains('lengroup')), of = t => groups.find(g => new RegExp(t).test(g.textContent + all('input', g).map(i => i.value).join()));
    return { 1: box([of('PWM')?.querySelector('.list')]), 2: box([btn('Angleichen', '.lengroup')]), 3: box([of('USB')]), 4: box([form]) }`,
  'layout-nets': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    await panel('nets'); await sleep(600);
    const row = all('table.nets tbody tr').find(t => t.querySelector('td.name')?.textContent.trim() === '+12V');
    row.querySelector('td.name').click(); await sleep(1200);
    return { 1: box([document.querySelector('.le-panel [data-tab=nets]')]), 2: q('.netpanel .filters'), 3: q('table.nets thead'), 4: box([row]), 5: q('.netpanel .netdetail'), 6: q('.layoutstage canvas') }`,
  'layout-testpoints': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    const d = await fold('Prüfpunkte');
    const s = d.querySelector('select'); setVal(s, [...s.options].find(o => o.textContent === '+3V3').value); await sleep(300);
    await click('Prüfpunkt an Netz', 'aside details', 1500);
    await fold('Prüfpunkte');
    return { 1: box(all('label.field', d)), 2: box([btn('Prüfpunkt an Netz', 'aside details')]), 3: box([d.querySelector('.advice')]), 4: q('.layoutstage canvas'), 5: box([btn('Passermarken vorschlagen', 'aside details')]) }`,
  'calc': `
    await loadDemo(); await tab('Layout'); await sleep(600);
    await click('Rechner', 'header', 900);
    const p = document.querySelector('.calcpanel'), s = p.querySelector('label.field select');
    setVal(s, [...s.options].find(o => o.textContent === '+12V').value); await sleep(700);
    const inputs = all('label.field', p).filter(l => !l.closest('.applyrule'));
    return { 1: q('.calcpanel .calctabs'), 2: box(inputs), 3: q('.calcpanel .calcres'), 4: q('.calcpanel .applyrule') }`,
  'bench': `
    await loadDemo(); await tab('Messen'); await sleep(7000); document.querySelector('main > aside').scrollTop = 0; await sleep(300);
    return {}`,
  'heat': `
    await loadDemo(); await tab('Strom & Wärme'); await sleep(1500); await click('Wärme berechnen', 'main > aside', 1000);
    await until(() => document.querySelector('main .stage .timeline')); await until(() => !/berechnen? ?…|Wärme … /.test(document.querySelector('main > aside').innerText)); await sleep(3500);
    return { 1: q('main .stage .heatkey'), 2: q('main .stage .timeline'), 3: q('main > aside') }`,
  'bom-prices': `
    await loadDemo(); await tab('Stückliste & Export'); await sleep(900);
    // die Demo hat keine LCSC-Nummern: wie ein Nutzer im JLC-Optimierer (unter der Stückliste) alle fehlenden Nummern eintragen, dann rechnet die Stückliste
    let fill; for (let i = 0; i < 360 && !fill; i++) { fill = all('main > aside button').find(b => /^Alle \\d+ fehlenden Nummern eintragen/.test(b.textContent.trim())); if (!fill) await sleep(250) }
    if (!fill) throw new Error('Knopf „Alle … fehlenden Nummern eintragen“ fehlt (JLC-Sortiment der Bibliothek nicht geladen?)');
    fill.click(); await sleep(2500);
    const sum = document.querySelector('.bomsum'); const sel = sum.querySelector('select'); setVal(sel, '50'); await sleep(900);
    // nach dem Eintragen rechnet die Seitenleiste noch nach und springt dabei nach oben: erst warten, dann scrollen
    await sleep(3000); sum.scrollIntoView({ block: 'start' }); await sleep(1200); sum.scrollIntoView({ block: 'start' }); await sleep(600);
    const heads = all('table.tbl.bom:not(.opt) thead th.pr'), body = all('table.tbl.bom:not(.opt) tbody tr').slice(0, 7).flatMap(r => [...r.querySelectorAll('td.pr')]);
    return { 1: box(all('.bomsum > div')), 2: box([sel.closest('label')]), 3: box([...heads, ...body]) }`,
  'fab-files': `
    await loadDemo(); await tab('Stückliste & Export'); await sleep(1500); await click('Dateien erzeugen und prüfen', 'main > aside', 500);
    await until(() => /Neu erzeugen und prüfen/.test(document.querySelector('main > aside').innerText)); document.querySelector('main > aside').scrollTop = 140; await sleep(500);
    return { 1: q('main > aside .fl') }`,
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
    return { 1: wide(box([d.querySelector('h2'), d.querySelector('.progress')])), 2: wide(box([d.querySelector('.rjline')])), 3: wide(box([d.querySelector('.hint')])), 4: box([b('Stoppen und behalten')]), 5: box([b('Abbrechen')]) }`,
  'open-lock': `
    await until(() => document.querySelector('.advice[role=alert]')); await tab('Layout'); await sleep(2500);
    const b = all('.advice[role=alert] .row button');
    return { 1: q('.advice[role=alert]'), 2: box([b[0]]), 3: box([b.at(-1)]), 4: q('header .boardname small span') }`,
  'update-offer': `
    await until(() => document.querySelector('.dlg.upd')); await sleep(600);
    return { 1: box([...all('.dlg.upd > h2'), all('.dlg.upd > .hint')[0]]), 2: q('.ulog.notes'), 3: box([btn('Jetzt aktualisieren', '.dlg.upd'), btn('Später', '.dlg.upd')]), 4: box([btn('Diese Version', '.dlg.upd')]), 5: q('.uset summary') }`,
  'update': `
    await loadDemo(); await sleep(2500); if (!document.querySelector('.dlg.upd')) { document.querySelector('header .uchip').click(); await sleep(800) }
    return { 1: q('header .uchip'), 2: q('.usteps'), 3: q('.uprog'), 4: q('.ulog.lines'), 5: q('.dlg.upd .dlgbtns') }`,
  'update-done': `
    await until(() => document.querySelector('.dlg.upd')); await sleep(600);
    return { 1: box([...all('.dlg.upd > h2'), all('.dlg.upd > .hint')[0]]), 2: q('.ulog.notes') }`,
  'assistant-local': `
    await loadDemo(); await tab('Ansicht'); await sleep(3000); await click('Lokal', '.assist', 1200);
    setVal(document.querySelector('.assist .awho select'), [...document.querySelectorAll('.assist .awho select option')].find(o => /einrichten/i.test(o.textContent)).value); await until(() => document.querySelector('.lsrecs')); await sleep(400);
    return { 1: q('.lshw'), 2: q('.lsrecs'), 3: box([btn('Schließen', '.dlg')?.parentElement.querySelector('.primary')]), 4: q('.assist .amode') }`,
  'assistant-local-chat': `
    await loadDemo(); await tab('Ansicht'); await sleep(3000); await click('Lokal', '.assist', 1200); document.querySelector('.assist button[title^="Groß über"]').click(); await sleep(600);
    const ta = document.querySelector('.assist .ainput textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Gib dem Netz GND die Farbe #3b82f6 und sag mir dann in einem Satz, wie viele Pads GND hat.'); ta.dispatchEvent(new Event('input', { bubbles: true })); await sleep(300);
    await click('Senden', '.assist', 1500);
    return { 1: q('.assist .amode'), 2: q('.assist .tcall'), 3: q('.assist .awho select') }`,
  'assistant-wissen-chat': `
    await loadDemo(); await tab('Ansicht'); await sleep(3000); await click('Lokal', '.assist', 1200); document.querySelector('.assist button[title^="Groß über"]').click(); await sleep(600);
    const ta = document.querySelector('.assist .ainput textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Soll ich für 12 V auf 3,3 V bei 300 mA einen LDO oder einen Schaltregler nehmen?'); ta.dispatchEvent(new Event('input', { bubbles: true })); await sleep(300);
    await click('Senden', '.assist', 1500);
    return {}`,
  'assistant-tune': `
    await loadDemo(); await tab('Ansicht'); await sleep(3000); await click('Lokal', '.assist', 1200); document.querySelector('.assist .atune').click(); await until(() => document.querySelector('.tunetasks')); await sleep(400);
    return { 1: box([document.querySelector('.tuneprog .lstext'), document.querySelector('.tuneprog .lsbar')]), 2: q('.tunetab'), 3: q('.tunetasks'), 4: q('.tunedlg .dlgbtns'), 5: q('.assist .atune') }`,
  'assistant-wissen': `
    await loadDemo(); await tab('Ansicht'); await sleep(3000); await click('Lokal', '.assist', 1200); document.querySelector('.assist .atune').click(); await until(() => document.querySelector('.wrecent')); await sleep(400);
    return { 1: q('.wfacts'), 2: box([document.querySelector('.tuneprog .lstext'), document.querySelector('.tuneprog .lsbar')]), 3: q('.wscore'), 4: q('.wrecent') }`,
  'assistant-entwurf-start': `
    document.querySelector('.assist button[aria-label="Entwerfen"]').click(); await until(() => document.querySelector('.entwurfdlg textarea')); await sleep(300);
    const ta = document.querySelector('.entwurfdlg textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'ESP32-Steuerung mit CAN-Bus und zwei Relais-Ausgängen, Versorgung 24 V von der Hutschiene, eine Status-LED'); ta.dispatchEvent(new Event('input', { bubbles: true })); await sleep(300);
    return { 1: box([ta]), 2: q('.entwurfdlg .eexamples'), 3: box([btn('Entwerfen', '.entwurfdlg')]) }`,
  'assistant-entwurf-ask': `
    await sleep(800); if (!document.querySelector('.entwurfdlg')) document.querySelector('.assist button[aria-label="Entwerfen"]').click(); await until(() => document.querySelector('.entwurfdlg .ephases')); await sleep(900);
    document.querySelector('.entwurfdlg').scrollTop = 0; await sleep(300);
    return { 1: q('.entwurfdlg .ephases'), 2: (() => { const r = q('.entwurfdlg .elog'), a = q('.entwurfdlg .aask'); return r && a && [r[0], r[1], r[2], a[1] - r[1] - 14] })(), 3: q('.entwurfdlg .aask') }`,
  'assistant-entwurf': `
    await sleep(800); if (!document.querySelector('.entwurfdlg')) document.querySelector('.assist button[aria-label="Entwerfen"]').click(); await until(() => document.querySelector('.entwurfdlg .ephases')); await sleep(900);
    const d = document.querySelector('.entwurfdlg'); d.scrollTop = d.scrollHeight; await sleep(500);
    return { 1: q('.entwurfdlg .ephases'), 2: q('.entwurfdlg .ebig'), 3: q('.entwurfdlg .eparts'), 4: q('.entwurfdlg [data-entwurf-coverage]'), 5: q('.entwurfdlg .anote:not([data-entwurf-coverage])'), 6: q('.entwurfdlg .dlgbtns button.left') }`,
  'assistant-mitdenken': `
    await sleep(800); if (!document.querySelector('.entwurfdlg')) document.querySelector('.assist button[aria-label="Entwerfen"]').click(); await until(() => document.querySelector('.entwurfdlg .ephases')); await sleep(900);
    const g = document.querySelector('.entwurfdlg .echg'); g.querySelector('button.link').click(); await sleep(400); document.querySelector('.entwurfdlg .echoose').scrollIntoView({ block: 'start' }); await sleep(400);
    return { 1: box([g.querySelector('h4')]), 2: box([...g.querySelector('.echt').querySelectorAll('.etag')]), 3: box([g.querySelector('.echc')]), 4: box([g.querySelector('.echd')]) }`,
  'assistant-mitdenken-sum': `
    await sleep(800); if (!document.querySelector('.entwurfdlg')) document.querySelector('.assist button[aria-label="Entwerfen"]').click(); await until(() => document.querySelector('.entwurfdlg .ephases')); await sleep(900);
    document.querySelector('.entwurfdlg .echsum').scrollIntoView({ block: 'end' }); document.querySelector('.entwurfdlg .echoose .aaskopts').scrollIntoView({ block: 'end' }); await sleep(400);
    return { 1: box([all('.entwurfdlg .echoose input').filter(i => i.type !== 'checkbox').at(-1)]), 2: q('.entwurfdlg .echsum'), 3: q('.entwurfdlg .echoose .aaskopts') }`,
  'assistant-entwurf-board': `
    await until(() => document.querySelector('.boardname')); await tab('Layout'); await sleep(3500);
    return {}`
}

// Bilder mit eigener Platine aus den Beispieldaten (Adresse mit ?file=…)
const FILES = { 'layout-routejob': 'Demo ohne Bahnen.kicad_pcb', 'assistant-entwurf-board': 'Entwurf.boardlab' }
// höhere Bilder, damit das Entwurfsfenster und die Wärme-Angaben ganz zu sehen sind
const HIGH = { 'verdict': 1440, 'assistant-entwurf-ask': 1120, 'assistant-entwurf': 1280, 'gehaeuse-waerme': 1500, 'sch-dup': 1200 }

// Auf manchen Rechnern (Netzlaufwerk, Fernsitzung) startet der GPU-Prozess sonst nicht
app.commandLine.appendSwitch('no-sandbox')
app.commandLine.appendSwitch('disable-gpu-sandbox')

const wait = ms => new Promise(r => setTimeout(r, ms))
const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_ENV: 'development' }
/** Werkzeug mit Electrons eigenem Node statt über npx: kill() am Ende träfe sonst nur die Shell */
const node = (...a) => spawn(process.execPath, a, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'inherit'] })
const TSX = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const run = (...a) => new Promise((ok, bad) => { const p = node(...a); p.stdout.resume(); p.on('exit', c => c ? bad(new Error(`${path.basename(a[0])} endet mit ${c}`)) : ok()) })

/** Rahmen und Nummern einzeichnen, wie sie die Hilfe zeigt */
const DRAW = marks => `(() => { const m = ${JSON.stringify(marks)}; for (const [k, r] of Object.entries(m)) { if (!r) continue;
  const x = Math.max(3, r[0] - 3), y = Math.max(3, r[1] - 3), x1 = Math.min(innerWidth - 8, r[0] + r[2] + 1), y1 = Math.min(innerHeight - 8, r[1] + r[3] + 1);
  const d = document.createElement('div'); d.className = 'docmark'; d.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;border:2.5px solid #ff7a1a;border-radius:7px;box-shadow:0 0 0 2px #0008;left:' + x + 'px;top:' + y + 'px;width:' + (x1 - x) + 'px;height:' + (y1 - y) + 'px';
  const n = document.createElement('b'); n.textContent = k; n.style.cssText = 'position:absolute;left:' + (x < 13 ? 0 : -13) + 'px;top:' + (y < 13 ? 0 : -13) + 'px;width:26px;height:26px;border-radius:50%;background:#ff7a1a;color:#111;font:700 15px/26px system-ui;text-align:center;box-shadow:0 2px 6px #000a';
  d.appendChild(n); document.body.appendChild(d) } })()`

app.whenReady().then(async () => {
  let server = null, failed = 0
  nativeTheme.themeSource = 'dark'
  const args = process.argv.slice(2), only = args.filter(a => SHOTS[a]), keep = args.find(a => a.startsWith('--stand='))?.slice(8)
  const typo = args.filter(a => /^[a-z]/.test(a) && !SHOTS[a] && !/help-shots\.cjs$/.test(a)); if (typo.length) console.error('Unbekannte Bilder: ' + typo.join(', '))
  const stand = keep ? path.resolve(keep) : fs.mkdtempSync(path.join(os.tmpdir(), 'boardlab-bilder-')), web = path.join(stand, 'web'), data = path.join(stand, 'daten')
  const used = new Set([...fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'help', 'topics.ts'), 'utf8').matchAll(/\bshot: '([a-z0-9-]+)'/g)].map(m => m[1]))
  try {
    for (const n of used) if (!SHOTS[n]) { failed++; console.error(`${n}: Die Hilfe nutzt dieses Bild, hier fehlt aber die Aufnahme`) }
    if (!fs.existsSync(path.join(web, 'index.html'))) {
      console.log('Baue die Oberfläche …')
      // Entwicklungsfassung: nur sie gibt window.__boardlab heraus (Bildschirmort von Bauteilen)
      const build = { configFile: 'vite.web.config.ts', mode: 'development', logLevel: 'error', worker: { format: 'es' }, build: { outDir: web, emptyOutDir: true } }
      await run('--input-type=module', '-e', `import { build } from 'vite'; await build(${JSON.stringify(build)})`)
      fs.rmSync(path.join(web, '_dev'), { recursive: true, force: true })
    }
    if (!fs.existsSync(path.join(data, 'entwurf.json'))) { console.log('Erzeuge die Beispieldaten …'); await run(TSX, 'tools/help-shots-data.ts', data) }
    server = node(path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'tools/help-shots-server.ts', web, data, String(PORT))
    await new Promise((ok, bad) => { server.stdout.once('data', ok); server.once('exit', () => bad(new Error(`Der Bilder-Server startet nicht (Port ${PORT} belegt?)`))) })
    fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(DOCS, { recursive: true })
    const metaFile = path.join(OUT, 'shots.json'), old = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {}, meta = {}
    // nach jedem Bild sichern: Ein abgebrochener Lauf hinterlässt sonst Bilder mit fremden Maßen
    const save = () => fs.writeFileSync(metaFile, JSON.stringify(Object.fromEntries([...used].sort().flatMap(n => meta[n] ?? old[n] ? [[n, meta[n] ?? old[n]]] : [])), null, 1))
    for (const [name, body] of Object.entries(SHOTS)) {
      if (only.length ? !only.includes(name) : !used.has(name)) continue
      const h = HIGH[name] ?? H
      // je Bild ein eigenes Fenster mit leerem Speicher: Tafeln, Themen und Sicherungen des vorigen Bilds bleiben draußen
      const win = new BrowserWindow({ width: W, height: h, useContentSize: true, enableLargerThanScreen: true, show: false, paintWhenInitiallyHidden: true, webPreferences: { partition: 'bild-' + name, backgroundThrottling: false, preload: path.join(__dirname, 'help-chat-stub.cjs'), sandbox: false, additionalArguments: ['--bild=' + name, '--daten=' + data] } })
      win.setContentSize(W, h)
      const js = code => win.webContents.executeJavaScript(`(async () => { ${HELPERS} ${code} })()`)
      // unsichtbares Fenster: Neuzeichnen erzwingen, sonst kann das Bild hinter dem Zustand der Seite zurückliegen
      const grab = async q => { let i; for (let k = 0; k < 6; k++) { win.webContents.invalidate(); i = await win.webContents.capturePage(undefined, { stayHidden: true }); await wait(100) }
        return (i.getSize().width !== W ? i.resize({ width: W, height: h, quality: 'best' }) : i).toJPEG(q) }   // Bildschirmskalierung herausrechnen
      const url = URL + (FILES[name] ? '?file=' + encodeURIComponent('/daten/' + FILES[name]) : '')
      try {
        await win.loadURL(url); await wait(1500)
        const marks = await js(body), lost = Object.keys(marks).filter(k => !marks[k])
        const jpg = await grab(88)
        await win.webContents.executeJavaScript(DRAW(marks))
        const doc = await grab(84)
        fs.writeFileSync(path.join(OUT, name + '.jpg'), jpg); fs.writeFileSync(path.join(DOCS, name + '.jpg'), doc)
        meta[name] = { w: W, h, marks: Object.fromEntries(Object.entries(marks).filter(([, r]) => r)) }
        save(); if (lost.length) failed++
        console.log(`${name}: ${Object.keys(meta[name].marks).length} Markierungen${lost.length ? ' – NICHT GEFUNDEN: ' + lost.join(', ') : ''}`)
      } catch (e) { failed++; console.error(`${name}: ${e.message}`) }
      win.destroy()
    }
    // Bilder, die kein Thema mehr zeigt, gehören weder in die Hilfe noch in die Anleitung
    for (const dir of [OUT, DOCS]) for (const f of fs.readdirSync(dir)) if (f.endsWith('.jpg') && !used.has(f.slice(0, -4))) { fs.rmSync(path.join(dir, f)); console.log('gelöscht: ' + f) }
    save()
  } catch (e) { failed++; console.error(e.message) }
  server?.kill()
  if (!keep) fs.rmSync(stand, { recursive: true, force: true })
  app.exit(failed ? 1 : 0)
})
// das Schließen des Fensters nach jedem Bild beendet das Programm nicht
app.on('window-all-closed', () => {})
