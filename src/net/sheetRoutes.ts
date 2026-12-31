// Datenblätter für das Fenster: /ext/sheets/… (Stand, Laden, Werte, PDF, Hineinziehen, Löschen). Die Oberfläche schickt die Bauteiltypen der
// offenen Platine; was davon hinaus ins Netz darf, entscheidet sheetLoader.ts. Nur für Node/Electron.
import { cleanUrl, type SheetPart } from '../core/datasheet/parts'
import { soundValues, type SheetFacts } from '../core/datasheet/facts'
import type { ExtCtx, ExtResponse } from './ext'
import { homeDir } from './heim'
import { readSettings, updateSettings } from './settings'
import { SheetLoader } from './sheetLoader'
import type { SheetRecord } from './sheetStore'

const loaders = new Map<string, { l: SheetLoader; ctx: ExtCtx }>()
/** Ein Lader je Datenordner und Einstellungsdatei; der Bibliotheksordner darf sich dazwischen ändern */
export function sheetLoader(ctx: ExtCtx): SheetLoader {
  const k = `${homeDir()}|${ctx.settingsFile}`, have = loaders.get(k)
  if (have) { Object.assign(have.ctx, { libDir: ctx.libDir, reachable: ctx.reachable }); return have.l }
  const own: ExtCtx = { libDir: ctx.libDir, settingsFile: ctx.settingsFile, ...(ctx.reachable ? { reachable: ctx.reachable } : {}) }, l = new SheetLoader(own)
  loaders.set(k, { l, ctx: own }); return l
}

/** Automatisch laden? undefined = der Nutzer hat den Hinweis noch nicht gesehen */
export const sheetsAuto = (ctx: ExtCtx): boolean | undefined => { const v = readSettings(ctx.settingsFile).sheetsAuto; return typeof v === 'boolean' ? v : undefined }

const text = (v: unknown, n: number) => typeof v === 'string' ? v.slice(0, n) : ''
export function cleanParts(raw: unknown): SheetPart[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 2000).flatMap((x): SheetPart[] => {
    const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>, key = text(o.key, 60)
    if (!/^[A-Z0-9]{3,60}$/.test(key)) return []
    const lcsc = text(o.lcsc, 14), url = cleanUrl(text(o.url, 700)), maker = text(o.maker, 80), pkg = text(o.pkg, 80)
    return [{ key, mpn: text(o.mpn, 80), ...(o.guess === true ? { guess: true as const } : {}), refs: Array.isArray(o.refs) ? o.refs.slice(0, 2000).map(r => text(r, 40)) : [], rank: Number(o.rank) || 0, ...(maker ? { maker } : {}), ...(/^C\d{1,12}$/.test(lcsc) ? { lcsc } : {}), ...(url ? { url } : {}), ...(pkg ? { pkg } : {}) }]
  })
}
export const factsOf = (r: SheetRecord | undefined): SheetFacts | null => r?.state === 'da' && r.sha && r.match ? { key: r.key, mpn: r.mpn, sha: r.sha, source: r.source ?? 'nutzer', ...(r.url ? { url: r.url } : {}), ...(r.file ? { file: r.file } : {}), at: r.at, match: r.match, values: soundValues(r.values), ...(r.reader ? { reader: r.reader } : {}), ...(r.gaps?.length ? { gaps: r.gaps } : {}) } : null

const json = (o: unknown, status = 200): ExtResponse => ({ status, type: 'application/json', body: JSON.stringify(o) })
const bad = (m: string, status = 400) => json({ error: m }, status)
export async function answerSheets(method: string, u: URL, body: string, ctx: ExtCtx): Promise<ExtResponse> {
  const l = sheetLoader(ctx), what = u.pathname.slice('/sheets/'.length)
  if (method === 'GET') {
    if (what === 'pdf') {
      const sha = u.searchParams.get('sha') ?? ''; if (!/^[0-9a-f]{64}$/.test(sha)) return bad('Ungültige Prüfsumme')
      const b = l.store.pdf(sha); return b ? { status: 200, type: 'application/pdf', body: b } : bad('Das PDF liegt nicht mehr auf diesem Rechner. „Neu laden“ holt es wieder.', 404)
    }
    if (what === 'usage') return json({ ...l.store.usage(), auto: sheetsAuto(ctx) ?? null })
    return bad('Unbekannte Anfrage', 404)
  }
  let o: Record<string, unknown>
  try { o = JSON.parse(body) as Record<string, unknown>; if (!o || typeof o !== 'object') throw 0 } catch { return bad('Ungültige Anfrage') }
  if (what === 'auto') {
    if (typeof o.on !== 'boolean') return bad('on muss true oder false sein.')
    const on = o.on; updateSettings(ctx.settingsFile, s => { s.sheetsAuto = on }); if (!on) l.stop()
    return json({ auto: on })
  }
  const parts = cleanParts(o.parts)
  if (what === 'status') {
    const auto = sheetsAuto(ctx)
    if (o.start === true && auto) l.ensure(parts)
    return json({ ...l.status(parts, Number(o.unnamed) || 0), auto: auto ?? null })
  }
  if (what === 'load') { l.ensure(parts, o.force === true, text(o.allow, 700) || undefined); return json(l.status(parts)) }
  if (what === 'stop') { l.stop(); return json({ ok: true }) }
  if (what === 'facts') return json({ facts: parts.map(p => factsOf(l.store.get(p.key))).filter(Boolean) })
  if (what === 'import') {
    const data = text(o.data, 60e6), key = text(o.key, 60)
    try { return json(await l.importPdf(new Uint8Array(Buffer.from(data, 'base64')), text(o.file, 200) || 'Datenblatt.pdf', parts, key || undefined, o.force === true)) } catch (e) { return bad((e as Error).message, 422) }
  }
  if (what === 'remove') { if (o.all === true) { l.stop(); l.store.clear() } else if (!l.store.remove(text(o.key, 60))) return bad('Dieses Datenblatt gibt es nicht.', 404); return json(l.store.usage()) }
  return bad('Unbekannte Anfrage', 404)
}
