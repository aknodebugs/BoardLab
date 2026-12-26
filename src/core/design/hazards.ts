// Warnungen des Plans, die einen Schaden, einen Ausfall oder eine Verletzung bedeuten können. Sie stehen im Urteil als offener Punkt, bis der Nutzer
// sie mit Begründung hinnimmt (accept_warning, keys ["risk"]). Umgekehrte Beweislast: Jede Warnung zählt, außer sie ist hier als harmlos geführt.
import type { DesignPlan } from './plan'

/** Hinweise zur Lesart, zur Firmware oder zu etwas, das an anderer Stelle nachgemessen wird */
const HARMLESS = /^(?:Im Auftrag steht|Große Ströme|Die Motoren brauchen eine eigene Versorgung|Signaleingang am|Strommessung: Gewünscht|Ein Quarz|Der Rahmen mit Armen|AMS1117: im Mittel|LED-Streifen: |Akku: Unter|Pufferkondensator)|SPI-Schnittstelle läuft|nicht eingesetzt\.$/
const de = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
/** open: Punkte, die schon in der Abdeckung stehen – nicht doppelt führen */
export function hazards(plan: DesignPlan, open: readonly string[] = []): string[] {
  const r = plan.req, has = (re: RegExp) => plan.blocks.some(b => re.test(b.block.id)), out: string[] = []
  const known = open.map(o => o.replace(/\s*\(.*$/, '').toLowerCase()).filter(l => l.length > 4)
  for (const w of plan.warnings) if (!HARMLESS.test(w) && !plan.blocking.includes(w) && !known.some(l => w.toLowerCase().startsWith(l)) && !(/^Akkuleitung absichern/.test(w) && known.some(l => /kurzschlussschutz/.test(l)))) out.push(w.replace(/\.$/, ''))
  if (has(/^estop/)) {
    const list = plan.decisions.filter(d => d.topic === 'Not-Aus').flatMap(d => d.risks), pick = (re: RegExp, text: string) => (list.find(x => re.test(x)) ?? text).replace(/\.$/, '')
    out.push(`Not-Aus: ${pick(/versorgung der antriebe/i, 'Die Versorgung der Antriebe bleibt an; ein durchlegierter Leistungstransistor wird so nicht abgeschaltet')}`)
    out.push(`Not-Aus: ${pick(/zertifiz/i, 'Keine zertifizierte Sicherheitsfunktion')}`, `Not-Aus: ${pick(/entriegel|von selbst anl/i, 'Nach dem Entriegeln darf nichts von selbst anlaufen: in der Firmware neu starten lassen')}`)
  }
  const text = r.summary.toLowerCase(), heat = /heiz|ofen|kochplatte|lötstation|sauna/.test(text.replace(/(?:ohne|keine?)\s+heiz\w*/g, ' '))
  if (heat && r.features.includes('load')) out.push('Heizung: Bleibt der Schalter oder die Firmware hängen, heizt sie ungebremst weiter – zusätzlich eine Thermosicherung oder einen Temperaturwächter in die Heizleitung setzen')
  // Motor direkt am Eingang, der höher liegen kann als seine Nennspannung
  const top = r.power.vMax, mv = r.motorVoltage
  if (mv && has(/^motor/) && !has(/^j_vmot/) && top > mv * 1.15) out.push(`Motor: ${de(mv)} V Nennspannung, am Eingang liegen bis zu ${de(top)} V – das Tastverhältnis in der Firmware auf höchstens ${Math.floor(mv / top * 100)} % begrenzen, sonst überhitzt er`)
  return [...new Set(out)]
}
