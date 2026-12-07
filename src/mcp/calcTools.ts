// MCP-Werkzeuge der Rechner (Leiterbahn, Via, Impedanz, Abstand, Widerstände) sowie Lagenaufbau und Differenzpaar.
// Eigene Datei, damit die Werkzeugliste in tools.ts kurz bleibt; registriert über dieselbe tool()-Hilfe.
import { z } from 'zod'
import type { Session } from './session'

type Shape = Record<string, z.ZodTypeAny>
export type ToolFn = <T extends Shape>(name: string, description: string, shape: T, run: (a: z.infer<z.ZodObject<T>>) => unknown, readOnly?: boolean) => void

export function registerCalcTools(tool: ToolFn, s: Session) {
  tool('calc_trace', 'Rechner Leiterbahn und Via nach IPC-2221: nötige Breite für einen Dauerstrom (auf 0,05 mm gerundet als Regelwert), mit Länge auch Widerstand, Spannungsabfall und Verlust; dazu was ein Via trägt und wie viele es braucht. Kupfer und Platinendicke aus dem offenen Projekt, sonst 35 µm außen, 17,5 µm innen und 1,6 mm; inner gilt nur bei Platinen mit Innenlagen. Breiten und Ströme hier ausrechnen statt schätzen.',
    {
      current: z.number().positive().describe('Dauerstrom in A'), temp_rise: z.number().positive().optional().describe('zulässige Erwärmung der Bahn über die Umgebung in °C (= K), Standard 10. „bei 20 °C Erwärmung" heißt temp_rise: 20'),
      copper_um: z.number().positive().optional().describe('Kupferdicke in µm (17,5 / 35 / 70)'), inner: z.boolean().optional().describe('Innenlage (kühlt schlechter); auf 2 Lagen wird außen gerechnet'),
      length_mm: z.number().positive().optional().describe('Länge der Bahn für Widerstand und Abfall'), ambient_c: z.number().optional().describe('Umgebung in °C, Standard 25'),
      via_drill: z.number().positive().optional().describe('Via-Bohrung in mm'), plating_um: z.number().positive().optional().describe('Hülsendicke in µm, Standard 18 (JLC-Mindestmaß)'), via_length_mm: z.number().positive().optional()
    }, a => s.calcTrace(a), true)
  tool('calc_impedance', 'Rechner Impedanz: Breite für einen Ziel-Wellenwiderstand (target_ohm) oder Ω für eine Breite (width), einzeln oder als Differenzpaar (differential, gap). Mit layer aus dem Lagenaufbau des Projekts (Mikrostreifen außen über der nächsten Fläche, Streifenleiter innen zwischen zwei Flächen), sonst aus height/er. Formeln: Hammerstad-Jensen, Wheeler/Wadell, IPC-2141A (Paare); etwa ±5 %.',
    {
      layer: z.string().optional().describe('"top", "bottom" oder z. B. "In2.Cu" – braucht ein offenes Projekt'), differential: z.boolean().optional(), target_ohm: z.number().positive().optional().describe('z. B. 50 einzeln, 90 USB, 100 Ethernet/LVDS'),
      width: z.number().positive().optional().describe('Breite in mm (statt target_ohm)'), gap: z.number().positive().optional().describe('freier Spalt im Paar in mm'),
      structure: z.enum(['microstrip', 'stripline']).optional().describe('ohne layer: Bahn außen über Fläche oder innen zwischen zwei Flächen'),
      height: z.number().positive().optional().describe('ohne layer: Abstand Bahn ↔ Fläche in mm (beim Streifenleiter nach oben)'), height2: z.number().positive().optional().describe('Streifenleiter: Abstand nach unten, Standard wie height'),
      er: z.number().min(1).optional().describe('Dielektrizitätszahl, Standard 4,5'), copper_um: z.number().positive().optional()
    }, a => s.calcImpedance(a), true)
  tool('calc_clearance', 'Rechner Abstand nach Spannung: Mindestabstand zwischen Leitern nach IPC-2221A Tab. 6-1 für außen ohne Lack (outer), außen mit Lack (coated), innen (inner) und außen über 3050 m Höhe (high); bei Netzspannung zusätzlich Kriech- und Luftstrecke nach IEC 60664-1.',
    { volts: z.number().describe('Spannung zwischen den Leitern in V'), ac: z.boolean().optional().describe('Wechselspannung als Effektivwert (Spitze = ×√2)'), where: z.enum(['outer', 'coated', 'inner', 'high']).optional() }, a => s.calcClearance(a), true)
  tool('calc_resistors', 'Normwerte für Widerstände (E6 … E96): nächster Wert zu value, Spannungsteiler aus vin und vout oder Rückführung eines Reglers aus vref und vout (R1 oben, R2 unten), jeweils mit Abweichung und Querstrom.',
    {
      series: z.enum(['E6', 'E12', 'E24', 'E48', 'E96']).optional().describe('Standard E24'), value: z.union([z.string(), z.number()]).optional().describe('z. B. 5000, "4k7", "5,1 k"'),
      vin: z.number().positive().optional(), vout: z.number().positive().optional(), vref: z.number().positive().optional().describe('Referenz des Reglers, z. B. 0.6, 0.8, 1.25'),
      sum_ohm: z.number().positive().optional().describe('R1 + R2 etwa (Standard 20 k beim Teiler, 100 k bei der Rückführung)'), count: z.number().int().min(1).max(20).optional()
    }, a => s.calcResistors(a), true)
  tool('set_stackup', 'Lagenaufbau des Projekts wählen (Grundlage für calc_impedance), z. B. JLC04161H-3313 auf 4 Lagen oder JLC06161H auf 6 Lagen. Setzt das Innenkupfer auf den Tabellenwert; 2-oz-Außenkupfer bleibt. Mit preview: true nur ansehen. get_rules zeigt den aktuellen Aufbau.',
    { id: z.string().describe('JLC04161H-7628, JLC04161H-3313, JLC04161H-2116, JLC04161H-1080, JLC06161H, JLC06161H-7628, JLC06161H-1080, fr4-2l oder custom'), dielectrics: z.array(z.object({ h: z.number().positive(), er: z.number().min(1), kind: z.enum(['prepreg', 'core']).optional() })).optional().describe('nur bei custom: Schichten von oben nach unten'), preview: z.boolean().optional() }, a => s.setStackup(a))
  tool('set_diff_pair', 'Differenzpaar anlegen, ändern oder entfernen (z. B. USB D+/D−): Spalt (gap), Bahnbreite (width), erlaubter Längenunterschied (skew). Legt dazu die Klasse „Paar <Name>" mit beiden Netzen oben an (Breite ab = width, Abstand im Paar = gap) – sonst meldet die Regelprüfung einen Spalt unter dem Grundabstand als Fehler. Erkannte Paare (Netznamen wie USB_DP/USB_DM) genügen mit name.',
    { name: z.string(), p: z.string().optional().describe('positives Netz'), n: z.string().optional().describe('negatives Netz'), gap: z.number().positive().optional(), width: z.number().positive().optional(), skew: z.number().positive().optional(), remove: z.boolean().optional() }, a => s.setDiffPair(a))
  tool('set_net_current', 'Dauerstrom eines einzelnen Netzes eintragen (z. B. VIN 2 A) – geht dem Strom der Netzklasse vor; „Strom je Leiterbahn" und die Bestellampel prüfen die Bahnbreiten des Netzes damit. Ohne current wird der Eintrag gelöscht. Breite dazu mit calc_trace rechnen, eine Mindestbreite gehört in eine Netzklasse (set_net_class).',
    { net: z.string().describe('Netzname, z. B. "VIN"'), current: z.number().positive().optional().describe('Dauerstrom in A; weglassen = Eintrag löschen') }, a => s.setNetCurrent(a))
}
