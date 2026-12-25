// Arbeitsdatei von EasyEDA Pro (.eprj2, SQLite): Entschlüsselung mit Prüfung, gültiger Speicherstand, Schreibprotokoll (-wal),
// Spalten aus CREATE TABLE.  Start: npx tsx tests/easyedaDb.ts  (alle Dateien hier selbst gebaut)
import { createCipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { aesGcmDecrypt, columnsOf, readEprj2, rowidColumn, settleDb, SqliteFile, withWal } from '../src/core/easyeda/eprj2'
import { parseDocs } from '../src/core/easyeda/importPro'
import { listEasyedaBoards } from '../src/core/easyeda/importStd'
import { eprj3Board } from '../src/mcp/eprj3'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const hex = () => randomBytes(16).toString('hex'), raw = (b: Uint8Array) => new Uint8Array(b)
const seal = (text: Uint8Array, key: Buffer, iv: Buffer) => { const c = createCipheriv('aes-128-gcm', key, iv); return Buffer.concat([c.update(text), c.final(), c.getAuthTag()]) }
const throws = (f: () => unknown) => { try { f(); return '' } catch (e) { return (e as Error).message } }

console.log('AES-128-GCM')
{
  // Prüfreihe aus der Beschreibung des Verfahrens (McGrew/Viega, Fall 3: 64 Byte, IV 96 Bit)
  const h = (s: string) => raw(Buffer.from(s.replace(/\s/g, ''), 'hex'))
  const plain = h('d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b391aafd255')
  const sealed = h('42831ec2217774244b7221b784d0d49ce3aa212f2c02a4e035c17e2329aca12e21d514b25466931c7d8f6a5aac84aa051ba30b396a0aac973d58e091473f5985 4d5c2af327cd64a62cf35abd2ba6fab4')
  ok(Buffer.from(aesGcmDecrypt(h('feffe9928665731c6d6a8f9467308308'), h('cafebabefacedbaddecaf888'), sealed)).equals(Buffer.from(plain)), 'veröffentlichte Prüfreihe')
  let bad = 0
  for (const [n, iv] of [[0, 12], [1, 16], [15, 16], [16, 16], [17, 12], [1000, 16], [33333, 20]]) { const k = randomBytes(16), v = randomBytes(iv), d = randomBytes(n), e = seal(d, k, v); if (!Buffer.from(aesGcmDecrypt(k, v, e)).equals(d)) bad++; for (const at of [0, e.length - 1]) { const w = Buffer.from(e); w[at] ^= 1; if (throws(() => aesGcmDecrypt(k, v, w)) !== 'Prüfsumme falsch') bad++ } }
  ok(!bad, 'alle Längen wie node:crypto; ein verfälschtes Bit in Daten oder Etikett fällt auf')
  ok(!!throws(() => aesGcmDecrypt(randomBytes(16), randomBytes(16), seal(randomBytes(40), randomBytes(16), randomBytes(16)))) && !!throws(() => aesGcmDecrypt(randomBytes(16), randomBytes(16), randomBytes(5))), 'falscher Schlüssel und zu kurze Daten')
}

console.log('CREATE TABLE')
{
  const sql = `CREATE TABLE "a,b" ("id" INTEGER, 'x,y' TEXT DEFAULT ('p,q)'), [c d] VARCHAR(10,2) /* , weg */, "e""f" TEXT, g, -- noch, einer
    PRIMARY KEY("id" AUTOINCREMENT), CHECK (g IN ('a','b')))`
  ok(columnsOf(sql).join('|') === 'id|x,y|c d|e"f|g' && rowidColumn(sql) === 'id', 'Kommas in Namen, Vorgaben, Typen, Prüfungen und Kommentaren trennen nicht')
  ok(rowidColumn('CREATE TABLE t ("a,b" INTEGER, c TEXT, PRIMARY KEY ("a,b"))') === 'a,b' && rowidColumn('CREATE TABLE t ([a,b] INTEGER, c TEXT, PRIMARY KEY ([a,b] ASC))') === 'a,b' && rowidColumn('CREATE TABLE t ("a" INTEGER, "b" INTEGER, PRIMARY KEY ("a", "b"))') === '' && rowidColumn('CREATE TABLE t (a INTEGER, b INTEGER, "a,b" INTEGER, PRIMARY KEY (a,b))') === '', 'Schlüsselspalte mit Komma im Namen erkannt, zusammengesetzter Schlüssel nicht')
  ok(rowidColumn('CREATE TABLE t (n TEXT, id integer NOT NULL PRIMARY KEY AUTOINCREMENT)') === 'id' && rowidColumn('CREATE TABLE t (id INT PRIMARY KEY)') === '' && rowidColumn('CREATE TABLE t (a INTEGER, b TEXT PRIMARY KEY)') === '' && rowidColumn('CREATE TABLE t (a INTEGER, b INTEGER, PRIMARY KEY (a, b))') === '', 'nur „INTEGER PRIMARY KEY" ist die Zeilennummer')
}

type Db = { exec(sql: string): void; prepare(sql: string): { run(...a: unknown[]): void }; close(): void }
const sqlite = await import('node:sqlite').then(m => m as unknown as { DatabaseSync: new (p: string) => Db }, () => null)
if (!sqlite) console.log('  (node:sqlite fehlt in dieser Node-Version – Datenbank-Tests übersprungen)')
else {
  const tmp = mkdtempSync(join(tmpdir(), 'eprj2-'))
  try {
    const row = (type: string, id: string, d: unknown) => JSON.stringify({ type, id }) + '||' + JSON.stringify(d) + '|'
    const pcb = (...rows: string[]) => [JSON.stringify({ type: 'DOCHEAD' }) + '||' + JSON.stringify({ docType: 'PCB', uuid: 'p' }) + '|', ...rows].join('\n'), via = (id: string, x: number) => row('VIA', id, { centerX: x })
    let files = 0
    /** Projekt mit Speicherständen: Kette aus [Name, Vorgänger, Inhalt]; head = Stand, auf den der Zweig zeigt */
    const make = (states: [string, string | null, string][], head: string, o: { harm?: string; lost?: string; second?: boolean; journal?: string; keep?: boolean } = {}) => {
      const file = join(tmp, `d${files++}.eprj2`), db = new sqlite.DatabaseSync(file), branch = hex(), ids = new Map(states.map(([n]) => [n, hex()]))
      db.exec(`${o.journal ? `PRAGMA journal_mode=${o.journal}; PRAGMA wal_autocheckpoint=0;` : ''}
        CREATE TABLE projects (uuid TEXT, name TEXT, branch_uuid TEXT); CREATE TABLE branches (id INTEGER PRIMARY KEY, uuid TEXT, name TEXT, history_uuid TEXT, delete_status INTEGER);
        CREATE TABLE "project_history_${branch}" ("id" INTEGER, "uuid" TEXT, "parent" TEXT, "snapshot" TEXT, "key" TEXT, "created_at" TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY("id" AUTOINCREMENT));
        CREATE TABLE history_data (id INTEGER PRIMARY KEY, uuid TEXT, history_uuid TEXT, dataStr TEXT)`)
      db.prepare('INSERT INTO projects VALUES (?, ?, ?)').run(hex(), 'Probe', branch)
      db.prepare('INSERT INTO branches VALUES (NULL, ?, ?, ?, 0)').run(branch, 'main', ids.get(head)!)
      if (o.second) db.prepare('INSERT INTO branches VALUES (NULL, ?, ?, ?, 0)').run(hex(), 'Versuch', hex())
      const add = ([n, parent, text]: [string, string | null, string]) => {
        const id = ids.get(n)!, key = hex(); let data = seal(gzipSync(text), Buffer.from(key, 'hex'), Buffer.from(id, 'hex')).toString('base64')
        if (o.harm === n) { const b = Buffer.from(data, 'base64'); b[20] ^= 8; data = b.toString('base64') }
        db.prepare(`INSERT INTO "project_history_${branch}" (uuid, parent, snapshot, key) VALUES (?, ?, NULL, ?)`).run(id, parent === null ? null : parent === o.lost ? hex() : ids.get(parent)!, key)
        db.prepare('INSERT INTO history_data VALUES (NULL, ?, ?, ?)').run(id, id, data)
      }
      states.forEach(add)
      if (!o.keep) db.close()
      return { file, db, add, ids, branch }
    }
    const vias = (text: string) => (parseDocs(text)[0]?.objs ?? []).filter(o => o.type === 'VIA').map(o => `${o.id}=${o.d.centerX}`).join(' ')
    const S1: [string, string | null, string] = ['s1', null, pcb(via('a', 1), via('b', 1))], S2: [string, string | null, string] = ['s2', 's1', pcb(via('b', 2))], S3: [string, string | null, string] = ['s3', 's2', pcb(via('b', 3), via('c', 3))]

    console.log('Speicherstände')
    const all = readEprj2(raw(readFileSync(make([S1, S2, S3], 's3').file)))
    ok(all.name === 'Probe' && vias(all.text) === 'a=1 b=3 c=3' && !all.warnings.length, 'alle Änderungen in Reihenfolge, ohne Hinweis')
    // auf s2 zurückgesprungen: s3 hat die höhere Nummer, gilt aber nicht mehr
    const back = readEprj2(raw(readFileSync(make([S1, S2, S3], 's2').file)))
    ok(vias(back.text) === 'a=1 b=2' && back.warnings.some(w => /gewählte Speicherstand.*neuere Stände/.test(w)), 'gültig ist der Stand des Zweigs, nicht der mit der höchsten Nummer')
    const side = readEprj2(raw(readFileSync(make([S1, S2, ['s4', 's1', pcb(via('d', 4))]], 's4', { second: true }).file)))
    ok(vias(side.text) === 'a=1 b=1 d=4' && side.warnings.some(w => /mehrere Zweige – geöffnet ist „main"\. Außerdem: „Versuch"/.test(w)), 'Seitenzweig bleibt draußen; andere Zweige werden genannt')
    const harm = readEprj2(raw(readFileSync(make([S1, S2, S3], 's3', { harm: 's2' }).file)))
    ok(vias(harm.text) === 'a=1 b=3 c=3' && harm.warnings.some(w => /^1 Stück\(e\).*beschädigt \(Prüfsumme falsch\)/.test(w)), 'beschädigtes Stück: Rest wird gelesen, mit deutlichem Hinweis')
    ok(readEprj2(raw(readFileSync(make([S1, S2, S3], 's3', { lost: 's1' }).file))).warnings.some(w => /fehlen ältere Speicherstände/.test(w)), 'Lücke im Protokoll wird genannt')
    const whole = raw(readFileSync(make([S1, S2, S3], 's3').file))
    ok([0.01, 0.02, 0.2, 0.5, 0.8, 0.95, 0.999].every(q => { let said = ''; try { said = readEprj2(whole.subarray(0, Math.floor(whole.length * q))).warnings[0] ?? '' } catch (e) { said = (e as Error).message } return /ie Datei ist abgeschnitten oder beschädigt/.test(said) }), 'abgeschnittene Datei: immer eine klare Meldung, nie stillschweigend weniger')
    ok(/ließ sich nicht lesen/.test(throws(() => readEprj2(raw(readFileSync(make([S1], 's1', { harm: 's1' }).file))))), 'nichts lesbar: Fehler statt leerer Platine')

    console.log('Schreibprotokoll (-wal)')
    // Datenbank offen wie in der laufenden EasyEDA: Der jüngste Stand steht nur in der zweiten Datei
    const live = make([S1, S2], 's2', { journal: 'WAL', keep: true })
    live.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    live.ids.set('s3', hex()); live.add(S3); live.db.exec(`UPDATE branches SET history_uuid = '${live.ids.get('s3')}'`)
    const main = raw(readFileSync(live.file)), wal = raw(readFileSync(live.file + '-wal'))
    live.db.close()
    const old = readEprj2(main), now = readEprj2(settleDb(main, wal))
    ok(vias(old.text) === 'a=1 b=2' && old.warnings.some(w => /-wal/.test(w)) && vias(now.text) === 'a=1 b=3 c=3' && !now.warnings.length, 'mit -wal der neueste Stand, ohne der ältere samt Hinweis')
    ok(!readEprj2(settleDb(main, null)).warnings.length, 'kein Hinweis, wenn feststeht, dass es keine -wal gibt')
    const disk = join(tmp, 'offen.eprj2'); writeFileSync(disk, main); const alone = readEprj2(eprj3Board(disk)!.bytes); writeFileSync(disk + '-wal', wal); const both = readEprj2(eprj3Board(disk)!.bytes)
    ok(vias(alone.text) === 'a=1 b=2' && !alone.warnings.length && vias(both.text) === 'a=1 b=3 c=3' && !both.warnings.length, 'von der Platte geöffnet: Die -wal daneben wird mitgelesen')
    const page = new SqliteFile(main).pageSize, torn = wal.slice(); torn[wal.length - page + 5] ^= 1
    ok(vias(readEprj2(settleDb(main, wal.subarray(0, wal.length - 100))).text) !== '' && withWal(main, wal.subarray(0, 32)) === main && withWal(main, new Uint8Array(100)) === main, 'abgerissene, leere und fremde Protokolle ändern nichts')
    const half = readEprj2(settleDb(main, torn))
    ok(vias(half.text) === 'a=1 b=2', 'letzte Buchung mit falscher Prüfsumme zählt nicht')
    // Ist das Protokoll nicht ganz lesbar, können die jüngsten Änderungen fehlen: Der Hinweis muss bleiben
    const bent = (i: number) => { const w = wal.slice(); w[i] ^= 1; return w }, says = (w: Uint8Array) => readEprj2(settleDb(main, w)).warnings.some(x => /-wal/.test(x))
    ok(says(torn) && says(bent(0)) && says(bent(17)) && says(bent(25)) && says(wal.subarray(0, wal.length - 100)) && says(new Uint8Array(100)) && says(wal.subarray(0, 20)), 'beschädigtes, abgerissenes oder fremdes Protokoll: Hinweis auf womöglich fehlende Änderungen bleibt')
    const old2 = new Uint8Array(wal.length + page + 24); old2.set(wal); old2.set(wal.subarray(32, 56 + page), wal.length); old2[wal.length + 8] ^= 1
    ok(!says(wal) && !says(new Uint8Array(0)) && !says(old2) && !says(wal.subarray(0, 32)), 'ganz gelesen, leer oder mit Resten eines früheren Protokolls: kein Hinweis')
    ok(listEasyedaBoards(main).length === 1, 'Platinenliste auch aus der Datenbank')
  } finally { rmSync(tmp, { recursive: true, force: true }) }
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
