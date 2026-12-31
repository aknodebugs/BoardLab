// Wirkungsrichtung vom Steuerausgang bis zum Schalttransistor: Welcher Pegel steht in der Pause, bei Abschaltung oder im Reset am Gate, und welche
// Transistoren leiten dann? Verfolgt wird das Netz rückwärts über Widerstände, Dioden, Gate-Treiber, Logik und Transistorstufen bis zum Controller.
// Ein Urteil gibt es nur, wenn jede Stufe des Wegs bekannt ist; sonst steht der Punkt mit dem Grund in „nicht geprüft".
import { isPin, type Footprint, type Pad } from '../model'
import { driverRow, pwmRow, type Flow } from '../parts/stageParts'
import { espChip, isMcuName } from '../parts/mcuPins'
import { isRead } from '../parts/origin'
import { fetChannel, fetNets, isFet, prefix } from './derating'
import { bridgesOf } from './stageRules'
import { tools, type ValueCtx } from './valueRules'

/** L und H: fester Pegel; Z: niemand treibt und kein Widerstand legt den Pegel fest; undefined: nicht zu erkennen */
export type Level = 'L' | 'H' | 'Z' | undefined
export interface Trace { level: Level; /** Stufen vom Gate zurück zum Steuerausgang, z. B. „U2 (UCC27523D, invertiert)" */ way: string[]; refs: string[]; /** Bauteil am Anfang der Kette und warum es ruht */ from?: { f: Footprint; what: 'pwm' | 'mcu' | 'pull' }; /** warum es nicht weitergeht */ why?: string; /** Bauteil, dessen Wirkungsrichtung fehlt */ stuck?: Footprint; src: string[]; /** alle Stufen im Datenblatt nachgelesen */ sure: boolean }
/** Widerstand, der noch als Reihenwiderstand der Ansteuerung zählt; darüber legt er nur den Ruhepegel fest (Richtwert) */
const SERIES = 1000
const LOGIC = /(?<![A-Z0-9])(?:SN|CD|MC|NC7S?|M)?74[A-Z]{1,5}(?:[1-4]G)?(\d{2,4})/
const INVERTS = new Set(['04', '05', '06', '14', '19', '240', '540']), FOLLOWS = new Set(['07', '17', '34', '125', '126', '241', '244', '541'])
const flip = (l: Level): Level => l === 'L' ? 'H' : l === 'H' ? 'L' : l

/** Kanalzeichen eines Anschlusses: OUTA, 1OUT, OUT_B, INB+ → A, 1, B; ohne Zeichen '' */
const chan = (r: string) => { const t = r.replace(/OUTPUT|INPUT|OUT|IN|NON|INV|[+\-#/\\_.]/g, ''); return /^[A-D1-6]$/.test(t) ? t : t === '' || t === 'H' || t === 'L' || t === 'V' ? t === 'V' ? '' : t : undefined }
const OUTS = /^(V?OUT(PUT)?_?[A-DHL1-4]?|[A-D1-4]_?OUT|O[AB12])$/, INS = /^(IN(PUT)?_?[A-DHL1-4]?[+\-#]?|[#/N]?IN_?[A-D1-4]?[+\-#]?|[A-D1-4]_?IN[+\-#]?|I[AB12])$/
/** Ausgänge der Halbbrückentreiber: Was sie in der Pause tun, hängt an Eingängen, Freigabe und Totzeitlogik des Bausteins */
const BRIDGE_OUT = /^(H[OIG]|LO|LG|[HL]O_?[A-C1-3]|G[HL]_?[A-C1-3]|[HL]GATE\d?|DR[HL]\d?|TG\d?|BG\d?|[UL]GATE\d?|DRV[HL]\d?)$/

export function tracer(x: Pick<ValueCtx, 'limits'>): (gate: number, self: Footprint) => Trace {
  const c = x.limits, { text, role, isR, at, resAt, rail } = tools(c), clean = (f: Footprint, p: Pad) => role(f, p).toUpperCase().replace(/^N(?=IN\b)/, '#')
  const dead = (why: string, stuck?: Footprint): Trace => ({ level: undefined, way: [], refs: [], why, stuck, src: [], sure: false })
  /** Pegel, den die Widerstände allein festlegen: zur Masse oder einer negativen Schiene L, zur Schiene H; gegeneinander nicht zu entscheiden */
  const pulled = (nets: number[]): { level: Level; ref?: string } => {
    const l = nets.flatMap(n => resAt(n).filter(r => !nets.includes(r.to))).flatMap(r => c.gnd(r.to) || (c.v(r.to) ?? 0) < 0 ? [{ l: 'L' as Level, r }] : rail(r.to) !== undefined ? [{ l: 'H' as Level, r }] : []), s = [...new Set(l.map(q => q.l))]
    return s.length === 1 ? { level: s[0], ref: l[0].r.f.ref } : { level: s.length ? undefined : 'Z' }
  }
  const walk = (net: number, self: Footprint, depth: number): Trace => {
    if (depth > 6) return dead('Kette zu lang')
    if (c.gnd(net) || (c.v(net) ?? 0) < 0 && !c.sw(net)) return { level: 'L', way: [`fest an ${c.name(net)}`], refs: [], src: [], sure: true }
    if (rail(net) !== undefined) return { level: 'H', way: [`fest an ${c.name(net)}`], refs: [], src: [], sure: true }
    // Netz samt allem hinter kleinen Widerständen und Dioden
    const nets = [net]; for (const n of nets) for (const f of at(n)) if (f !== self && c.nets(f).length === 2 && (isR(f) && (resAt(n).find(r => r.f === f)?.ohm ?? 1e9) <= SERIES || /^(FB|JP|SJ|NT)$/.test(prefix(f)) || /^(D|ZD)$/.test(prefix(f)))) { const m = c.far(f, n)[0]; if (!c.gnd(m) && rail(m) === undefined && (c.v(m) ?? 0) >= 0 && !nets.includes(m) && nets.length < 12) nets.push(m) }
    const found: Trace[] = []
    for (const n of nets) for (const { f, pad } of c.on(n)) {
      if (f === self || f.dnp) continue
      const t = text(f), r = clean(f, pad)
      if (isFet(c, f)) {
        const q = fetNets(c, f), ch = fetChannel(c, f); if (q.d !== n || !q.g || !q.s || q.g === n) continue
        if (!ch) return dead(`Kanalart von ${f.ref} nicht bekannt`)
        // Der Schalttransistor selbst (Drain an der Last) gehört nicht zur Ansteuerung
        const up = walk(q.g, f, depth + 1), on = up.level && up.level !== 'Z' ? up.level === (ch === 'N' ? 'H' : 'L') : undefined, side: Level = c.gnd(q.s) ? 'L' : rail(q.s) !== undefined ? 'H' : undefined
        found.push({ ...up, level: on === undefined ? undefined : on ? side : pulled(nets).level, way: [...up.way, `${f.ref}`], refs: [f.ref, ...up.refs] }); continue
      }
      if (/^(Q|T)$/.test(prefix(f)) && [...c.roles(f).values()].some(v => /^(B|BASE)$/.test(v))) {
        const by = (re: RegExp) => f.pads.find(p => p.net && re.test(role(f, p)))?.net, b = by(/^(B|BASE)$/), k = by(/^(C|COLLECTOR)$/), e = by(/^(E|EMITTER)$/); if (!b || !k || !e || n === b) continue
        const low = c.gnd(e) || (c.v(e) ?? 1) < 0, high = rail(e) !== undefined
        if (n === e) { const up = walk(b, f, depth + 1); found.push({ ...up, way: [...up.way, `${f.ref} (Folger)`], refs: [f.ref, ...up.refs] }) }
        else if (n === k && (low || high)) { const up = walk(b, f, depth + 1), on = up.level === 'Z' ? false : up.level ? up.level === (low ? 'H' : 'L') : undefined; found.push({ ...up, level: on === undefined ? undefined : on ? low ? 'L' : 'H' : pulled(nets).level, way: [...up.way, `${f.ref} (kehrt um)`], refs: [f.ref, ...up.refs] }) }
        continue
      }
      if (!c.isIC(f)) continue
      const pwm = pwmRow(t); if (pwm) { if (pwm.out.test(r.replace(/\s/g, ''))) found.push({ level: pwm.rest, way: [`${f.ref} (${f.value}) ${r}, in jeder Pause ${pwm.rest === 'L' ? 'low' : 'high'}`], refs: [f.ref], from: { f, what: 'pwm' }, src: [pwm.src], sure: isRead(pwm.src) }); continue }
      if (espChip(f) || isMcuName(f)) { const p = pulled(nets); found.push({ level: p.level, way: [`${f.ref} (${f.value}) im Reset hochohmig${p.ref ? `, ${p.ref} zieht ${p.level === 'L' ? 'nach low' : 'nach high'}` : ''}`], refs: [f.ref, ...(p.ref ? [p.ref] : [])], from: { f, what: 'mcu' }, src: [], sure: true }); continue }
      const lg = LOGIC.exec(t)
      if (lg) {
        if (!/^\d?N?Y\d?[A-D]?$|^O\d$|^OUT/.test(r)) continue
        const k = r.replace(/[^\dA-D]/g, ''), dir: Flow | undefined = INVERTS.has(lg[1]) ? -1 : FOLLOWS.has(lg[1]) ? 1 : undefined, i = f.pads.find(p => p.net && isPin(p) && (clean(f, p) === `${k}A` || clean(f, p) === `A${k}` || !k && /^(A|IN)$/.test(clean(f, p)))); if (!dir || !i) return dead(`Verknüpfung in ${f.ref} (${f.value}) wird nicht verfolgt`)
        const up = walk(i.net, f, depth + 1); found.push({ ...up, level: dir < 0 ? flip(up.level) : up.level, way: [...up.way, `${f.ref} (${f.value}${dir < 0 ? ', invertiert' : ''})`], refs: [f.ref, ...up.refs] }); continue
      }
      // Gate-Treiber: Kanal am Ausgang, dazu der Eingang mit demselben Kanalzeichen
      const pin = r.replace(/\s/g, ''); if (BRIDGE_OUT.test(pin)) return dead(`Ruhepegel des Brückentreibers ${f.ref} (${f.value}) nicht hinterlegt`)
      if (!OUTS.test(pin) && !/^OUT[HL]?$/.test(pin)) continue
      const k = /^OUT[HL]$/.test(pin) ? '' : chan(pin), ins = f.pads.filter(p => p.net && isPin(p) && INS.test(clean(f, p).replace(/\s/g, '')) && chan(clean(f, p).replace(/\s/g, '')) === k), row = driverRow(t)
      if (k === undefined || !ins.length) continue
      // Zwei Eingänge je Kanal: Der fest beschaltete gibt nur frei, der andere steuert
      const free = ins.filter(p => !c.gnd(p.net) && rail(p.net) === undefined), i = free.length === 1 ? free[0] : ins.length === 1 ? ins[0] : undefined; if (!i) return dead(`Eingänge von ${f.ref} nicht eindeutig`)
      const name = clean(f, i), named: Flow | undefined = ins.length > 1 ? /[-#]$|^[#/]/.test(name) ? -1 : 1 : /^[#/]|#$/.test(name) ? -1 : undefined, flow = named ?? (row ? row.flow[/^[B2]$/.test(k) ? 1 : 0] : undefined)
      if (!flow) return dead(`Wirkungsrichtung von ${f.ref} (${f.value}) nicht hinterlegt`, f)
      const up = walk(i.net, f, depth + 1), level = up.level === 'Z' ? row?.idle ? 'L' : undefined : flow < 0 ? flip(up.level) : up.level
      found.push({ ...up, level, way: [...up.way, `${f.ref} (${f.value}, ${flow < 0 ? 'invertiert' : 'nicht invertierend'})`], refs: [f.ref, ...up.refs], src: [...up.src, ...(named || !row ? [] : [row.src])], sure: up.sure && (named !== undefined || isRead(row!.src)), ...(up.level === 'Z' && !row?.idle ? { why: `Eingang von ${f.ref} im Reset offen` } : {}) })
    }
    if (!found.length) { const p = pulled(nets); return p.level === 'L' || p.level === 'H' ? { level: p.level, way: [`${p.ref} zieht nach ${p.level === 'L' ? 'low' : 'high'}`], refs: [p.ref!], src: [], sure: true, from: { f: c.parts.find(f => f.ref === p.ref)!, what: 'pull' } } : { level: p.level, way: [], refs: [], why: 'keine Ansteuerung gefunden', src: [], sure: false } }
    const lv = new Set(found.map(f => f.level)); if (lv.size > 1) return dead('mehrere Ansteuerungen mit verschiedenem Ruhepegel')
    return found.find(f => f.level === undefined) ?? found.sort((a, b) => +(b.from?.what === 'pwm') - +(a.from?.what === 'pwm'))[0]
  }
  return (gate, self) => walk(gate, self, 0)
}

export function driveRules(x: ValueCtx): void {
  const { limits: c, add, open } = x, { at, low, rail } = tools(c), trace = tracer(x)
  const fets = c.parts.filter(f => isFet(c, f)).flatMap(f => { const q = fetNets(c, f), ch = fetChannel(c, f); return q.g && q.d && q.s && q.d !== q.s ? [{ f, g: q.g, d: q.d, s: q.s, ch }] : [] })
  const memo = new Map<number, Trace>(), stage = fets.map(q => { const t = memo.get(q.g) ?? trace(q.g, q.f); memo.set(q.g, t); return { ...q, t, on: q.ch && t.level && t.level !== 'Z' ? t.level === (q.ch === 'N' ? 'H' : 'L') : undefined } })
  /** Schaltet dieser Transistor eine Spule oder einen Übertrager zwischen Schiene und Masse? Dauernd eingeschaltet ist das ein Kurzschluss */
  const winding = (q: typeof stage[number]) => { const [n, end] = low(q.s) && !low(q.d) ? [q.d, true] : rail(q.d) !== undefined || rail(q.s) !== undefined ? [rail(q.d) !== undefined ? q.s : q.d, false] : [0, false]; return n ? at(n).find(f => /^(L|T|TR|XF)$/.test(prefix(f)) && !isFet(c, f) && c.nets(f).some(m => m !== n && (end ? rail(m) !== undefined || c.nets(f).length > 2 : true))) : undefined }
  const told = new Set<string>(), title = (l: typeof stage) => l.map(q => q.f.ref).slice(0, 6).join(', ') + (l.length > 6 ? ` und ${l.length - 6} weitere` : '')
  // ---------------------------------------------------------------- PWM-Controller: In der Pause muss jeder Schalter sperren
  // Transistoren, die selbst Teil einer Ansteuerung sind, schalten keine Last
  const inner = new Set(stage.flatMap(q => q.t.refs)), bridges = bridgesOf(c)
  const bad = stage.filter(q => q.on && q.t.from?.what === 'pwm' && q.t.refs.length > 1 && !inner.has(q.f.ref))
  const groups = new Map<string, typeof stage>(); for (const q of bad) { const k = q.t.refs[0]; (groups.get(k) ?? groups.set(k, []).get(k)!).push(q) }
  for (const [ref, l] of groups) {
    const shorted = bridges.some(b => l.some(q => q.s === b.mid && q.d === b.top) && l.some(q => q.d === b.mid && q.s === b.bot)), coil = l.map(winding).find(Boolean), legs = new Set(l.map(q => q.d)).size > 1 && new Set(l.map(q => q.s)).size === 1
    // Der untere Schalter eines Abwärtswandlers darf in der Pause leiten, solange der obere sperrt
    if (!shorted && l.every(q => bridges.some(b => b.mid === q.d || b.mid === q.s))) continue
    const t = l[0].t; l.forEach(q => told.add(q.f.ref))
    add(t.sure ? 'error' : 'warn', 'gate-rest', `${ref}: ${title(l)} ${l.length > 1 ? 'leiten' : 'leitet'} in jeder Schaltpause`, `Weg vom Controller zum Gate: ${t.way.join(' → ')} → ${l[0].f.ref} (${l[0].ch}-Kanal). Damit ${l.length > 1 ? 'leiten die Transistoren' : 'leitet der Transistor'}, solange der Controller nichts ausgibt: in jeder Pause, beim Anlauf und nach einer Abschaltung.${shorted ? ' Oberer und unterer Transistor leiten zugleich, das schließt die Versorgung kurz.' : legs ? ` ${[...new Set(l.map(q => c.name(q.d)))].join(' und ')} sind dann zugleich eingeschaltet. An einem Übertrager heben sich beide Wicklungshälften auf, er wirkt als Kurzschluss.` : coil ? ` ${coil.ref} liegt dann dauernd an der Versorgung und geht in die Sättigung.` : ''} Einen Treiber mit der anderen Wirkungsrichtung einsetzen (gleiche Reihe, andere Endziffer) oder die Umkehr entfernen.`, [...new Set(t.src)].join('; '), [...new Set([ref, ...l.map(q => q.f.ref), ...t.refs])])
  }
  // ---------------------------------------------------------------- Halbbrücke am Controller mit Firmware: im Reset dürfen nicht beide leiten
  for (const b of bridges) {
    const hi = stage.find(q => q.s === b.mid && q.d === b.top), lo = stage.find(q => q.d === b.mid && q.s === b.bot); if (!hi?.on || !lo?.on || told.has(hi.f.ref)) continue
    add(hi.t.sure && lo.t.sure ? 'error' : 'warn', 'gate-rest', `${hi.f.ref} und ${lo.f.ref} leiten beide, solange der Controller im Reset ist`, `Gate von ${hi.f.ref}: ${hi.t.way.join(' → ')}. Gate von ${lo.f.ref}: ${lo.t.way.join(' → ')}. Beide Transistoren der Brücke an ${c.name(b.mid)} sind damit eingeschaltet und schließen ${c.name(b.top)} kurz. Ruhepegel an einem der Gates umkehren.`, [...new Set([...hi.t.src, ...lo.t.src])].join('; ') || 'Ausgänge eines Controllers sind im Reset hochohmig; dann entscheiden die Widerstände', [...new Set([hi.f.ref, lo.f.ref, ...hi.t.refs, ...lo.t.refs])]); told.add(hi.f.ref)
  }
  // ---------------------------------------------------------------- Parallele Transistoren mit entgegengesetzter Ansteuerung
  for (const q of stage) for (const o of stage) if (q.f.ref < o.f.ref && q.d === o.d && q.s === o.s && q.g !== o.g && q.ch === o.ch && q.on !== undefined && o.on !== undefined && q.on !== o.on && q.t.from?.f === o.t.from?.f) add('warn', 'gate-rest', `${q.f.ref} und ${o.f.ref} liegen parallel, werden aber gegensinnig angesteuert`, `${q.f.ref}: ${q.t.way.join(' → ')}. ${o.f.ref}: ${o.t.way.join(' → ')}. Parallele Transistoren müssen gemeinsam schalten.`, 'Plausibilität der Ansteuerung', [q.f.ref, o.f.ref])
  // ---------------------------------------------------------------- Lasten, die schon im Reset eingeschaltet sind: nur zur Kenntnis
  const early = stage.filter(q => q.on && q.t.from?.what === 'mcu' && !told.has(q.f.ref) && !bridges.some(b => b.mid === q.d || b.mid === q.s))
  if (early.length) add('info', 'gate-rest', `${title(early)}: schon eingeschaltet, solange der Controller im Reset ist`, `${early.slice(0, 6).map(q => `${q.f.ref}: ${q.t.way.join(' → ')}`).join('. ')}. Für eine Versorgung, die von allein da sein soll, ist das richtig. Für Motoren, Heizungen und Ventile gehört der Ruhepegel umgekehrt.`, 'Ausgänge eines Controllers sind im Reset hochohmig; dann entscheiden die Widerstände', early.map(q => q.f.ref))
  // ---------------------------------------------------------------- Was fehlt: Schalter an Brücken und Wicklungen, deren Ansteuerung sich nicht verfolgen lässt, und Treiber, deren Wirkungsrichtung niemand kennt
  const dark = new Map<string, string[]>(); for (const q of stage) if (q.on === undefined && !q.t.stuck && !inner.has(q.f.ref) && (winding(q) || bridges.some(b => b.mid === q.d || b.mid === q.s))) { const why = !q.ch ? 'Kanalart nicht bekannt' : q.t.why ?? 'Ruhepegel nicht festgelegt'; (dark.get(why) ?? dark.set(why, []).get(why)!).push(q.f.ref) }
  for (const [why, refs] of dark) open.push({ what: 'Pegel am Gate in Pause und Reset', why: `${why}${refs.length > 1 ? `, betrifft ${refs.slice(0, 8).join(', ')}${refs.length > 8 ? ' …' : ''}` : ''}`, ref: refs[0] })
  for (const f of new Set(stage.flatMap(q => q.t.stuck ? [q.t.stuck] : []))) open.push({ what: 'Wirkungsrichtung des Gate-Treibers', why: 'nicht hinterlegt: im Datenblatt nachsehen, ob die Ausgänge dem Eingang folgen oder umgekehrt stehen', ref: f.ref })
}

/** Je Regel: was verglichen wird und mit welcher Grenze (für RULE_INFO in review.ts) */
export const DRIVE_INFO: Record<string, [checked: string, limit: string]> = {
  'gate-rest': ['Pegel am Gate in der Schaltpause, bei Abschaltung und im Reset, vom Controller über Treiber und Transistorstufen verfolgt', 'Schalter an Spulen und Übertragern sperren, in einer Brücke höchstens einer']
}
