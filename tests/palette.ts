// Befehlspalette: Suche und Reihenfolge der Treffer.  npx tsx tests/palette.ts
import { readFileSync } from 'node:fs'
import { scoreCommand, VIEW_CMDS } from '../src/renderer/src/commandPalette'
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
// Die Befehle zur 3D-Ansicht drücken den gleichnamigen Knopf der Leiste: Jeder Name muss dort vorkommen und umgekehrt
const tools = [...readFileSync('src/renderer/src/viewTools.tsx', 'utf8').matchAll(/\{ id: '\w+', label: '([^']+)'/g)].map(m => m[1])
ok(tools.length > 0 && tools.join() === VIEW_CMDS.map(c => c[1]).join(), `3D-Ansicht: ${tools.length} Werkzeuge, jedes mit Befehl`)
const views = (q: string) => VIEW_CMDS.map(([id, , label, hint]) => ({ id, s: scoreCommand({ label, group: '3D-Ansicht', hint }, q) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s)[0]?.id
ok(views('röntgen') === 'xray' && views('messen') === 'measure' && views('innenlagen') === 'xray' && views('löten') === 'pop' && views('foto') === 'pic' && views('schilder') === 'tags', '… und über gebräuchliche Wörter zu finden')
console.log(failed ? `\n${failed} Fehler` : '\nBefehlspalette: alles in Ordnung')
process.exit(failed ? 1 : 0)
