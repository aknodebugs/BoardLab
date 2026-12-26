// Überspannungsschutz am Eingang gegen die Bauteile dahinter. Eine Schutzdiode begrenzt beim Stoß nicht auf ihre Sperrspannung, sondern auf
// die Klemmspannung (SMAJ28CA: 45,4 V). Was am selben Eingangsast weniger verträgt, geht trotz Schutzdiode kaputt.
import type { Footprint } from '../model'
import { capKind, diodeLimits, fetChannel, fetNets, isFet, prefix, ratedVolts, show, tvsLimits, type LimitCheck, type LimitCtx } from './derating'
import { isBidir } from './diodes'
import { polarityFet } from './feeds'
import { STEPPERS } from '../design/io'
import { stepperOf } from './plugRules'
import { padRoles, regulatorNets } from './voltages'

interface Weak { f: Footprint; stress: number; lim: number; why: string }
/** nets = alles, was am Eingang ohne Schalter oder Regler dazwischen hängt; tvs = Schutzbauteile daran; v = höchste Betriebsspannung */
export function clampCheck(c: LimitCtx, nets: number[], tvs: Footprint[], v: number | undefined, input: string): Partial<LimitCheck> {
  const known = tvs.map(f => ({ f, vc: tvsLimits(f)?.model?.par.Vc?.max })).filter((x): x is { f: Footprint; vc: number } => !!x.vc).sort((a, b) => a.vc - b.vc)[0]
  if (!known) return { missing: `Klemmspannung von ${tvs.map(f => `${f.ref} (${f.value})`).join(', ')} nicht bekannt`, detail: `Ob die Teile hinter ${input} den Stoß überstehen, zeigt nur das Datenblatt.` }
  const { f: d, vc } = known, both = isBidir(d), at = new Set(nets), list: Weak[] = [], blind = new Set<string>()
  const put = (f: Footprint, stress: number, lim: number | undefined, why: string) => { if (list.some(x => x.f === f)) return; if (lim) list.push({ f, stress, lim, why }); else blind.add(f.ref) }
  for (const n of nets) for (const { f, pad } of c.on(n)) {
    const p = prefix(f), data = c.data(f)
    if (tvs.includes(f)) continue
    if (isFet(c, f)) {
      const x = fetNets(c, f); if (!x.d || !x.s) { blind.add(f.ref); continue }
      // Ein positiver Stoß geht durch die Body-Diode, ein negativer sperrt: Der Eingang liegt bei −Uc, die Kondensatoren halten die Source oben
      if (polarityFet(c, f, x.d) !== undefined) { if (x.d === n && both && v === undefined && vc <= (data?.vdsMax ?? 0)) blind.add(`${f.ref} (bei negativem Stoß kommt die Betriebsspannung dazu, die nicht bekannt ist)`); else if (x.d === n) put(f, both ? vc + (v ?? 0) : (v ?? 0) + 1, data?.vdsMax, both ? `Drain-Source bei negativem Stoß: Klemmspannung${v ? ` + ${show(v, 'V')} Betriebsspannung` : ''}` : 'Drain-Source bei negativem Stoß') }
      else put(f, vc, data?.vdsMax, 'Drain-Source')
    } else if (/^C/.test(p)) {
      const u = ratedVolts(f)?.v, k = capKind(c, f); if (u && c.far(f, n).some(c.gnd)) put(f, vc, u * (k === 'keramik' || k === 'folie' ? 2.5 : 1.15), k === 'keramik' || k === 'folie' ? 'kurzzeitig 2,5-fache Nennspannung (Prüfspannung nach IEC 60384-22)' : 'kurzzeitig 1,15-fache Nennspannung (IEC 60384-4)')
    } else if (/^(D|CR)$/.test(p)) {
      const m = c.far(f, n)[0]; if (both && m && at.has(m)) put(f, vc + (v ?? 0), diodeLimits(c, f)?.vr, 'Sperrspannung bei negativem Stoß')
    } else if (stepperOf(f)) {
      if (/^VMOT$/.test(c.roles(f).get(pad.num) ?? '')) put(f, vc, STEPPERS[stepperOf(f)!].vAbs, 'höchste Motorspannung des Moduls')
    } else if (c.isIC(f)) {
      const g = regulatorNets(c.board, f, c.gnd, c.roles(f)); if (g && g.inp !== n) continue
      if (g || /^(P?VIN|V?IN|VCC|VDD|VS|VM|V\+|VBB|VSUP|VBAT)\d?$/.test(padRoles(c.board, f).get(pad.num) ?? '')) put(f, vc, g ? data?.vinMax : data?.vPeak ?? data?.vccMax ?? data?.vinMax, data?.vPeak && !g ? 'kurzzeitig zulässig (Absolute Maximum Ratings)' : 'höchste Eingangsspannung')
      else blind.add(f.ref)
    }
  }
  // Schalter nach Masse, deren Last am Eingang hängt: gesperrt steht der Stoß über Last oder Freilaufdiode am Drain
  for (const f of c.parts) {
    if (!isFet(c, f) || fetChannel(c, f) === 'P' || list.some(x => x.f === f)) continue
    const x = fetNets(c, f); if (!x.d || !x.s || !c.gnd(x.s) || at.has(x.d)) continue
    if (c.on(x.d).some(q => q.f !== f && !c.isIC(q.f) && !isFet(c, q.f) && !/^(C|R|TP)$/.test(prefix(q.f)) && c.far(q.f, x.d!).some(m => at.has(m)))) put(f, vc, c.data(f)?.vdsMax, 'Drain-Source, Last am Eingang')
  }
  const bad = list.filter(x => x.stress > x.lim * 1.0005).sort((a, b) => b.stress / b.lim - a.stress / a.lim), head = `${d.ref} (${d.value}) begrenzt einen Stoß an ${input} erst bei ${show(vc, 'V')}`
  const say = (l: Weak[]) => l.slice(0, 6).map(x => `${x.f.ref} (${x.f.value}) ${show(x.lim, 'V')}${x.stress !== vc ? ` bei ${show(x.stress, 'V')}` : ''}, ${x.why}`).join('; ')
  const source = 'Klemmspannung beim Stoßstrom 10/1000 µs: Vishay 88390 (SMAJ, SMBJ und SMCJ mit denselben Spannungen); Grenzen aus der Bauteildatenbank. Kleinere Stöße klemmen etwas tiefer'
  if (bad.length) return { state: 'warn', value: bad[0].stress, limit: bad[0].lim, source, refs: [d.ref, ...bad.map(x => x.f.ref)], title: `${d.ref}: Schutzdiode begrenzt erst bei ${show(vc, 'V')}, ${bad.every(x => x.stress > vc + 0.5) ? `mit der Betriebsspannung liegen bis zu ${show(bad[0].stress, 'V')} an. ` : ''}${bad.slice(0, 4).map(x => x.f.ref).join(', ')} ${bad.length === 1 ? 'verträgt' : 'vertragen'} weniger`, detail: `${head}. Weniger vertragen: ${say(bad)}.${blind.size ? ` Grenze nicht bekannt: ${[...blind].slice(0, 6).join(', ')}.` : ''}`, todo: 'Bauteile hinter dem Eingang mit höherer Spannungsgrenze nehmen oder eine Begrenzung davor setzen. Eine kleinere Schutzdiode hilft nur, solange ihre Sperrspannung über der höchsten Betriebsspannung bleibt.' }
  if (blind.size || !list.length) return { value: vc, source, missing: blind.size ? `nicht zu beurteilen: ${[...blind].slice(0, 6).join(', ')}` : 'keine Bauteile mit bekannter Spannungsgrenze am Eingang', detail: `${head}.` }
  const w = list.sort((a, b) => b.stress / b.lim - a.stress / a.lim)[0]
  return { state: 'ok', value: w.stress, limit: w.lim, source, detail: `${head}, das schwächste Teil dahinter verträgt ${say([w])}.` }
}
