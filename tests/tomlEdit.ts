// TOML-Einstellungen fremder Programme: nur der eigene Eintrag ändert sich, alles andere bleibt Zeichen für Zeichen stehen.
//   npx tsx tests/tomlEdit.ts
import { editToml, readToml, tomlValue, TomlForm, TomlRaw, TomlError } from '../src/main/tomlEdit'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as Record<string, any>
const get = (t: string) => plain(readToml(t).root)
const edit = (t: string, e: Record<string, unknown> | undefined) => editToml(t, 'mcp_servers', 'boardlab', e)
const entry = { command: 'C:\\Users\\Jörg Müller\\.boardlab\\boardlab-bruecke.exe', args: ['C:\\P\\BoardLab.exe', "Käse's \"x\"", '--type=boardlab-mcp'], env: { ELECTRON_RUN_AS_NODE: '1' }, tool_timeout_sec: 1800 }

console.log('Lesen')
{
  const t = [
    '# Kopf', 'model = "gpt-5"   # Kommentar', "pfad = 'C:\\x\\y'", 'zahl = 1_000', 'komma = 1.50', 'tag = 1979-05-27T07:32:00Z', 'tag2 = 1979-05-27 07:32:00', 'an = true',
    'liste = [ "a", # eins', '  "b]", [1, 2],', ']', 'lang = """', 'Zeile [mcp_servers.boardlab]', 'noch \\', '   eine"""', "roh = '''", '[kein.kopf]', "'''",
    'a.b."c.d" = "tief"', 'kurz = { x = 1, y.z = "q" }', '', '[mcp_servers.andere]', 'command = "npx"', '', '[mcp_servers.andere.env]', '"MIT.PUNKT" = "\\u00fc\\t"', '', '[[profile]]', 'n = 1', '[[profile]]', 'n = 2', '[profile.teil]', 'x = "y"'
  ].join('\n'), r = get(t)
  ok(r.model === 'gpt-5' && r.pfad === 'C:\\x\\y' && r.zahl === 1000 && r.komma.toml === '1.50' && r.tag.toml === '1979-05-27T07:32:00Z' && r.tag2.toml === '1979-05-27 07:32:00' && r.an === true, 'einfache Werte')
  ok(JSON.stringify(r.liste) === '["a","b]",[1,2]]' && r.lang === 'Zeile [mcp_servers.boardlab]\nnoch eine' && r.roh === '[kein.kopf]\n' && r.a.b['c.d'] === 'tief' && r.kurz.y.z === 'q', 'Listen über mehrere Zeilen, lange Texte, Punkte, Kurzform')
  ok(r.mcp_servers.andere.env['MIT.PUNKT'] === 'ü\t' && r.profile.length === 2 && r.profile[1].teil.x === 'y' && !r.mcp_servers.boardlab, 'Überschriften, auch mehrfache; eine Überschrift im Text zählt nicht')
  const bad = ['a = ', 'a = 1 2', 'a = 01', 'a = "x', 'a', '[a', '[a]\n[a]', 'a = 1\na = 2', 'a = {b = 1}\n[a.c]', 'a = [1 2]', 'a = "\\q"', 'a = 1\r', '[a]\nb.c = 1\n[a.b]', 'a = xyz', '= 1', 'a.b = 1\na = 2', '[[a]]\n[a]', 'a = [1]\n[[a]]', 'a = "\u0001"', 'a = """x', 'a = 1979-05-27x', '{']
  const passed = bad.filter(x => { try { readToml(x); return true } catch { return false } })
  ok(!passed.length, `${bad.length} kaputte Texte abgelehnt ${passed.map(x => JSON.stringify(x)).join(' ')}`)
  try { readToml('a = 1\n\nb = ü'); ok(false, 'Fehlerstelle') } catch (e) { ok(/Zeile 3, Zeichen 5/.test((e as Error).message), 'Fehlerstelle: ' + (e as Error).message) }
  ok(Object.keys(readToml('__proto__.x = 1').root).join() === '__proto__' && ({} as Record<string, unknown>).x === undefined, 'Sondername __proto__ bleibt eine gewöhnliche Angabe')
}

console.log('Schreiben')
{
  const v = { 'a b': ['x', 1, true, { q: "'" }], p: 'C:\\neu', z: 'Zeile\nzwei\u0007', r: new TomlRaw('1.5') }
  ok(JSON.stringify(get('k = ' + tomlValue(v)).k) === JSON.stringify(plain(v)), 'jeder geschriebene Wert liest sich gleich wieder')
}

console.log('Eintragen und herausnehmen')
const user = '# Meine Einstellungen\r\nmodel = "gpt-5"\r\n\r\n[mcp_servers.easyeda] # nicht anfassen\r\ncommand = "node"\r\nargs = [ "a",\r\n  "b" ] # Liste\r\n\r\n[mcp_servers.easyeda.env]\r\nTOKEN = "geheim"\r\n\r\n# Abschnitt danach\r\n[projects.\'C:\\Platinen\']\r\ntrust_level = "trusted"\r\n'
{
  const a = edit(user, entry)
  ok(a.startsWith(user) && JSON.stringify(get(a).mcp_servers.boardlab) === JSON.stringify(entry) && !/[^\r]\n/.test(a), 'alles Vorhandene bleibt stehen, der Eintrag kommt ans Ende, Zeilenenden wie in der Datei')
  ok(edit(a, undefined) === user, 'herausgenommen: Datei Zeichen für Zeichen wie vorher')
  ok(edit(user, undefined) === user && edit(a, entry) === a, 'nichts zu tun: Text unverändert')
  const forms = ['', '\n', 'a = 1', 'a = 1\n', '[mcp_servers]\n', '[mcp_servers]\nx = { command = "y" }\n', 'mcp_servers.x.command = "y"\n', '[[profile]]\nn = 1\n', '# nur ein Kommentar']
  ok(forms.every(t => { const x = edit(t, entry), y = edit(x, undefined); const o = get(t); if (o.mcp_servers && !Object.keys(o.mcp_servers).length) delete o.mcp_servers; const r = get(y); if (r.mcp_servers && !Object.keys(r.mcp_servers).length) delete r.mcp_servers; return get(x).mcp_servers.boardlab.command === entry.command && x.startsWith(t) && JSON.stringify(r) === JSON.stringify(o) }), `${forms.length} Formen: Hin- und Rückweg stimmen`)
}
console.log('Vorhandenen Eintrag ändern')
{
  const t = '[mcp_servers.boardlab] # mein Server\ncommand = "alt.exe" # Programm\nargs = []\n# Zeit\ntool_timeout_sec = 90\n\n[mcp_servers.boardlab.env]\n# eigene Bibliothek\nBOARDLAB_LIB = \'D:\\Lib\'\nELECTRON_RUN_AS_NODE = "0"\n\n[mcp_servers.boardlab.tools.save_project]\napproval_mode = "prompt"\n\n# danach\n[tui]\ntheme = "x"\n'
  const old = get(t).mcp_servers.boardlab, next = { ...old, command: entry.command, args: entry.args, env: { ...old.env, ELECTRON_RUN_AS_NODE: '1', BOARDLAB_MCP_DIRS: 'D:\\P' } }, a = edit(t, next), r = get(a).mcp_servers.boardlab
  ok(r.command === next.command && JSON.stringify(r.args) === JSON.stringify(next.args) && r.env.ELECTRON_RUN_AS_NODE === '1' && r.env.BOARDLAB_LIB === 'D:\\Lib' && r.env.BOARDLAB_MCP_DIRS === 'D:\\P' && r.tools.save_project.approval_mode === 'prompt', 'neue Werte stehen da, Freigaben je Werkzeug bleiben')
  ok(['# mein Server', '# Programm', '# Zeit\ntool_timeout_sec = 90', '# eigene Bibliothek\nBOARDLAB_LIB = \'D:\\Lib\'', '# danach\n[tui]\ntheme = "x"\n'].every(x => a.includes(x)), 'Kommentare im Eintrag und dahinter bleiben')
  ok(edit(a, undefined).trimStart() === '# danach\n[tui]\ntheme = "x"\n', 'herausgenommen mit allen Unterabschnitten, der Kommentar dahinter bleibt')
  const less = edit(t, { command: 'alt.exe', args: [], tool_timeout_sec: 90 }), l = get(less).mcp_servers.boardlab
  ok(!l.env && !l.tools && l.tool_timeout_sec === 90 && less.includes('# danach'), 'weggefallene Unterabschnitte verschwinden')
  const inline = '[mcp_servers]\nboardlab = { command = "x", env = { A = "1" } } # kurz\nandere = { command = "y" }\n', b = edit(inline, entry)
  ok(get(b).mcp_servers.boardlab.command === entry.command && b.includes('andere = { command = "y" }'), 'Kurzform je Server wird durch einen Abschnitt ersetzt, der Nachbar bleibt')
  const dots = 'mcp_servers.boardlab.command = "x"\nmcp_servers.boardlab.env.A = "1"\nmcp_servers.b.command = "y"\n', d = edit(dots, entry)
  ok(get(d).mcp_servers.boardlab.command === entry.command && get(d).mcp_servers.b.command === 'y' && !get(d).mcp_servers.boardlab.env.A, 'Schreibweise mit Punkten')
  const far = '[mcp_servers.boardlab]\ncommand = "x"\n[tui]\na = 1\n[mcp_servers.boardlab.env]\nA = "1"\n[z]\nb = 2\n'
  ok(edit(far, undefined) === '[tui]\na = 1\n[z]\nb = 2\n', 'weit auseinander stehende Teile werden beide gefunden')
}
console.log('Was nicht sicher geht')
{
  const no = (t: string) => { try { edit(t, entry); return '' } catch (e) { return e instanceof TomlForm ? e.message : 'falsch: ' + e } }
  ok(/Kurzform/.test(no('mcp_servers = { b = { command = "x" } }\n')), 'alles in einer Zeile: abgelehnt')
  ok(/unbekannte Form/.test(no('mcp_servers = 3\n')) && /unbekannte Form/.test(no('[[mcp_servers]]\nx = 1\n')), 'andere Form als erwartet: abgelehnt')
}
console.log('Zufallsprobe')
{
  // Aus Bausteinen zusammengesetzte Dateien: Der fremde Inhalt muss jede Änderung unverändert überstehen
  let seed = 7
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
  const parts = ['# K [mcp_servers.boardlab]\n', '\n', '[t%]\na = [1,\n # ]\n 2]\n', '[mcp_servers.s%]\ncommand = "x" # y\n\n[mcp_servers.s%.env]\nK = """\n[mcp_servers.boardlab]\n"""\n', '[[p]]\nq = %\n', "[u%]\nz = '''\n[x]'''\n\n\n", '[mcp_servers."mit punkt.%"]\nurl = "http://x"\n'], own = ['[mcp_servers.boardlab]\ncommand = "alt"\n', '[mcp_servers.boardlab.env]\nA = "1"\n# innen\nB = "2"\n', '[mcp_servers.boardlab.tools.a]\nx = 1\n']
  let bad = 0
  for (let k = 0; k < 400; k++) {
    let t = 'k = %\n'.replace('%', String(k)); const mine = [...own].slice(0, rnd(4))
    for (let j = 0, m = 2 + rnd(7); j < m; j++) { t += parts[rnd(parts.length)].replace(/%/g, String(j)); if (mine.length && !rnd(2)) t += mine.shift() }
    const strip = (r: Record<string, any>) => { if (r.mcp_servers) { delete r.mcp_servers.boardlab; if (!Object.keys(r.mcp_servers).length) delete r.mcp_servers } return JSON.stringify(r) }
    try { const o = strip(get(t)), a = edit(t, entry), b = edit(a, undefined); if (strip(get(a)) !== o || strip(get(b)) !== o || get(b).mcp_servers?.boardlab || (t.match(/# (K|y|\])/g) ?? []).length !== (b.match(/# (K|y|\])/g) ?? []).length) bad++ } catch (e) { bad++; console.log(String(e), JSON.stringify(t)) }
  }
  ok(!bad, '400 zusammengewürfelte Dateien: fremder Inhalt und Kommentare überstehen Eintragen und Herausnehmen')
}
{
  console.log('Ränder der Schreibweise')
  const NB = '\u00a0', read = (t: string) => { try { return JSON.stringify(readToml(t).root) } catch (e) { return e instanceof TomlError ? 'nein' : 'Absturz ' + (e as Error).message } }
  const same: [string, string][] = [[`a = """x\\\n${NB}y"""\n`, `{"a":"x${NB}y"}`], ['a = """x\\\n\ufeffy"""\n', '{"a":"x\ufeffy"}'], ['a = """x\\' + ' '.repeat(300) + '\n  \r\n\t y"""\n', '{"a":"xy"}'], ['a = 1.' + '1'.repeat(250) + ' # lang\nb = 2\n', '{"a":{"toml":"1.' + '1'.repeat(250) + '"},"b":2}'],
    ['a = 2028-02-29\n', '{"a":{"toml":"2028-02-29"}}'], ['a = 2026-12-31 23:59:60Z\n', '{"a":{"toml":"2026-12-31 23:59:60Z"}}'], ['a = 1 # x\r\nb = 2', '{"a":1,"b":2}']]
  const bad = same.filter(([t, want]) => read(t) !== want); ok(!bad.length, 'Leerraum, lange Werte und Schaltjahre werden gelesen, wie sie dastehen ' + JSON.stringify(bad.map(([t]) => read(t).slice(0, 80))))
  const no = ['a = 1 # x\ry\n', 'a = """x\\\n\u000by"""\n', 'a = """x\\\n\ry"""\n', 'a = 0XFF\n', 'a = 2026-13-01\n', 'a = 2026-02-30\n', 'a = 2027-02-29\n', 'a = 2026-01-01T25:00:00\n', 'a = 24:00:00\n', 'a = 10:60:00\n', 'a = 2026-01-01T10:00:00+25:00\n'].filter(t => read(t) !== 'nein'); ok(!no.length, 'Ungültiges wird abgelehnt statt geändert ' + JSON.stringify(no))
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
