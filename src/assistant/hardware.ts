// Rechner prüfen und ein lokales Modell empfehlen, das darauf flüssig läuft.
// Erkennung nur im Hauptprozess (Node); die Empfehlung ist reine Logik und auch im Test nutzbar.
import { execFile } from 'node:child_process'
import { cpus, totalmem, freemem, homedir } from 'node:os'
import { statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { isFile, onPath, systemExe } from '../net/programs'

export interface Gpu { name: string; vramGB: number; vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other'; integrated: boolean }
export interface Hardware {
  os: 'windows' | 'mac' | 'linux'
  cpu: string; cores: number
  ramGB: number; freeRamGB: number
  gpus: Gpu[]
  /** Apple Silicon: Grafik nutzt den Arbeitsspeicher mit */
  unified: boolean
  /** freier Platz dort, wo Ollama Modelle ablegt (GB) */
  diskFreeGB?: number
}

/** Ausgabe eines Programms, '' wenn es fehlt oder scheitert – mit vollem Pfad aufrufen, damit kein fremdes gleichen Namens startet */
const run = (cmd: string, args: string[], ms = 8000) => new Promise<string>(resolve => {
  if (!cmd) { resolve(''); return }
  execFile(cmd, args, { timeout: ms, windowsHide: true, maxBuffer: 4e6 }, (_e, out) => resolve(String(out ?? '')))
})
const round1 = (v: number) => Math.round(v * 10) / 10
/** Dezimalpunkt in Zahlen mit Einheit → Komma (Anzeige) */
const de = (s: string) => s.replace(/(\d)\.(\d)(?= GB)/g, '$1,$2')

export function vendorOf(name: string): Gpu['vendor'] {
  return /nvidia|geforce|rtx|quadro|tesla/i.test(name) ? 'nvidia' : /amd|radeon/i.test(name) ? 'amd' : /intel|iris|uhd|arc/i.test(name) ? 'intel' : /apple/i.test(name) ? 'apple' : 'other'
}
/** Grafik im Prozessor (teilt sich den Arbeitsspeicher) – zählt für Modelle wie „ohne Grafikkarte". */
export function isIntegrated(name: string, vramGB: number): boolean {
  if (/apple/i.test(name)) return false
  if (/radeon\(tm\) (graphics|vega)|radeon graphics|radeon \d{3}m|intel.*(uhd|iris|hd graphics)|intel.*arc\(tm\) graphics|microsoft basic|virtual|parsec|meta virtual/i.test(name)) return true
  return vramGB < 2.5 && !/rtx|gtx|rx \d/i.test(name)
}

/** Grafikkarten aus der Antwort der Registry-Abfrage (JSON): eine, mehrere, `null` oder gar nichts. */
export function gpusFromRegistry(json: string): Gpu[] {
  const out: Gpu[] = []
  let raw: unknown = null
  try { raw = JSON.parse(json.trim() || 'null') } catch { /* Registry nicht lesbar */ }
  // manche Treiber legen die Größe als Bytefolge ab (REG_BINARY, niederwertiges Byte zuerst)
  const bytes = (v: unknown) => (Array.isArray(v) ? v.reduce((s: number, b, i) => s + Number(b) * 256 ** i, 0) : Number(v ?? 0)) || 0
  for (const g of (Array.isArray(raw) ? raw : [raw]) as (Record<string, unknown> | null)[]) {
    const name = String(g?.DriverDesc ?? '').trim()
    if (!g || !name || out.some(x => x.name === name)) continue
    const vramGB = round1((bytes(g['HardwareInformation.qwMemorySize']) || bytes(g['HardwareInformation.MemorySize'])) / 1024 ** 3)
    out.push({ name, vramGB, vendor: vendorOf(name), integrated: isIntegrated(name, vramGB) })
  }
  return out
}
/** Grafikkarten unter Windows aus der Registry (64-Bit-Speichergröße, herstellerunabhängig), nvidia-smi als Gegenprobe. */
async function gpusWindows(): Promise<Gpu[]> {
  const ps = `Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | Select-Object DriverDesc, 'HardwareInformation.qwMemorySize', 'HardwareInformation.MemorySize' | ConvertTo-Json -Compress`
  const out = gpusFromRegistry(await run(systemExe('powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', ps]))
  const smi = await nvidiaSmi()
  for (const s of smi) { const g = out.find(x => x.name === s.name); if (g) g.vramGB = s.vramGB; else out.push(s) }
  return out
}
async function nvidiaSmi(): Promise<Gpu[]> {
  // unter Windows legt der Treiber es nach System32, ältere in den NVIDIA-Ordner
  const exe = process.platform !== 'win32' ? onPath(['nvidia-smi'])
    : [systemExe('nvidia-smi.exe'), join(process.env.ProgramFiles || 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')].find(isFile) ?? ''
  const t = await run(exe, ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], 5000)
  return t.split(/\r?\n/).map(l => l.split(',').map(x => x.trim())).filter(p => p.length === 2 && +p[1] > 0)
    .map(([name, mb]) => ({ name, vramGB: round1(+mb / 1024), vendor: 'nvidia' as const, integrated: false }))
}
async function gpusMac(ramGB: number): Promise<{ gpus: Gpu[]; unified: boolean }> {
  const chip = (await run('/usr/sbin/sysctl', ['-n', 'machdep.cpu.brand_string'])).trim()
  if (/apple/i.test(chip)) return { gpus: [{ name: chip + ' (gemeinsamer Speicher)', vramGB: ramGB, vendor: 'apple', integrated: false }], unified: true }
  return { gpus: [], unified: false }
}
async function gpusLinux(): Promise<Gpu[]> {
  const smi = await nvidiaSmi()
  if (smi.length) return smi
  const l = await run(onPath(['lspci']), [])
  return l.split('\n').filter(x => /VGA|3D controller/i.test(x)).map(x => { const name = x.replace(/^.*?:\s*/, '').replace(/^.*?:\s*/, ''); return { name, vramGB: 0, vendor: vendorOf(name), integrated: isIntegrated(name, 0) } })
}

export async function detectHardware(): Promise<Hardware> {
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux'
  const ramGB = round1(totalmem() / 1024 ** 3), c = cpus()
  let gpus: Gpu[] = [], unified = false
  if (os === 'windows') gpus = await gpusWindows()
  else if (os === 'mac') ({ gpus, unified } = await gpusMac(ramGB))
  else gpus = await gpusLinux()
  let diskFreeGB: number | undefined
  try { const s = await statfs(process.env.OLLAMA_MODELS || homedir()); diskFreeGB = round1(s.bavail * s.bsize / 1024 ** 3) } catch { /* unbekannt */ }
  return { os, cpu: c[0]?.model.trim() ?? '', cores: c.length, ramGB, freeRamGB: round1(freemem() / 1024 ** 3), gpus, unified, ...(diskFreeGB !== undefined ? { diskFreeGB } : {}) }
}
export const ollamaModelDir = () => process.env.OLLAMA_MODELS || join(homedir(), '.ollama', 'models')

// ---------- Empfehlung ----------
export interface ModelSpec {
  model: string; title: string
  /** Größe des Downloads in GB */
  sizeGB: number
  /** Grafikspeicher, damit es ganz auf der Grafikkarte läuft (GB, mit Puffer für den Kontext) */
  needGB: number
  why: string
}
/** Stand Ende 2026: Modelle, die Werkzeuge zuverlässig aufrufen – von groß nach klein. */
export const MODELS: ModelSpec[] = [
  { model: 'gpt-oss:20b', title: 'gpt-oss 20B', sizeGB: 13.8, needGB: 15, why: 'ruft Werkzeuge am zuverlässigsten auf und ist dabei schnell' },
  { model: 'qwen3:14b', title: 'Qwen3 14B', sizeGB: 9.3, needGB: 11, why: 'folgt Anweisungen gut, ordentliches Deutsch' },
  { model: 'qwen3:8b', title: 'Qwen3 8B', sizeGB: 5.2, needGB: 6.5, why: 'gute Wahl für Laptops mit Grafikkarte' },
  { model: 'qwen3:4b', title: 'Qwen3 4B', sizeGB: 2.5, needGB: 3.5, why: 'läuft fast überall, für einfache Aufträge' }
]
export type Fit = 'gpu' | 'mixed' | 'cpu' | 'no'
export interface Recommendation extends ModelSpec { fit: Fit; speed: string; recommended: boolean; note?: string }

/** Speicher, der für ein Modell zur Verfügung steht: beste eigene Grafikkarte, beim Mac ein Teil des gemeinsamen Speichers. */
export function usableVram(hw: Hardware): { gb: number; where: string } {
  // macOS gibt der Grafik bis 36 GB etwa zwei Drittel, darüber drei Viertel – abzüglich dessen, was System und Programme brauchen
  if (hw.unified) return { gb: round1(hw.ramGB * (hw.ramGB <= 36 ? 0.62 : 0.72)), where: 'gemeinsamer Speicher' }
  const best = hw.gpus.filter(g => !g.integrated && (g.vendor === 'nvidia' || g.vendor === 'amd' || g.vendor === 'intel')).sort((a, b) => b.vramGB - a.vramGB)[0]
  return best ? { gb: best.vramGB, where: best.name } : { gb: 0, where: 'ohne Grafikkarte' }
}

/** Je Modell: läuft es ganz auf der Grafikkarte, teils im Arbeitsspeicher, nur auf dem Prozessor oder gar nicht? */
export function recommend(hw: Hardware): Recommendation[] {
  const v = usableVram(hw).gb
  const ram = hw.ramGB
  const list = MODELS.map((m): Recommendation => {
    let fit: Fit, speed: string
    if (v >= m.needGB) { fit = 'gpu'; speed = 'flüssig' }
    else if (v > 0 && v + ram * 0.5 >= m.needGB + 2) { fit = 'mixed'; speed = 'langsam (teils im Arbeitsspeicher)' }
    else if (ram >= m.sizeGB * 1.6 + 4) { fit = 'cpu'; speed = 'sehr langsam (nur Prozessor)' }
    else { fit = 'no'; speed = 'passt nicht' }
    const note = hw.diskFreeGB !== undefined && hw.diskFreeGB < m.sizeGB + 2 ? `Zu wenig freier Platz (${hw.diskFreeGB} GB frei, ${m.sizeGB} GB nötig)` : undefined
    return { ...m, fit, speed, recommended: false, ...(note ? { note } : {}) }
  })
  // Empfehlung: das größte Modell, das ganz auf die Grafikkarte passt; sonst das kleinste, das überhaupt läuft
  const ok = (r: Recommendation) => !r.note && r.fit !== 'no'
  const pick = list.find(r => r.fit === 'gpu' && ok(r)) ?? [...list].reverse().find(r => (r.fit === 'mixed' || r.fit === 'cpu') && ok(r))
  if (pick) pick.recommended = true
  return list
}

/** Ein Satz zum Rechner für den Dialog. */
export function hardwareLine(hw: Hardware): string {
  const v = usableVram(hw)
  const gpu = hw.unified ? `${v.where.replace(/ \(gemeinsamer Speicher\)/, '')}, davon ca. ${v.gb} GB für KI` : v.gb ? `${v.where} mit ${v.gb} GB Grafikspeicher` : 'keine passende Grafikkarte (rechnet auf dem Prozessor)'
  return de(`${gpu} · ${hw.ramGB} GB Arbeitsspeicher${hw.diskFreeGB !== undefined ? ` · ${hw.diskFreeGB} GB frei` : ''}`)
}
