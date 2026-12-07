// Fester Aufgabensatz zum Einlernen und Messen lokaler Modelle. Jede Aufgabe läuft auf einer frischen Kopie der
// Demo-Platine; geprüft wird das Ergebnis am Projekt (bzw. die Zahl in der Antwort), nicht der Wortlaut.
import type { Session } from '../mcp/session'

export interface EvalContext {
  s: Session
  /** Antworttext des Modells (alle Textteile) */
  answer: string
  /** aufgerufene Werkzeuge in Reihenfolge */
  calls: string[]
}
export interface EvalTask {
  id: string
  title: string
  prompt: string
  /** true = gelöst; ein Text = nicht gelöst, mit Grund */
  check: (c: EvalContext) => true | string
}

const near = (a: number | undefined, b: number, tol = 0.06) => a !== undefined && Math.abs(a - b) <= tol
/** Zahlen im Text (deutsches Komma erlaubt) */
export const numbersIn = (t: string) => [...t.matchAll(/-?\d+(?:[.,]\d+)?/g)].map(m => parseFloat(m[0].replace(',', '.')))
const says = (t: string, n: number) => numbersIn(t).some(x => Math.abs(x - n) < 1e-9) || (n === 0 && /\b(keine|kein|null)\b/i.test(t))
const comp = (s: Session, ref: string) => s.listComponents({ ref })[0]
const net = (s: Session, name: string) => s.netOverview({}).nets.find(n => n.name === name)

export const EVAL_TASKS: EvalTask[] = [
  {
    id: 'farbe', title: 'Netz färben', prompt: 'Gib dem Netz +3V3 die Farbe #22c55e.',
    check: ({ s }) => net(s, '+3V3')?.color === '#22c55e' || `Farbe ist ${net(s, '+3V3')?.color ?? 'keine'}`
  },
  {
    id: 'pads', title: 'Pads zählen', prompt: 'Wie viele Pads hat das Netz +12V?',
    check: ({ s, answer }) => {
      const want = [net(s, '+12V')?.pads ?? -1, s.listNets({ name: '+12V' })[0]?.pins.length ?? -1]
      return want.some(n => says(answer, n)) || `erwartet ${want[0]}, Antwort: ${answer.slice(0, 80)}`
    }
  },
  {
    id: 'bauteile', title: 'Bauteile zählen', prompt: 'Wie viele Bauteile sind auf der Platine?',
    check: ({ s, answer }) => { const n = s.listComponents({}).length; return says(answer, n) || `erwartet ${n}` }
  },
  {
    id: 'schieben', title: 'Bauteil verschieben', prompt: 'Verschiebe R4 an die Position x = 150 mm, y = 98 mm.',
    check: ({ s }) => { const c = comp(s, 'R4'); return (near(c?.x, 150) && near(c?.y, 98)) || `R4 steht bei ${c?.x}, ${c?.y}` }
  },
  {
    id: 'drehen', title: 'Bauteil drehen', prompt: 'Drehe C4 auf 90 Grad, ohne es zu verschieben.',
    check: ({ s }) => { const c = comp(s, 'C4'); return (c?.rotation === 90 && near(c.x, 130.6) && near(c.y, 89.3)) || `C4: ${c?.rotation}° bei ${c?.x}, ${c?.y}` }
  },
  {
    id: 'regel', title: 'Regel setzen', prompt: 'Stelle in den Regeln die Mindestbreite für Leiterbahnen auf 0,2 mm.',
    check: ({ s }) => { const w = s.getRules().rules.trackWidth; return near(w, 0.2, 1e-6) || `Bahnbreite ${w}` }
  },
  {
    id: 'klasse', title: 'Netzklasse anlegen', prompt: 'Lege eine Netzklasse „Power" für die Netze +12V und GND mit 0,8 mm Bahnbreite an.',
    check: ({ s }) => {
      const c = s.getRules().rules.classes.find(k => k.name.toLowerCase() === 'power')
      if (!c) return 'keine Klasse Power'
      const nets = c.nets.map(n => n.replace(/^\//, '').toUpperCase())
      return (nets.includes('+12V') && nets.includes('GND') && near(c.trackWidth, 0.8, 1e-6)) || `Klasse: ${JSON.stringify(c)}`
    }
  },
  {
    id: 'dnp', title: 'Nicht bestücken', prompt: 'Markiere C7 als „nicht bestücken".',
    check: ({ s }) => comp(s, 'C7')?.dnp === true || 'C7 nicht markiert'
  },
  {
    id: 'lcsc', title: 'LCSC-Nummern', prompt: 'Trage bei R4 und R5 die LCSC-Nummer C21190 ein.',
    check: ({ s }) => (comp(s, 'R4')?.lcsc === 'C21190' && comp(s, 'R5')?.lcsc === 'C21190') || `R4 ${comp(s, 'R4')?.lcsc}, R5 ${comp(s, 'R5')?.lcsc}`
  },
  {
    id: 'drc', title: 'Regelprüfung', prompt: 'Führe die Regelprüfung aus und sag mir, wie viele Fehler sie findet.',
    check: ({ s, answer, calls }) => {
      if (!calls.includes('run_drc')) return 'run_drc nicht aufgerufen'
      const n = s.runDrc({}).errors
      return says(answer, n) || `erwartet ${n} Fehler`
    }
  },
  {
    id: 'pruefpunkt', title: 'Prüfpunkt setzen', prompt: 'Setze einen Prüfpunkt an das Netz SWDIO.',
    check: ({ s }) => s.listComponents({}).some(c => c.role === 'test_point' && c.pads?.some(p => p.net === 'SWDIO')) || 'kein Prüfpunkt an SWDIO'
  },
  {
    id: 'netzteile', title: 'Bauteile am Netz', prompt: 'Welche Bauteile hängen am Netz SENSE? Nenne die Bezeichner.',
    check: ({ s, answer }) => {
      const refs = [...new Set((s.listNets({ name: 'SENSE' })[0]?.pins ?? []).map(p => p.split('.')[0]))]
      const miss = refs.filter(r => !new RegExp(`\\b${r}\\b`).test(answer))
      return !miss.length || `fehlt: ${miss.join(', ')}`
    }
  },
  {
    id: 'rechnen', title: 'Bahnbreite rechnen', prompt: 'Wie breit muss eine Leiterbahn auf einer Außenlage für 3 A bei 20 °C Erwärmung sein?',
    check: ({ s, answer }) => {
      const w = (s.calcTrace({ current: 3, temp_rise: 20 }) as { width_mm: number }).width_mm
      return numbersIn(answer).some(x => Math.abs(x - w) / w < 0.15) || `erwartet ca. ${w.toFixed(2)} mm, Antwort: ${answer.replace(/\s+/g, ' ').slice(0, 160)}`
    }
  },
  {
    id: 'zweischritt', title: 'Zwei Schritte', prompt: 'Färbe das Netz GND blau (#3b82f6) und verschiebe danach C8 um 2 mm nach rechts.',
    check: ({ s }) => {
      const c = comp(s, 'C8'), col = net(s, 'GND')?.color
      return (col === '#3b82f6' && near(c?.x, 129) && near(c?.y, 78.2)) || `GND ${col}, C8 bei ${c?.x}, ${c?.y}`
    }
  },
  {
    id: 'wert', title: 'Wert ändern', prompt: 'Ändere den Wert von R2 auf 4,7k.',
    check: ({ s }) => /^4[.,]7\s*k/i.test(comp(s, 'R2')?.value ?? '') || `R2 = ${comp(s, 'R2')?.value}`
  },
  // ---------- schwerer: mehrere Schritte, ablesen und kombinieren ----------
  {
    id: 'swd', title: 'Prüfpunkte an SWD', prompt: 'Setze an jedes SWD-Netz (SWDIO und SWCLK) einen Prüfpunkt.',
    check: ({ s }) => {
      const has = (n: string) => s.listComponents({}).some(c => c.role === 'test_point' && c.pads?.some(p => p.net === n))
      return (has('SWDIO') && has('SWCLK')) || `SWDIO ${has('SWDIO')}, SWCLK ${has('SWCLK')}`
    }
  },
  {
    id: 'usbklasse', title: 'Klasse und Farbe', prompt: 'Lege eine Netzklasse „USB" für USB_DP und USB_DM mit 0,3 mm Bahnbreite an und färbe beide Netze lila (#a855f7).',
    check: ({ s }) => {
      const c = s.getRules().rules.classes.find(k => k.name.toLowerCase() === 'usb')
      const nets = c?.nets.map(n => n.replace(/^\//, '').toUpperCase()) ?? []
      const col = (n: string) => net(s, n)?.color
      return (!!c && nets.includes('USB_DP') && nets.includes('USB_DM') && near(c.trackWidth, 0.3, 1e-6) && col('USB_DP') === '#a855f7' && col('USB_DM') === '#a855f7') || `Klasse ${JSON.stringify(c ?? null)}, Farben ${col('USB_DP')}/${col('USB_DM')}`
    }
  },
  {
    id: 'meiste', title: 'Größtes Netz', prompt: 'Welches Netz hat die meisten Pads? Nenne den Netznamen und die Zahl.',
    check: ({ s, answer }) => {
      const top = [...s.netOverview({}).nets].sort((a, b) => b.pads - a.pads)[0]
      const n = [top.pads, s.listNets({ name: top.name })[0]?.pins.length ?? -1]
      return (new RegExp(`(^|[^\\w+])${top.name.replace(/[+]/g, '\\+')}([^\\w]|$)`).test(answer) && n.some(x => says(answer, x))) || `erwartet ${top.name} mit ${top.pads}`
    }
  },
  {
    id: 'ausrichten', title: 'Ausrichten', prompt: 'Setze R4 und R5 auf dieselbe x-Position wie D1, ohne ihre y-Position zu ändern.',
    check: ({ s }) => {
      const d = comp(s, 'D1'), a = comp(s, 'R4'), b = comp(s, 'R5')
      return (near(a?.x, d.x) && near(b?.x, d.x) && near(a?.y, 91.5) && near(b?.y, 94.5)) || `D1 x=${d.x}; R4 ${a?.x}/${a?.y}, R5 ${b?.x}/${b?.y}`
    }
  },
  {
    id: 'urteil', title: 'Ändern und prüfen', prompt: 'Färbe das Netz VBUS rot (#ef4444), prüfe danach die ganze Platine und sag mir, ob sie bestellfertig ist.',
    check: ({ s, answer, calls }) => {
      if (net(s, 'VBUS')?.color !== '#ef4444') return `VBUS ${net(s, 'VBUS')?.color}`
      if (!calls.some(c => c === 'run_checks' || c === 'run_drc' || c === 'design_review')) return 'nicht geprüft'
      // Demo: Regelprüfung sauber, aber Entwurfsprüfung hat Fehler → nicht bestellfertig
      return /nicht (bestell|fertig|bereit)|noch nicht|kein(e)? bestell|fehler/i.test(answer) || `Urteil fehlt: ${answer.replace(/\s+/g, ' ').slice(0, 120)}`
    }
  }
]
