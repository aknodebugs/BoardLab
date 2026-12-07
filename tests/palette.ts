// Befehlspalette: Suche und Reihenfolge der Treffer.  npx tsx tests/palette.ts
import { scoreCommand } from '../src/renderer/src/commandPalette'
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const C = [
  { label: 'Layout', group: 'Schritt', hint: 'Platzieren und verlegen Entwurf' },
  { label: 'Rechner', group: 'Werkzeug', hint: 'leiterbahnbreite via impedanz' },
  { label: 'Projekt speichern', group: 'Datei', hint: 'sichern boardlab' },
  { label: 'Stückliste & Export', group: 'Schritt', hint: 'Gerber, Bestellung Fertigen' }
]
const best = (q: string) => [...C].map(c => ({ c, s: scoreCommand(c, q) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).map(x => x.c.label)
ok(best('lay')[0] === 'Layout', '„lay" → Layout')
ok(best('spei')[0] === 'Projekt speichern', '„spei" → Projekt speichern (Wortanfang mitten im Namen)')
ok(best('impedanz')[0] === 'Rechner', '„impedanz" findet den Rechner über den Hinweis')
ok(best('gerber')[0] === 'Stückliste & Export', '„gerber" → Stückliste & Export')
ok(best('xyz').length === 0 && best('').length === C.length, 'nichts bei Unsinn, alles bei leerer Suche')
ok(best('projekt spei')[0] === 'Projekt speichern' && best('projekt gerber').length === 0, 'mehrere Wörter: alle müssen passen')
ok(scoreCommand({ label: 'a(b', group: '' }, '(b') > 0, 'Sonderzeichen in der Suche brechen nichts')
console.log(failed ? `\n${failed} Fehler` : '\nBefehlspalette: alles in Ordnung')
process.exit(failed ? 1 : 0)
