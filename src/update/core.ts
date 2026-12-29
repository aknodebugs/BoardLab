// Update-Kern ohne Electron: Releases auf GitHub lesen, passende neuere Version wählen, Installer laden und prüfen.
// Läuft im Hauptprozess (mit Electrons net.fetch) und in den Tests (mit Nodes fetch gegen einen nachgestellten Server).
//
// Ein Release gilt als Update, wenn es
//   - kein Entwurf ist (Vorabversionen nur, wenn eingeschaltet),
//   - einen Tag „v<Version>" mit gültiger Versionsnummer trägt, die höher ist als die installierte,
//   - den Installer „BoardLab-Setup-<Version>.exe" und die Prüfdatei „boardlab-update.json" enthält.
// Die Prüfdatei nennt Version, Dateiname, Größe und SHA-512 des Installers; geladen wird nur, was dazu passt.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, readdirSync, rmSync, statSync, renameSync, mkdirSync, type WriteStream } from 'node:fs'
import { join, resolve } from 'node:path'
import { readCapped } from '../net/safeFetch'
import { within } from '../net/timeLimit'
import type { UpdateNote, UpdateOffer, UpdateProgress } from './types'

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** öffentliches Repository nur mit Installern und Änderungsliste – Updates ohne Konto und ohne Schlüssel */
export const DEFAULT_REPO = 'aknodebugs/BoardLab-Releases'
/**
 * Umgebungsvariablen, aus denen ein Schlüssel kommen darf. Das öffentliche Repository braucht keinen: Dort zählt nur, was ausdrücklich für
 * BoardLab gesetzt ist. Die allgemeinen Schlüssel dieses Rechners (GH_TOKEN, GitHub-Kommandozeile) haben oft volle Rechte und machten
 * jede Suche dem Konto zuordenbar; sie gelten nur für ein eigenes, vielleicht privates Repository. An einen Testserver gehen sie nie.
 */
export const tokenNames = (repo: string, testServer: boolean): string[] => ['BOARDLAB_GITHUB_TOKEN', ...(testServer || repo === DEFAULT_REPO ? [] : ['GH_TOKEN', 'GITHUB_TOKEN'])]
/** Quellcode-Repository; bis 0.3.0 suchten installierte Fassungen dort, deshalb wird dorthin weiter mitveröffentlicht */
export const LEGACY_REPO = 'aknodebugs/BoardLab'
export const DEFAULT_API = 'https://api.github.com'
export const MANIFEST_NAME = 'boardlab-update.json'
export const setupName = (version: string) => `BoardLab-Setup-${version}.exe`
/** Version aus einem Installer-Namen wie „BoardLab-Setup-0.3.0-beta.1.exe(.part)"; sonst null */
export const setupVersion = (name: string) => /^BoardLab-Setup-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+?)?)\.exe(?:\.part)?$/i.exec(name)?.[1] ?? null

// ---------------------------------------------------------------- Versionen

export interface Version { major: number; minor: number; patch: number; pre: (string | number)[] }

/** „v1.2.3", „1.2.3-beta.2", „1.2" (→ 1.2.0). Alles andere: null. */
export function parseVersion(s: string): Version | null {
  const m = /^v?(\d{1,6})\.(\d{1,6})(?:\.(\d{1,6}))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(s.trim())
  if (!m) return null
  const pre = m[4] ? m[4].split('.').map(p => /^\d+$/.test(p) ? Number(p) : p) : []
  if (pre.some(p => p === '')) return null
  return { major: +m[1], minor: +m[2], patch: m[3] ? +m[3] : 0, pre }
}
export const formatVersion = (v: Version) => `${v.major}.${v.minor}.${v.patch}${v.pre.length ? '-' + v.pre.join('.') : ''}`

/** Rangfolge nach SemVer: 1.0.0-alpha < 1.0.0-alpha.1 < 1.0.0-beta < 1.0.0. Ungültige Nummern stehen ganz unten. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a), y = parseVersion(b)
  if (!x || !y) return x ? 1 : y ? -1 : 0
  for (const k of ['major', 'minor', 'patch'] as const) if (x[k] !== y[k]) return x[k] < y[k] ? -1 : 1
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i]
    if (p === undefined) return -1
    if (q === undefined) return 1
    if (p === q) continue
    if (typeof p === 'number' && typeof q === 'number') return p < q ? -1 : 1
    if (typeof p === 'number') return -1
    if (typeof q === 'number') return 1
    return p < q ? -1 : 1
  }
  return 0
}

// ---------------------------------------------------------------- Releases auswählen

export interface GhAsset { id: number; name: string; size: number; url: string; browser_download_url: string; content_type?: string; state?: string; /** „sha256:<hex>", von GitHub berechnet */ digest?: string | null }
export interface GhRelease { id?: number; tag_name: string; name: string | null; body: string | null; draft: boolean; prerelease: boolean; published_at: string | null; html_url: string; assets: GhAsset[] }
export interface Candidate { release: GhRelease; version: string; setup: GhAsset; manifest: GhAsset }

/** Text der Änderungen: ohne HTML-Kommentare, einheitliche Zeilenenden, begrenzte Länge. */
export function cleanNotes(body: string | null | undefined): string {
  const t = (body ?? '').replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').trim()
  return t.length > 20000 ? t.slice(0, 20000) + '\n\n…' : t
}

/** Brauchbare Releases, neueste zuerst. */
export function candidates(releases: GhRelease[], o: { prerelease?: boolean } = {}): Candidate[] {
  const out: Candidate[] = []
  for (const r of Array.isArray(releases) ? releases : []) {
    if (!r || r.draft || (r.prerelease && !o.prerelease) || typeof r.tag_name !== 'string') continue
    const v = parseVersion(r.tag_name)
    if (!v) continue
    const version = formatVersion(v)
    const ok = (a: GhAsset) => a && (a.state === undefined || a.state === 'uploaded')
    const setup = r.assets?.find(a => ok(a) && a.name === setupName(version))
    const manifest = r.assets?.find(a => ok(a) && a.name === MANIFEST_NAME)
    if (setup && manifest) out.push({ release: r, version, setup, manifest })
  }
  return out.sort((a, b) => compareVersions(b.version, a.version))
}

/** Neueste Version über der installierten, dazu die Änderungen aller übersprungenen Zwischenversionen. */
export function pickUpdate(releases: GhRelease[], current: string, o: { prerelease?: boolean } = {}): { latest: Candidate; notes: UpdateNote[] } | null {
  // Läuft selbst eine Vorabversion, sind Vorabversionen derselben Reihe immer erlaubt
  const pre = o.prerelease || (parseVersion(current)?.pre.length ?? 0) > 0
  const newer = candidates(releases, { prerelease: pre }).filter(c => compareVersions(c.version, current) > 0)
  if (!newer.length) return null
  // Änderungen auch aus Releases ohne Installer (z. B. nur Dokumentation) mitnehmen, solange sie dazwischen liegen
  const notes: UpdateNote[] = []
  for (const r of releases) {
    if (!r || r.draft || (r.prerelease && !pre)) continue
    const v = parseVersion(r.tag_name ?? '')
    if (!v) continue
    const version = formatVersion(v)
    if (compareVersions(version, current) <= 0 || compareVersions(version, newer[0].version) > 0) continue
    notes.push({ version, date: (r.published_at ?? '').slice(0, 10), title: (r.name ?? '').trim() || `BoardLab ${version}`, notes: cleanNotes(r.body) })
  }
  notes.sort((a, b) => compareVersions(b.version, a.version))
  return { latest: newer[0], notes }
}

export function toOffer(current: string, pick: { latest: Candidate; notes: UpdateNote[] }): UpdateOffer {
  const c = pick.latest
  return { current, version: c.version, date: (c.release.published_at ?? '').slice(0, 10), file: c.setup.name, size: c.setup.size, notes: pick.notes, url: c.release.html_url }
}

// ---------------------------------------------------------------- Prüfdatei

export interface Manifest { version: string; file: string; size: number; sha512: string }

/** Liest boardlab-update.json und prüft, dass sie zum Release passt. */
export function parseManifest(text: string, c: Candidate): Manifest {
  let j: Partial<Manifest>
  try { j = JSON.parse(text.replace(/^﻿/, '')) } catch { throw new UpdateError('manifest', 'Die Prüfdatei des Updates ist beschädigt.') }
  const sha = String(j.sha512 ?? '').toLowerCase()
  if (j.version !== c.version) throw new UpdateError('manifest', `Die Prüfdatei gehört zu Version ${j.version ?? '?'}, nicht zu ${c.version}.`)
  if (j.file !== c.setup.name) throw new UpdateError('manifest', `Die Prüfdatei nennt ${j.file ?? '?'} statt ${c.setup.name}.`)
  if (typeof j.size !== 'number' || j.size !== c.setup.size) throw new UpdateError('manifest', 'Die Größe des Installers stimmt nicht mit der Prüfdatei überein.')
  if (!/^[0-9a-f]{128}$/.test(sha)) throw new UpdateError('manifest', 'Die Prüfdatei enthält keine gültige SHA-512-Prüfsumme.')
  return { version: j.version, file: j.file, size: j.size, sha512: sha }
}

// ---------------------------------------------------------------- GitHub

/** Ein neuer Zugangsschlüssel ließ sich bei GitHub nicht prüfen: Fehlertext, oder '' = trotzdem speichern (es ist noch keiner da, der verloren ginge) */
export const uncheckedToken = (e: { kind: string; message: string }, has: boolean, off: boolean): string =>
  e.kind !== 'offline' && e.kind !== 'timeout' ? e.message : off ? 'Die Online-Abfragen wurden gerade ausgeschaltet. Der Schlüssel ist nicht geprüft und nicht gespeichert.' : has ? `${e.message} Der neue Schlüssel ist nicht geprüft, der bisherige bleibt.` : ''
export type UpdateErrorKind = 'offline' | 'timeout' | 'notfound' | 'auth' | 'ratelimit' | 'http' | 'manifest' | 'download' | 'checksum' | 'cancelled' | 'disk'
export class UpdateError extends Error {
  constructor(public kind: UpdateErrorKind, message: string) { super(message) }
}

export interface Feed {
  fetch: Fetch
  /** https://api.github.com – oder ein nachgestellter Server in den Tests */
  api: string
  repo: string
  /** Zugang für private Repositories; geht nur an die API-Adresse, nie an den Dateispeicher */
  token?: string
  userAgent: string
  timeoutMs?: number
}

const isLoopback = (u: URL) => u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
function headers(feed: Feed, url: string, accept: string): Record<string, string> {
  const h: Record<string, string> = { Accept: accept, 'User-Agent': feed.userAgent, 'X-GitHub-Api-Version': '2022-11-28' }
  // Schlüssel nur an die API selbst
  if (feed.token && new URL(url).origin === new URL(feed.api).origin) h.Authorization = `Bearer ${feed.token}`
  return h
}
function networkError(e: unknown, what: string, outer?: AbortSignal): UpdateError {
  if (e instanceof UpdateError) return e
  if (outer?.aborted) return new UpdateError('cancelled', 'Abgebrochen.')
  const err = e as { name?: string; message?: string; cause?: { code?: string } }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return new UpdateError('timeout', `${what}: keine Antwort von GitHub (Zeitüberschreitung).`)
  // Fehlertexte von fetch können den Kopf samt Schlüssel enthalten („Bearer …" is an invalid header value) – nie weitergeben
  const detail = err?.cause?.code ?? (err?.message && !/bearer|header|authori/i.test(err.message) ? err.message : err?.message ? 'ungültiger Zugangsschlüssel' : 'kein Netz')
  return new UpdateError('offline', `${what}: GitHub ist nicht erreichbar (${detail}).`)
}
async function httpError(r: Response, what: string, hasToken: boolean): Promise<UpdateError> {
  if (r.status === 404) return new UpdateError('notfound', hasToken
    ? `${what}: Repository oder Datei nicht gefunden – reicht der GitHub-Zugang für dieses Repository?`
    : `${what}: Repository nicht gefunden. Ist es privat, braucht BoardLab dafür einen GitHub-Zugang.`)
  if (r.status === 401) return new UpdateError('auth', `${what}: GitHub lehnt den Zugang ab (ungültig oder abgelaufen).`)
  if ((r.status === 403 || r.status === 429) && (r.headers.get('x-ratelimit-remaining') === '0' || r.status === 429)) {
    const reset = Number(r.headers.get('x-ratelimit-reset')) * 1000
    const when = reset > 0 ? ` – wieder möglich ab ${new Date(reset).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : ''
    return new UpdateError('ratelimit', `${what}: zu viele Anfragen an GitHub${when}.`)
  }
  if (r.status === 403) return new UpdateError('auth', `${what}: GitHub verweigert den Zugriff (403) – fehlt dem Zugang die Leseberechtigung?`)
  return new UpdateError('http', `${what}: GitHub antwortet mit ${r.status}.`)
}

/** Die letzten Releases (neueste zuerst, höchstens 30 – mehr Zwischenversionen braucht das Changelog nicht). */
export async function listReleases(feed: Feed, outer?: AbortSignal): Promise<GhRelease[]> {
  const url = `${feed.api}/repos/${feed.repo}/releases?per_page=30`
  let r: Response
  try { r = await feed.fetch(url, { headers: headers(feed, url, 'application/vnd.github+json'), signal: within(feed.timeoutMs ?? 15000, outer) }) } catch (e) { throw networkError(e, 'Suche nach Updates', outer) }
  if (!r.ok) throw await httpError(r, 'Suche nach Updates', !!feed.token)
  let j: unknown
  try { j = await r.json() } catch (e) {
    const n = (e as Error)?.name
    throw n === 'TimeoutError' || n === 'AbortError' ? networkError(e, 'Suche nach Updates', outer) : new UpdateError('http', 'Suche nach Updates: unerwartete Antwort von GitHub.')
  }
  if (!Array.isArray(j)) throw new UpdateError('http', 'Suche nach Updates: unerwartete Antwort von GitHub.')
  return j as GhRelease[]
}

/**
 * GitHub fragen. Lehnt es den Schlüssel ab (abgelaufen), noch einmal ohne: Das öffentliche Repository braucht keinen, und
 * ein vergessener Schlüssel in der Umgebung oder in gh soll kein Update verhindern. own = in den Einstellungen hinterlegt –
 * dort soll es auffallen. Rückgabe mit dem Zugang, der ging.
 */
export async function withOpenAccess<T>(feed: Feed, own: boolean, ask: (feed: Feed) => Promise<T>): Promise<{ feed: Feed; value: T }> {
  try { return { feed, value: await ask(feed) } } catch (e) {
    if (own || !feed.token || !(e instanceof UpdateError && e.kind === 'auth')) throw e
    const open = { ...feed, token: undefined }
    return { feed: open, value: await ask(open) }
  }
}

/**
 * Datei eines Releases öffnen. Über die API-Adresse der Datei (geht auch bei privaten Repositories); GitHub leitet auf
 * einen Dateispeicher mit signierter Adresse weiter – dorthin geht der Schlüssel nicht mit (der Speicher lehnt ihn ab).
 */
export async function openAsset(feed: Feed, asset: GhAsset, o: { signal?: AbortSignal; range?: number; timeoutMs?: number } = {}): Promise<Response> {
  const api = new URL(feed.api)
  const first = asset.url && new URL(asset.url).origin === api.origin ? asset.url : `${feed.api}/repos/${feed.repo}/releases/assets/${asset.id}`
  const extra: Record<string, string> = o.range ? { Range: `bytes=${o.range}-` } : {}
  const ms = o.timeoutMs ?? feed.timeoutMs ?? 15000
  /**
   * Ein Abruf mit Frist nur bis zur Antwort (Kopfzeilen) – danach darf der Inhalt beliebig lange fließen und bleibt an o.signal
   * gebunden; ob er hängt, überwacht downloadSetup selbst.
   */
  const get = async (url: string, h: Record<string, string>, redirect: RequestRedirect) => {
    const late = new AbortController()
    const timer = setTimeout(() => late.abort(new DOMException('Zeitüberschreitung', 'TimeoutError')), ms)
    try { return await feed.fetch(url, { headers: h, redirect, signal: o.signal ? AbortSignal.any([o.signal, late.signal]) : late.signal }) } catch (e) { throw networkError(e, 'Download', o.signal) } finally { clearTimeout(timer) }
  }
  let r = await get(first, { ...headers(feed, first, 'application/octet-stream'), ...extra }, 'manual')
  for (let hop = 0, at = first; hop < 5 && r.status >= 300 && r.status < 400; hop++) {
    const loc = r.headers.get('location')
    if (!loc) break
    void r.body?.cancel().catch(() => undefined)
    const next = new URL(loc, at)
    if (next.protocol !== 'https:' && !(next.protocol === 'http:' && isLoopback(next))) throw new UpdateError('download', 'Download: GitHub leitet auf eine unsichere Adresse um.')
    at = next.toString()
    r = await get(at, { 'User-Agent': feed.userAgent, Accept: 'application/octet-stream', ...extra, ...(next.origin === api.origin ? headers(feed, at, 'application/octet-stream') : {}) }, 'manual')
  }
  // Manche Umgebungen liefern bei redirect: 'manual' nur eine undurchsichtige Antwort – dann folgen lassen
  // (Browser-Fetch entfernt den Schlüssel bei einem Wechsel des Ursprungs selbst).
  if (r.type === 'opaqueredirect' || r.status === 0) r = await get(first, { ...headers(feed, first, 'application/octet-stream'), ...extra }, 'follow')
  if (!(r.ok || r.status === 206)) throw await httpError(r, 'Download', !!feed.token)
  return r
}

/** Prüfdatei eines Kandidaten laden und prüfen. */
export async function fetchManifest(feed: Feed, c: Candidate, signal?: AbortSignal): Promise<Manifest> {
  const r = await openAsset(feed, c.manifest, { signal })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new UpdateError('timeout', 'Prüfdatei: keine Antwort von GitHub (Zeitüberschreitung).')), feed.timeoutMs ?? 15000) })
  try {
    return parseManifest(new TextDecoder().decode(await Promise.race([readCapped(r, 65536, 'Die Prüfdatei'), late])), c)
  } catch (e) {
    void r.body?.cancel().catch(() => undefined)
    if ((e as { status?: number }).status === 413) throw new UpdateError('manifest', 'Die Prüfdatei des Updates ist unerwartet groß.')
    throw e instanceof UpdateError ? e : networkError(e, 'Prüfdatei', signal)
  } finally { clearTimeout(timer) }
}

// ---------------------------------------------------------------- Laden und prüfen

export async function sha512File(path: string): Promise<string> { return (await hashFile(path)).sha512 }
/** SHA-512 (eigene Prüfdatei) und SHA-256 (von GitHub selbst beim Hochladen berechnet) in einem Durchgang */
async function hashFile(path: string): Promise<{ sha512: string; sha256: string }> {
  const a = createHash('sha512'), b = createHash('sha256')
  await new Promise<void>((res, rej) => createReadStream(path).on('data', d => { a.update(d); b.update(d) }).on('end', () => res()).on('error', rej))
  return { sha512: a.digest('hex'), sha256: b.digest('hex') }
}
/** „sha256:<hex>" aus assets[].digest – fehlt bei Dateien, die vor Mitte 2025 hochgeladen wurden */
export const githubSha256 = (a: GhAsset) => /^sha256:([0-9a-f]{64})$/i.exec(a.digest ?? '')?.[1]?.toLowerCase()

export interface DownloadOptions {
  feed: Feed
  asset: GhAsset
  manifest: Manifest
  /** Ordner für den Installer (wird angelegt; ältere Installer darin werden entfernt) */
  dir: string
  onProgress?(p: UpdateProgress): void
  onLog?(text: string, level?: 'ok' | 'warn' | 'error'): void
  signal?: AbortSignal
  /** ohne neue Daten so lange → Abbruch (ms) */
  stallMs?: number
}

/** Diese Datei legt der Installer neben app.asar, wenn sich das Programm nicht ersetzen ließ (tools/installer-nsh.mjs) */
export const INCOMPLETE_FILE = 'update-unvollstaendig.txt'
/** Version aus diesem Vermerk, leer wenn er unbrauchbar ist */
export const incompleteVersion = (text: string): string => /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.exec(text.trim())?.[0] ?? ''

/** Installer im Update-Ordner löschen, für die drop gilt – anderes darin gehört nicht BoardLab und bleibt. Rückgabe: Zahl der gesperrten Dateien. */
export function dropSetups(dir: string, drop: (version: string, name: string) => boolean): number {
  let locked = 0
  for (const f of readdirSync(dir)) {
    const v = setupVersion(f)
    if (v && drop(v, f)) try { rmSync(join(dir, f), { force: true }) } catch { locked++ }
  }
  return locked
}

const mb = (n: number) => (n / 1048576).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB'

/**
 * Lädt den Installer nach dir/<Dateiname>.part. Ein abgebrochener Download wird fortgesetzt, wenn der Server
 * Teilabrufe kann. Liegt der Installer schon vollständig und geprüft da, wird nichts geladen (cached).
 * Geprüft wird danach mit verifySetup.
 */
export async function downloadSetup(o: DownloadOptions): Promise<{ path: string; cached: boolean }> {
  const { manifest: m } = o
  const log = (t: string, l?: 'ok' | 'warn' | 'error') => o.onLog?.(t, l)
  try { mkdirSync(o.dir, { recursive: true }) } catch (e) { throw new UpdateError('disk', `Ordner für das Update lässt sich nicht anlegen: ${(e as Error).message}`) }
  dropSetups(o.dir, (_, f) => f !== m.file && f !== m.file + '.part') // andere Installer; ein gerade benutzter bleibt liegen
  const final = join(o.dir, m.file), part = final + '.part'
  if (existsSync(final)) {
    if (statSync(final).size === m.size && await sha512File(final) === m.sha512) {
      log(`${m.file} liegt schon vollständig bereit.`, 'ok')
      o.onProgress?.({ received: m.size, total: m.size, speed: 0, eta: 0 })
      return { path: final, cached: true }
    }
    rmSync(final, { force: true })
  }
  let have = existsSync(part) ? statSync(part).size : 0
  if (have > m.size) { rmSync(part, { force: true }); have = 0 }
  else if (have === m.size) {
    // vollständig geladen, aber noch nicht geprüft (z. B. Umbenennen scheiterte oder BoardLab wurde dazwischen beendet):
    // nicht neu laden – verifySetup prüft und verwirft sie, falls sie nicht stimmt
    log(`${m.file} ist schon vollständig geladen.`, 'ok')
    o.onProgress?.({ received: m.size, total: m.size, speed: 0, eta: 0 })
    return { path: part, cached: true }
  }

  let r = await openAsset(o.feed, o.asset, { signal: o.signal, range: have || undefined, timeoutMs: 30000 })
  if (have && r.status === 206) log(`Setze den Download bei ${mb(have)} fort.`)
  else {
    if (have) log('Der Server kann nicht fortsetzen – lade von vorn.', 'warn')
    have = 0
    if (r.status === 206) { void r.body?.cancel().catch(() => undefined); r = await openAsset(o.feed, o.asset, { signal: o.signal, timeoutMs: 30000 }) }
  }
  const len = Number(r.headers.get('content-length') ?? NaN)
  if (Number.isFinite(len) && have + len !== m.size) {
    void r.body?.cancel().catch(() => undefined); rmSync(part, { force: true })
    throw new UpdateError('download', `Download: GitHub liefert ${mb(have + len)}, erwartet sind ${mb(m.size)}.`)
  }
  if (!r.body) throw new UpdateError('download', 'Download: leere Antwort.')

  let out: WriteStream
  try { out = createWriteStream(part, { flags: have ? 'a' : 'w' }) } catch (e) { throw new UpdateError('disk', `Update lässt sich nicht speichern: ${(e as Error).message}`) }
  const outDone = new Promise<void>((res, rej) => { out.on('finish', () => res()); out.on('error', rej) })
  outDone.catch(() => undefined)
  const deadErr = () => out.errored ?? new Error('Datei wurde unerwartet geschlossen')
  // Schreiben mit Gegendruck. Eine schon gescheiterte Datei (Öffnen verweigert, Platte voll) darf nicht übersehen
  // werden – auf ein „drain" einer zerstörten Datei würde der Download sonst für immer warten.
  const writeChunk = (v: Uint8Array) => new Promise<void>((res, rej) => {
    if (out.errored || out.destroyed) return rej(deadErr())
    if (out.write(v)) return res()
    const fin = (err?: unknown) => { out.off('drain', onDrain); out.off('error', fin); out.off('close', onClose); if (err) rej(err); else res() }
    const onDrain = () => fin()
    const onClose = () => fin(deadErr())
    out.once('drain', onDrain); out.once('error', fin); out.once('close', onClose)
  })
  const reader = r.body.getReader()
  let received = have, lastEmit = 0, lastBytes = have, lastTime = Date.now(), speed = 0
  const t0 = Date.now()
  const emit = (force = false) => {
    const now = Date.now()
    if (!force && now - lastEmit < 150) return
    const dt = (now - lastTime) / 1000
    if (dt >= 0.25) { const s = (received - lastBytes) / dt; speed = speed ? speed * 0.7 + s * 0.3 : s; lastBytes = received; lastTime = now }
    lastEmit = now
    o.onProgress?.({ received, total: m.size, speed, eta: received >= m.size ? 0 : speed > 0 ? (m.size - received) / speed : -1 })
  }
  // hängt die Verbindung, ohne zu brechen: nach stallMs ohne neue Daten abbrechen
  const stallMs = o.stallMs ?? 30000
  const stallErr = () => new UpdateError('timeout', `Download: seit ${Math.round(stallMs / 1000)} s kommen keine Daten mehr. Beim nächsten Versuch geht es dort weiter.`)
  // Je Lesevorgang ein eigenes Versprechen mit eigener Uhr: gemessen wird nur das Warten auf Daten aus dem Netz, nicht
  // das Schreiben (ein langsamer Datenordner darf die Uhr weder verbrauchen noch einen falschen Abbruch auslösen).
  // Kein race() gegen ein langlebiges „stalled": das hielte jeden gelesenen Block (also den ganzen Installer) im Speicher.
  const read = () => new Promise<ReadableStreamReadResult<Uint8Array>>((res, rej) => {
    const t = setTimeout(() => rej(stallErr()), stallMs)
    reader.read().then(v => { clearTimeout(t); res(v) }, e => { clearTimeout(t); rej(e) })
  })
  try {
    for (;;) {
      const { done, value } = await read()
      if (done) break
      if (o.signal?.aborted) throw o.signal.reason
      if (received + value.byteLength > m.size) throw new UpdateError('download', 'Download: mehr Daten als angekündigt.')
      await writeChunk(value)
      received += value.byteLength
      emit()
    }
    out.end(); await outDone // ein Fehler beim letzten Schreiben landet so auch in der Fehlerbehandlung unten
  } catch (e) {
    void reader.cancel().catch(() => undefined)
    if (!out.destroyed) { out.end(); await outDone.catch(() => undefined) }
    if (o.signal?.aborted) throw new UpdateError('cancelled', 'Abgebrochen – das bisher Geladene bleibt für den nächsten Versuch liegen.')
    if (e instanceof UpdateError) { if (e.kind === 'download') rmSync(part, { force: true }); throw e }
    const code = (e as NodeJS.ErrnoException)?.code
    if (code && ['ENOSPC', 'EACCES', 'EPERM', 'EBUSY', 'EROFS', 'EIO', 'EDQUOT'].includes(code)) throw new UpdateError('disk', `Update lässt sich nicht speichern (${code}) – ist auf dem Laufwerk Platz und der Ordner ${o.dir} beschreibbar?`)
    throw new UpdateError('download', `Download unterbrochen bei ${mb(received)} von ${mb(m.size)} (${(e as Error)?.message ?? e}). Beim nächsten Versuch geht es dort weiter.`)
  }
  emit(true)
  const secs = Math.max(0.1, (Date.now() - t0) / 1000)
  log(`${mb(received - have)} in ${secs.toLocaleString('de-DE', { maximumFractionDigits: 1 })} s geladen.`, 'ok')
  if (received !== m.size) throw new UpdateError('download', `Download unvollständig: ${mb(received)} von ${mb(m.size)}. Beim nächsten Versuch geht es dort weiter.`)
  return { path: part, cached: false }
}

/**
 * Größe und SHA-512 gegen die Prüfdatei, dazu – falls GitHub sie liefert – SHA-256 gegen den Wert, den GitHub beim
 * Hochladen selbst berechnet hat. Passt alles, bekommt die Datei ihren richtigen Namen; sonst wird sie gelöscht.
 */
export async function verifySetup(path: string, m: Manifest, sha256?: string): Promise<{ path: string; github: boolean }> {
  const final = path.endsWith('.part') ? path.slice(0, -5) : path
  const size = existsSync(path) ? statSync(path).size : -1
  if (size !== m.size) { rmSync(path, { force: true }); throw new UpdateError('checksum', `Der Installer hat ${size} statt ${m.size} Byte – verworfen.`) }
  const h = await hashFile(path)
  if (h.sha512 !== m.sha512) { rmSync(path, { force: true }); throw new UpdateError('checksum', 'Die Prüfsumme (SHA-512) des Installers stimmt nicht – die Datei wurde verworfen. Bitte erneut versuchen.') }
  if (sha256 && h.sha256 !== sha256) { rmSync(path, { force: true }); throw new UpdateError('checksum', 'Die Prüfsumme von GitHub (SHA-256) passt nicht zum Installer – die Datei wurde verworfen.') }
  // Ein Virenscanner hält die frisch geschriebene .exe oft kurz offen – dann einen Moment warten statt aufzugeben
  for (let i = 0; path !== final; i++) {
    try { renameSync(path, final); break } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code
      if (i < 15 && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) { await new Promise(r => setTimeout(r, 200)); continue }
      throw new UpdateError('disk', `Der geprüfte Installer ist gerade gesperrt (${code ?? 'unbekannt'}, z. B. vom Virenscanner) – bitte gleich erneut versuchen. Geladen werden muss er dafür nicht noch einmal.`)
    }
  }
  return { path: final, github: !!sha256 }
}

/**
 * Unmittelbar vor dem Start: Liegt der Installer noch im Update-Ordner, und ist er noch die geprüfte Datei? Seit der Prüfung
 * können Stunden („Beim Beenden installieren") oder ein Neustart vergangen sein. Rückgabe: Hinderungsgrund, '' = in Ordnung.
 */
export async function installerProblem(file: string, dir: string, version: string, sha512?: string): Promise<string> {
  const want = parseVersion(version) ? resolve(dir, setupName(version)) : ''
  if (!want || resolve(file).toLowerCase() !== want.toLowerCase() || !existsSync(want)) return 'Der Installer liegt nicht mehr vor – bitte erneut nach Updates suchen.'
  if (!sha512 || await sha512File(want).catch(() => '') !== sha512) return 'Der Installer ist nicht mehr die geprüfte Datei und wird nicht gestartet – bitte erneut nach Updates suchen.'
  return ''
}
