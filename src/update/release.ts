// Angaben und Texte für tools/release.ts – ohne Nebenwirkung, damit sie sich testen lassen (tests/release.ts).
import { candidates, compareVersions, fetchManifest, formatVersion, githubSha256, listReleases, parseVersion, pickUpdate, type Feed } from './core'

/** Ergebnis von „git diff --quiet": 0 = nichts vorgemerkt, 1 = etwas vorgemerkt. Alles andere ist ein Fehler von git und keine Änderung. */
export function diffFound(code: number | null, message = ''): boolean {
  if (code === 0 || code === 1) return code === 1
  throw new Error(`git konnte die vorgemerkten Dateien nicht vergleichen${message.trim() ? ': ' + message.trim().slice(0, 300) : ` (Code ${code ?? 'keiner'})`}`)
}

export interface ReleaseArgs { version: string; pre: boolean; dry: boolean; tests: boolean }

/** Wirft bei allem, was nicht eindeutig ist: Ein verschriebenes „--dry" darf nie eine echte Veröffentlichung starten. */
export function releaseArgs(argv: string[], current: string, env: NodeJS.ProcessEnv = {}): ReleaseArgs {
  const flags = argv.filter(a => a.startsWith('-')), names = argv.filter(a => !a.startsWith('-'))
  const unknown = flags.filter(f => !['--pre', '--dry', '--ohne-tests'].includes(f))
  if (unknown.length) throw new Error(`Unbekannte Angabe ${unknown.join(', ')} – es gibt nur --pre, --dry (Probelauf) und --ohne-tests.`)
  // „npm run release 0.2.0 --dry": Ohne „--" davor behält npm die Angabe für sich, und das Skript sähe nur die Nummer
  if (['dry', 'dry_run', 'dryrun', 'pre', 'ohne_tests'].some(k => env['npm_config_' + k] !== undefined)) throw new Error('npm hat eine Angabe für sich behalten – bitte mit „--" davor: npm run release -- 0.2.0 --dry')
  if (names.length !== 1) throw new Error(names.length ? `Genau eine Versionsnummer angeben, nicht ${names.join(' und ')}.` : 'Versionsnummer fehlt. Beispiel: npm run release -- 0.2.0')
  const raw = names[0].replace(/^v/, ''), v = parseVersion(raw), version = v ? formatVersion(v) : '', pre = flags.includes('--pre')
  // Nur die volle Schreibweise: aus „0.2" würde sonst ein Release, das die Update-Funktion (sucht BoardLab-Setup-0.2.0.exe) nie findet
  if (!v || raw.includes('+') || version !== raw || /(^|[.-])0\d/.test(raw)) throw new Error(`„${names[0]}" ist keine Versionsnummer in voller Form. Beispiel: npm run release -- 0.2.0`)
  if (pre !== v.pre.length > 0) throw new Error(pre ? 'Mit --pre braucht die Nummer einen Zusatz, z. B. 0.3.0-beta.1.' : `${version} hat einen Vorab-Zusatz – dann mit --pre veröffentlichen.`)
  if (compareVersions(version, current) < 0) throw new Error(`${version} ist älter als die aktuelle ${current}.`)
  return { version, pre, dry: flags.includes('--dry'), tests: !flags.includes('--ohne-tests') }
}

/** Claude-Erweiterung zum Doppelklicken, liegt im Release neben dem Installer (tools/mcpb.mjs). Die Update-Funktion beachtet sie nicht. */
export const bundleName = (version: string) => `BoardLab-Claude-${version}.mcpb`

/** Merkzettel zu den gebauten Dateien: aus welchem Commit sie stammen und ihre Prüfsummen */
export interface Built { commit: string; sha512: string; bundle: string }
/** Gehören die Dateien in release/ nachweislich zu diesem Commit? Fehlt eine Angabe oder Datei (null), wird neu gebaut. */
export function sameBuild(stamp: string | null, now: { commit: string; sha512: string | null; bundle: string | null }): boolean {
  try { const s = JSON.parse(stamp ?? '') as Partial<Built>; return s.commit === now.commit && !!now.sha512 && s.sha512 === now.sha512 && !!now.bundle && s.bundle === now.bundle } catch { return false }
}

/** Abschnitt „## <Version>" aus CHANGELOG.md, '' = fehlt. „## 1.0.0" passt nicht auf „## 1.0.0-rc.1". */
export function changesOf(changelog: string, version: string): string {
  return new RegExp(`^## \\[?v?${version.replace(/[.]/g, '\\.')}\\]?(?=[ \\t]|$)[^\\n]*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(changelog.replace(/\r\n?/g, '\n'))?.[1].trim() ?? ''
}

/** Antwort auf „gh release view … -q .isDraft": Gibt es das Release schon ('true' = Entwurf)? null = nein. Netz- oder Zugangsfehler sind kein „nein". */
export function draftState(r: { status: number | null; stdout: string | null; stderr: string | null; error?: Error }): string | null {
  if (r.status === 0) return (r.stdout ?? '').trim()
  const why = (r.stderr || r.error?.message || 'gh antwortet nicht').trim()
  if (/release not found/i.test(why)) return null
  throw new Error(why)
}

/** Commit eines Tags aus „git rev-parse -q --verify refs/tags/…^{commit}": null = es gibt ihn nicht. Jeder andere Fehler (kein Repository,
 *  gesperrt, git fehlt) wird geworfen – „ließ sich nicht prüfen" darf nicht wie „ist noch frei" aussehen. */
export function tagCommit(r: { status: number | null; stdout: string | null; stderr: string | null; error?: Error }): string | null {
  const out = (r.stdout ?? '').trim(), why = (r.stderr || r.error?.message || '').trim()
  if (r.status === 0 && /^[0-9a-f]{40,64}$/.test(out)) return out
  if (r.status === 1 && !out && !why) return null
  throw new Error(why || `git antwortet unerwartet (Code ${r.status ?? 'keiner'})`)
}

/** Das Release so ansehen, wie es die Update-Funktion sieht: gefunden, angeboten, Prüfdatei und GitHubs SHA-256 passen. */
export async function seenByApp(feed: Feed, want: { version: string; current: string; pre: boolean; sha512: string; sha256: string }): Promise<{ ok: boolean; text: string }> {
  const releases = await listReleases(feed), c = candidates(releases, { prerelease: want.pre }).find(x => x.version === want.version)
  if (!c) return { ok: false, text: `${want.version} noch nicht zu sehen` }
  const before = want.pre ? want.version.replace(/-.*/, '-0') : compareVersions(want.current, want.version) < 0 ? want.current : '0.0.1'
  const offered = pickUpdate(releases, before, { prerelease: want.pre })?.latest.version, m = await fetchManifest(feed, c), gh = githubSha256(c.setup)
  return {
    ok: offered === want.version && m.sha512 === want.sha512 && (!gh || gh === want.sha256),
    text: `${c.version} gefunden; angeboten ab ${before}: ${offered ?? '–'}; Prüfdatei ${m.sha512 === want.sha512 ? 'passt' : 'PASST NICHT'}; GitHub SHA-256 ${gh ? (gh === want.sha256 ? 'passt' : 'PASST NICHT') : 'fehlt'}`
  }
}
