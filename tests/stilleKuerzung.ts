// Keine Antwort eines Werkzeugs kürzt eine Liste, ohne es zu sagen: Jede Stelle in src/mcp, die eine Liste abschneidet, nennt die Zahl der übrigen, geht über
// clip, few oder cuts (fit.ts) oder steht hier mit ihrem Grund. Dazu die Hilfen selbst.   npx tsx tests/stilleKuerzung.ts
import './fixtures/heim'
import { basename } from 'node:path'
import ts from 'typescript'
import { clip, cuts, few, fit } from '../src/mcp/fit'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }

console.log('Hilfen')
{
  const l = Array.from({ length: 30 }, (_, i) => `R${i}`), r = JSON.parse(fit({ a: clip(l, 5, 'mehr'), b: [{ c: clip(l, 30, 'x') }, { c: clip(l, 4, 'y') }] }))
  ok(r.a.length === 5 && r.shortened.length === 2 && r.shortened[0].field === 'a' && r.shortened[0].total === 30 && r.shortened[0].returned === 5 && r.shortened[1].field === 'b[1].c', 'clip: gesamt, gezeigt, Weg und Platz in der Antwort; Ungekürztes bleibt ohne Vermerk')
  const k = cuts(), m = JSON.parse(fit({ n: k.take('n', l, 3, 'z'), a: clip(l, 2, 'w'), ...k.out() })); ok(m.shortened.map((x: { field: string }) => x.field).join() === 'n,a', 'beide Wege zusammen')
  ok(JSON.parse(fit(clip(l, 2, 'w'))).total === 30 && fit(l) === JSON.stringify(l), 'auch eine nackte Liste'); ok(few(l, 2) === 'R0, R1 und 28 weitere' && few(l.slice(0, 2), 2) === 'R0, R1' && few(l, 2, '; ') === 'R0; R1; und 28 weitere', 'few zählt den Rest')
}

console.log('Quelltext')
{
  /** Stellen, an denen nichts fehlt: Die Liste ist keine Antwort oder die Auswahl ist ihr Sinn */
  const FINE: [string, RegExp, string][] = [
    ['picture.ts', /p\.slice\(0, 1\)|l\.slice\(0, 1\)/, 'Linienzug schließen'], ['fit.ts', /./, 'die Kürzung selbst'], ['auftrag.ts', /-this\.keep/, 'alte Aufträge vergessen'],
    ['handPlace.ts', /sort\(\(p, q\) => q\[1\] - p\[1\]\)\.slice\(0, 3\)/, 'die drei größten Hindernisse'], ['quality.ts', /hints\.slice|\.slice\(0, 5\)\.map\(f => f\.text|\.slice\(0, 8\)/, 'die wichtigsten Tipps, kein Verzeichnis'],
    ['session.ts', /const texts = |ASK_MAX|todo\.slice\(0, 5\)|errs\.slice\(0, 40\)\.map\(\(v, i\) => \(\{ at/, 'Eingabe, Fragerunde, Vergleich, Marken im Bild'], ['datenblaetter.ts', /snippets\.slice/, 'Textproben je Fundstelle'],
    ['toolList.ts', /slice\(0, 6\)\.flatMap/, 'Hilfe zu falschen Angaben'], ['layoutTools.ts', /names\.slice\(0, from\)/, 'Seite'], ['seiten.ts', /asked\.slice|slice\(0, 200\)/, 'shortened steht am Ende der Antwort']
  ]
  const TELLS = /weitere|shortened|more_|_total|_rest|not_searched|more:|\{ total:| …'|ältere|größten/
  const cfg = ts.getParsedCommandLineOfConfigFile('tsconfig.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined })!, p = ts.createProgram(cfg.fileNames, cfg.options), c = p.getTypeChecker(), bad: string[] = []; let seen = 0
  for (const f of p.getSourceFiles()) {
    if (!/\/src\/mcp\/[^/]+\.ts$/.test(f.fileName)) continue
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'slice' && n.arguments.length === 2 && n.arguments[0].getText() === '0') {
        const t = c.getNonNullableType(c.getTypeAtLocation(n.expression.expression)); if (c.isArrayType(t) || c.isTupleType(t)) {
          seen++; const at = n.getEnd(), near = f.text.slice(Math.max(0, n.getStart() - 260), at + 330), own = f.text.slice(Math.max(0, n.getStart() - 60), at + 60), name = basename(f.fileName)
          if (!TELLS.test(near) && !FINE.some(([x, re]) => x === name && re.test(own))) bad.push(`${name}:${f.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${f.text.slice(at - 60, at + 40).replace(/\s+/g, ' ')}`)
        }
      }
      ts.forEachChild(n, walk)
    }; walk(f)
  }
  ok(seen > 30 && !bad.length, `${seen} Stellen, an denen eine Liste gekürzt wird, keine still${bad.length ? `:\n    ${bad.join('\n    ')}` : ''}`)
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
