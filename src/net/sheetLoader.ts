// Fehlende Datenblätter im Hintergrund holen: je Bauteiltyp die Quellen der Reihe nach, prüfen, lesen, ablegen. Von selbst gehen nur Nummern aus
// Feldern für Teilenummern hinaus, und nur an bekannte Hersteller und Händler (sources.ts), mit neutraler Kennung und nur, wenn der Schalter
// „Online-Abfragen“ an ist. Beschriftungen und Adressen fremder Rechner werden als Angebot gezeigt (offers) und erst auf Klick benutzt.
// Seiten, die automatische Abrufe ablehnen, werden nicht umgangen. Nur für Node/Electron.
import { READER, type AskPart, type SheetReading } from '../core/datasheet/reading'
import { matchRank } from '../core/datasheet/match'
import { cleanUrl, type SheetPart } from '../core/datasheet/parts'
import { autoUrl, betterUrl, browserUrl, knownHost, makerOf, makerUrls, pdfLinkIn, type SheetSource } from '../core/datasheet/sources'
import { dskey } from '../core/datasheet/store'
import { handleExt, type ExtCtx } from './ext'
import { isOffline, OfflineError, whileOnline, withOfflineFile, assertOnline } from './offline'
import { loadPublic, type LoadOptions } from './safeFetch'
import { readSheetFile } from './sheetRead'
import { SheetStore, type SheetRecord, type Tried } from './sheetStore'

/** Größtes PDF und größte Webseite, die geladen werden; Zeit je Abruf; Abstand zweier Abrufe beim selben Anbieter */
export const PDF_MAX = 40e6, PAGE_MAX = 3e6, LOAD_MS = 45_000, HOST_GAP = 500, PARALLEL = 2
const AGENT = 'BoardLab'
const DAY = 864e5, AGAIN = 30 * DAY, SOON = 0.25 * DAY

export type SheetState = 'da' | 'laedt' | 'wartet' | 'fehlt' | 'offen' | 'frage'
/** Was BoardLab nur auf Klick hinausschickt, Buchstabe für Buchstabe so, wie es hier steht */
export interface Offer { kind: 'text' | 'adresse'; text: string }
export interface SheetStatus {
  key: string; mpn: string; refs: string[]; state: SheetState
  /** warum es fehlt */
  why?: string
  source?: SheetSource; url?: string; at?: string; pages?: number; sha?: string; file?: string; match?: SheetRecord['match']; values?: number
  offers?: Offer[]
  /** Größen, die im Blatt stehen, aber nicht sicher für diese Ausführung gelten */
  gaps?: number
  /** Seite für „Im Browser öffnen“ */
  browser?: string
  /** Das PDF selbst fehlt (Platz geschaffen); Werte und Text sind noch da */
  gone?: true
}
export interface SheetSummary { total: number; have: number; busy: number; missing: number; open: number; /** Bauteile, für die nur eine Beschriftung oder eine fremde Adresse da ist */ asks: number; unnamed: number; offline: boolean; running: boolean; list: SheetStatus[] }

/** Netzstörung (bald wieder versuchen) oder Antwort „gibt es hier nicht“ */
class Later extends Error {}
export interface LoaderOptions { store?: SheetStore; /** nur für Tests */ net?: Pick<LoadOptions, 'reachable' | 'ca'>; gap?: number; read?: typeof readSheetFile; makerUrls?: typeof makerUrls; clean?: typeof cleanUrl; auto?: typeof autoUrl; allowed?: LoadOptions['allowed']; catalog?: (p: SheetPart) => Promise<CatalogHit | null> }
export interface CatalogHit { url: string; mpn?: string; maker?: string }

export class SheetLoader {
  readonly store: SheetStore
  private queue: SheetPart[] = []
  /** Vom Nutzer angeklickte Texte und Adressen, je Bauteiltyp und nur für den nächsten Versuch */
  private allowed = new Map<string, string>()
  private busy = new Map<string, AbortController>()
  private hosts = new Map<string, { next: number; fails: number; until: number }>()
  /** Adresse → Prüfsumme: Viele Widerstände einer Baureihe teilen sich ein PDF */
  private byUrl = new Map<string, string>()
  /** Gespeicherte PDFs, die sich mit dem neuen Leser nicht lesen ließen: erst nach dem nächsten Start oder auf Wunsch noch einmal */
  private unreadable = new Set<string>()
  private idle: (() => void)[] = []
  constructor(private ctx: ExtCtx, private o: LoaderOptions = {}) { this.store = o.store ?? new SheetStore() }

  /**
   * Was fehlt oder neu gelesen werden muss, in die Reihe stellen. force = auch, was vor kurzem nicht zu finden war. allow = Beschriftung oder
   * Adresse, die der Nutzer gerade angeklickt hat: Sie gilt nur, wenn sie genau so an einem dieser Teile steht
   */
  ensure(parts: SheetPart[], force = false, allow?: string): number {
    let n = 0
    for (const p of parts) {
      if (allow && offersOf(p).some(o => o.text === allow)) this.allowed.set(p.key, allow)
      if (this.busy.has(p.key) || this.queue.some(q => q.key === p.key) || !this.due(p, force)) continue
      this.queue.push(p); n++
    }
    this.queue.sort((a, b) => a.rank - b.rank)
    this.pump()
    return n
  }
  private due(p: SheetPart, force: boolean): boolean {
    const r = this.store.get(p.key)
    if (r?.state !== 'da' && !searchable(p) && !this.allowed.has(p.key)) return false
    if (!r) return true
    if (r.state === 'da') return this.store.hasPdf(r.sha) ? r.reader !== READER && (force || !this.unreadable.has(p.key)) || (weak(r) && searchable(p) && (force || Date.now() - Date.parse(r.at) > AGAIN)) : force
    return force || Date.now() - Date.parse(r.at) > (r.soon ? SOON : AGAIN)
  }
  stop(): void { this.queue = []; this.allowed.clear(); for (const c of this.busy.values()) c.abort(new Error('angehalten')) }
  /** Erfüllt sich, wenn nichts mehr läuft */
  done(): Promise<void> { return this.busy.size || this.queue.length ? new Promise(r => this.idle.push(r)) : Promise.resolve() }

  private pump(): void {
    while (this.busy.size < PARALLEL && this.queue.length) {
      const p = this.queue.shift()!, c = new AbortController()
      this.busy.set(p.key, c)
      void this.fetchOne(p, c.signal).catch(e => { if (!(e instanceof OfflineError) && !c.signal.aborted) console.error('[BoardLab] Datenblatt', p.key, (e as Error).message) }).finally(() => { this.busy.delete(p.key); this.pump() })
    }
    if (!this.busy.size && !this.queue.length) for (const f of this.idle.splice(0)) f()
  }

  private async fetchOne(p: SheetPart, signal: AbortSignal): Promise<void> {
    const old = this.store.get(p.key), yes = this.allowed.get(p.key); this.allowed.delete(p.key)
    // Neuere Fassung des Lesers: gespeichertes PDF noch einmal lesen, ohne Netz
    if (old?.state === 'da' && old.sha && old.reader !== READER) { const b = this.store.pdf(old.sha); if (b) { const r = await (this.o.read ?? readSheetFile)({ bytes: b, parts: [ask(p)], ...(old.match?.level === 'nutzer' ? { forced: p.key } : {}) }, { signal }).catch(e => { if (!signal.aborted) this.unreadable.add(p.key); throw e }); const m = r.matches[p.key]; if (m?.ok) this.store.put({ ...old, at: new Date().toISOString(), match: m.match, values: r.values[p.key], gaps: r.gaps[p.key], reader: READER }); else this.store.remove(p.key, 'Das Blatt nennt dieses Teil nicht.'); if (m?.ok) return } }
    if (isOffline(this.ctx.settingsFile)) return
    const tried: Tried[] = [], known = new Set<string>(); let soon = false, part = p
    const attempt = async (source: SheetSource, urls: string[], asked = false): Promise<boolean> => {
      for (const raw of urls) {
        const full = betterUrl((this.o.clean ?? cleanUrl)(raw)), url = asked ? full : (this.o.auto ?? autoUrl)(full)
        if (full && !url) tried.push({ source, url: full, why: `${hostOf(full)} ist BoardLab nicht bekannt und wird nicht von selbst abgerufen.`, manual: true })
        if (!url || known.has(url)) continue
        known.add(url)
        try { await this.take(part, source, url, signal, tried, asked); return true } catch (e) {
          if (signal.aborted || e instanceof OfflineError) throw e
          const refused = /antwortet mit (401|403|429)|getrennt|Webseite|nur Bilder|nicht bekannt/.test((e as Error).message)
          tried.push({ source, url, why: (e as Error).message.slice(0, 200), ...(refused ? { manual: true as const } : {}) })
          // Netzstörung bei der genauesten Adresse: nicht mit einer ungenaueren weitermachen, die ein anderes Teil liefern könnte
          if (e instanceof Later) { soon = true; if (source === 'hersteller') break }
        }
      }
      return false
    }
    if (p.url && await attempt('projekt', [p.url], yes === p.url)) return
    const named = !p.guess || yes === p.mpn
    if (p.lcsc || (p.mpn && named)) {
      const c = await (this.o.catalog ?? (x => this.catalog(x)))(p).catch(e => { if (e instanceof OfflineError) throw e; soon = true; tried.push({ source: 'katalog', url: '', why: 'Der Teilekatalog antwortet gerade nicht.' }); return null })
      if (c) {
        // Mit LCSC-Nummer kennt der Katalog die richtige Teilenummer; die Beschriftung ist dann überflüssig
        if ((!p.mpn || p.guess) && c.mpn) { part = { ...p, mpn: c.mpn }; delete part.guess }
        if (!part.maker && c.maker) part = { ...part, maker: c.maker }
        if (c.url && await attempt('katalog', [c.url])) return
      }
    }
    if ((!part.guess || named) && await attempt('hersteller', (this.o.makerUrls ?? makerUrls)(part))) return
    // Nur das PDF fehlte und kommt gerade nicht wieder, oder es gab nur ein Blatt mit offener Ausführung: behalten, was da ist
    const now = this.store.get(p.key)
    if (now?.state === 'da') { if (weak(now) && !soon) this.store.put({ ...now, at: new Date().toISOString() }); return }
    this.store.put({ v: 1, key: p.key, mpn: part.mpn, ...(part.maker ? { maker: part.maker } : {}), ...(p.lcsc ? { lcsc: p.lcsc } : {}), state: 'fehlt', at: new Date().toISOString(), tried: tried.slice(0, 12), ...(soon ? { soon: true as const } : {}), ...(old?.not ? { not: old.not } : {}) })
  }

  /** Eine Adresse laden, prüfen, lesen, ablegen. Wirft mit dem Grund, wenn es nicht geht */
  private async take(p: SheetPart, source: SheetSource, url: string, signal: AbortSignal, tried: Tried[], asked: boolean): Promise<void> {
    let at = url, bytes: Uint8Array | null = null
    let sha = this.byUrl.get(plain(at)), old = sha ? this.store.pdf(sha) : null
    for (let hop = 0; !old && hop < 2; hop++) {
      const got = await this.load(at, signal, asked)
      if (isPdf(got.bytes)) { bytes = got.bytes; at = got.url; break }
      const link = hop ? '' : pdfLinkIn(got.url, new TextDecoder().decode(got.bytes))
      if (!link) throw new Error(`Unter ${hostOf(at)} liegt eine Webseite, kein PDF.`)
      at = link; sha = this.byUrl.get(plain(at)); old = sha ? this.store.pdf(sha) : null
    }
    bytes = old ?? bytes
    if (!bytes) throw new Error(`Unter ${hostOf(url)} liegt kein PDF.`)
    // Auf einem ausgelasteten Rechner reicht die Zeit manchmal nicht: Das sagt nichts über das Teil, also später noch einmal
    const r = await (this.o.read ?? readSheetFile)({ bytes, parts: [ask(p)] }, { signal }).catch(e => { throw /vertretbarer Zeit/.test((e as Error).message) ? new Later((e as Error).message) : e }), m = r.matches[p.key]
    if (!m.ok) throw new Error(/nur Bilder/.test(m.why) ? m.why : `Passt nicht zum Teil: ${m.why}`)
    if (this.store.get(p.key)?.not?.includes(r.sha)) throw new Error('Dieses Datenblatt wurde für das Teil entfernt.')
    this.byUrl.set(plain(at), r.sha); this.byUrl.set(plain(url), r.sha)
    const have = this.store.get(p.key)
    // Ein besseres Blatt bleibt, ein gleich gutes auch, solange sein PDF noch da ist
    const than = have?.state === 'da' && have.sha !== r.sha ? score(have) - rate(m.match, r.values[p.key]) : -1
    if (than > 0 || (than === 0 && this.store.hasPdf(have?.sha))) { if (m.match.open) throw new Error(DOUBT); return }
    this.keep(p, r, bytes, { source, url: at, ...(tried.length ? { tried } : {}) })
    // Ausführung offen: Das Blatt bleibt als Notlösung, die nächste Quelle kann das richtige haben
    if (m.match.open) throw new Error(DOUBT)
  }
  private keep(p: SheetPart, r: SheetReading, bytes: Uint8Array, how: Pick<SheetRecord, 'source' | 'url' | 'file' | 'tried'>): void {
    const m = r.matches[p.key]; if (!m.ok) return
    const not = this.store.get(p.key)?.not
    this.store.putPdf(r.sha, bytes, r.texts)
    this.store.put({ v: 1, key: p.key, mpn: p.mpn, ...(p.maker ? { maker: p.maker } : {}), ...(p.lcsc ? { lcsc: p.lcsc } : {}), state: 'da', at: new Date().toISOString(), sha: r.sha, size: r.size, pages: r.pages, ...(r.truncated ? { truncated: true } : {}), ...(r.title ? { title: r.title } : {}), ...how, match: m.match, reader: READER, values: r.values[p.key] ?? [], gaps: r.gaps[p.key] ?? [], ...(not ? { not } : {}) })
  }

  private async load(url: string, signal: AbortSignal, asked: boolean): Promise<{ bytes: Uint8Array; url: string }> {
    const host = hostOf(url), h = this.hosts.get(host) ?? { next: 0, fails: 0, until: 0 }
    this.hosts.set(host, h)
    if (h.until > Date.now()) throw new Later(`${host} antwortet gerade nicht.`)
    const wait = Math.max(0, h.next - Date.now()); h.next = Date.now() + wait + (this.o.gap ?? HOST_GAP)
    if (wait) await new Promise(r => setTimeout(r, wait))
    let landed = url
    try {
      const bytes = await withOfflineFile(this.ctx.settingsFile, () => whileOnline(signal, s => loadPublic(url, { max: PDF_MAX, timeout: LOAD_MS, httpsOnly: true, agent: AGENT, accept: 'application/pdf,text/html;q=0.8', signal: s, maxFor: b => isPdf(b) ? PDF_MAX : PAGE_MAX, landed: u => { landed = u }, ...(asked ? {} : { allowed: this.o.allowed ?? (u => knownHost(u.hostname)) }), ...(this.ctx.reachable ? { reachable: this.ctx.reachable } : {}), ...this.o.net }), assertOnline))
      h.fails = 0; return { bytes, url: landed }
    } catch (e) {
      const err = e as Error & { status?: number; answer?: number }
      if (e instanceof OfflineError || signal.aborted) throw e
      // Ablehnung, falsche Adresse, zu groß: endgültig. Keine Antwort oder Serverfehler: später noch einmal, und denselben Anbieter eine Weile in Ruhe lassen
      const gone = err.answer !== undefined ? err.answer < 500 && err.answer !== 429 : /(öffentlichen Internet|gültige|zu groß|nicht bekannt)/.test(err.message)
      if (gone) throw err
      if (++h.fails >= 2) { h.until = Date.now() + 10 * 60_000; h.fails = 0 }
      throw new Later(err.message)
    }
  }

  /** Datenblattadresse und voller Name aus dem Teilekatalog: über die LCSC-Nummer, sonst über die genaue Teilenummer */
  private async catalog(p: SheetPart): Promise<CatalogHit | null> {
    const get = async (route: string) => { const r = await handleExt('GET', route, '', this.ctx), j = JSON.parse(typeof r.body === 'string' ? r.body : new TextDecoder().decode(r.body)) as { error?: string; failed?: string[]; data?: { componentPageInfo?: { list?: Record<string, unknown>[] } } }; if (r.status !== 200) throw r.status === 403 ? new OfflineError() : new Error(j.error); return j }
    const read = (x: Record<string, unknown> | undefined): CatalogHit | null => x ? { url: cleanUrl(String(x.dataManualUrl ?? '')), mpn: String(x.componentModelEn ?? ''), maker: String(x.componentBrandEn ?? '') } : null
    if (p.lcsc) { const j = await get('/jlc/parts?codes=' + p.lcsc); if (j.failed?.length) throw new Error('keine Antwort'); return read(j.data?.componentPageInfo?.list?.[0]) }
    if (dskey(p.mpn).length < 5) return null
    const list = (await get('/search?q=' + encodeURIComponent(p.mpn))).data?.componentPageInfo?.list ?? [], want = dskey(p.mpn), maker = makerOf(p)
    const same = list.filter(x => dskey(String(x.componentModelEn ?? '')) === want), hit = same.find(x => maker?.brand.test(String(x.componentBrandEn ?? ''))) ?? (p.maker && maker ? undefined : same[0])
    return read(hit)
  }

  /** Vom Nutzer hineingezogenes PDF: einem Teil fest zugeordnet (key) oder allen, die es nennt */
  async importPdf(bytes: Uint8Array, file: string, parts: SheetPart[], key?: string, force = false): Promise<{ taken: { key: string; mpn: string }[]; why?: string }> {
    if (!isPdf(bytes)) return { taken: [], why: `${file} ist keine PDF-Datei.` }
    if (bytes.length > PDF_MAX) return { taken: [], why: `${file} ist zu groß (Grenze: ${PDF_MAX / 1e6} MB).` }
    const ps = key ? parts.filter(p => p.key === key) : parts.filter(p => p.mpn && score(this.store.get(p.key)) < BEST)
    if (!ps.length) return { taken: [], why: key ? 'Dieses Bauteil gibt es auf der Platine nicht.' : 'Alle Bauteile mit Teilenummer haben schon ein Datenblatt.' }
    const r = await (this.o.read ?? readSheetFile)({ bytes, parts: ps.map(ask), ...(key && force ? { forced: key } : {}) })
    // Ohne festes Ziel ersetzt ein Blatt nur ein schlechteres: Das richtige verdrängt das der Baureihe, nie umgekehrt
    const fits = ps.filter(p => r.matches[p.key]?.ok), taken = key ? fits : fits.filter(p => { const m = r.matches[p.key]; return m.ok && !this.store.get(p.key)?.not?.includes(r.sha) && rate(m.match, r.values[p.key]) > score(this.store.get(p.key)) })
    for (const p of taken) this.keep(p, r, bytes, { source: 'nutzer', file: file.slice(0, 200) })
    const no = r.matches[ps[0].key]
    return { taken: taken.map(p => ({ key: p.key, mpn: p.mpn })), ...(taken.length ? {} : { why: key && no && !no.ok ? no.why : fits.length ? `${file} passt zu ${fits[0].mpn}${fits.length > 1 ? ` und ${fits.length - 1} weiteren` : ''}, dort liegt aber schon ein mindestens so gutes Datenblatt.` : `${file} nennt keines der fehlenden Bauteile.` }) }
  }

  /** Lädt oder wartet gerade etwas? */
  get running(): boolean { return this.busy.size + this.queue.length > 0 }
  status(parts: SheetPart[], unnamed = 0): SheetSummary {
    const list = parts.map((p): SheetStatus => {
      const r = this.store.get(p.key), base = { key: p.key, mpn: p.mpn || p.lcsc || p.key, refs: p.refs }
      const live = this.busy.has(p.key) ? 'laedt' as const : this.queue.some(q => q.key === p.key) ? 'wartet' as const : undefined
      if (r?.state === 'da') return { ...base, state: 'da', source: r.source, url: r.url, at: r.at, pages: r.pages, sha: r.sha, file: r.file, match: r.match, values: r.values?.length ?? 0, ...(r.gaps?.length ? { gaps: r.gaps.length } : {}), ...(this.store.hasPdf(r.sha) ? {} : { gone: true as const }) }
      if (live) return { ...base, state: live }
      const offers = offersOf(p), can = searchable(p)
      const manual = r?.tried?.find(t => t.manual)?.url, page = browserUrl({ ...p, mpn: p.mpn || r?.mpn || '' }, manual)
      return { ...base, state: r ? 'fehlt' : can ? 'offen' : 'frage', ...(offers.length && (r || !can) ? { offers } : {}), ...(r ? { why: whyMissing(r), at: r.at } : {}), ...(page ? { browser: page } : {}) }
    })
    const n = (s: SheetState) => list.filter(x => x.state === s).length
    return { total: list.length, have: n('da'), busy: n('laedt') + n('wartet'), missing: n('fehlt'), open: n('offen'), asks: n('frage'), unnamed, offline: isOffline(this.ctx.settingsFile), running: this.running, list }
  }
}

/** Güte eines Blatts für ein Teil: zuerst, wie sicher es dazugehört, dann, ob es Werte hergibt */
const rate = (m: SheetRecord['match'], values?: unknown[]): number => matchRank(m) * 2 + (values?.length ? 1 : 0)
const score = (r: SheetRecord | undefined): number => r?.state === 'da' ? rate(r.match, r.values) : 0
const BEST = 9, DOUBT = 'Ausführung im Datenblatt nicht gefunden.'
const weak = (r: SheetRecord): boolean => matchRank(r.match) === 1
/** Kann BoardLab für dieses Teil von selbst suchen? */
const searchable = (p: SheetPart): boolean => !p.guess || !!p.lcsc || !!autoUrl(p.url)
/** Was der Nutzer zusätzlich freigeben kann: die Beschriftung als Suchtext, eine Adresse bei einem fremden Rechner oder mit gekürzter Abfrage */
export function offersOf(p: SheetPart): Offer[] {
  return [...(p.guess && !p.lcsc && p.mpn ? [{ kind: 'text' as const, text: p.mpn }] : []), ...(p.url && autoUrl(p.url) !== p.url ? [{ kind: 'adresse' as const, text: p.url }] : [])]
}

function whyMissing(r: SheetRecord): string {
  const t = r.tried ?? []
  if (!t.length) return 'Zu dieser Teilenummer ist keine Adresse bekannt.'
  const wrong = t.find(x => /Passt nicht|nur Bilder/.test(x.why)); if (wrong) return wrong.why
  if (r.soon) return 'Die Quelle hat nicht geantwortet, BoardLab versucht es später noch einmal.'
  const strange = t.find(x => /nicht bekannt/.test(x.why)); if (strange) return strange.why
  if (t.some(x => x.manual)) return 'Die Seite gibt das PDF nur im Browser heraus.'
  return t[t.length - 1].why
}
const ask = (p: SheetPart): AskPart => ({ key: p.key, mpn: p.mpn, ...(p.maker ? { maker: p.maker } : {}), ...(p.pkg ? { pkg: p.pkg } : {}) })
const plain = (u: string) => u.replace(/#.*$/, '').replace(/\?.*$/, q => q.match(/\b(?:fileId|did)=[^&]+/)?.[0] ?? '')
const hostOf = (u: string) => { try { return new URL(u).hostname } catch { return u.slice(0, 60) } }
export const isPdf = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, Math.min(1024, b.length)).includes('%PDF-')
