// Farbpalette der Platinenansichten (2D-Layout, Schaltplan, Skizze, Bauteilbilder): Hell und Dunkel.
// Dunkel enthält genau die bisherigen festen Farben. Die Zeichencodes lesen `P` erst beim Zeichnen, setPalette() tauscht die Werte;
// theme.ts ruft es beim Umschalten auf und löst ein neues Zeichnen aus (useThemeTick).
// Die Platine selbst (Kupfer, Lötstopplack, 3D-Bauteile) bleibt farbtreu; in Hell werden nur Hintergrund, Silkscreen, Hervorhebungen und Text abgedunkelt,
// damit sie auf hellem Grund denselben Kontrast haben (Richtwert: mindestens 3:1 für Linien, 4,5:1 für Text).

export interface Palette {
  /** Zeichenfläche und Löcher */
  bg: string
  /** Platinenfläche innerhalb des Umrisses */
  board: string
  grid: string
  /** Hervorhebung: Auswahl, Ringe, Vorschau (in Dunkel weiß, in Hell fast schwarz) */
  hi: string; hiSoft: string
  /** Rückseite der Hervorhebung (Kontur von Griffen) */
  ink: string
  silkT: string; silkB: string; silkBLg: string; edge: string
  thru: string; via: string; viaPrev: string
  cu: { F: string; B: string; inner: string[] }
  warn: string; weak: string; air: string; short: string; errv: string; bad: string; danger: string
  box: string; boxFill: string; glow: string; lock: string; fid: string
  refBg: string; refT: string; refB: string
  /** Schaltplan */
  sch: { body: string; pin: string; wire: string; wireOpen: string; label: string; power: string; pinName: string; pinNum: string; ref: string; value: string; dim: string; nc: string; target: string; sel: string; selFill: string; fieldFill: string; issue: string; issueWarn: string; badgeInk: string }
  /** Skizzenmodus (Beschriftungsfelder, Griffe) */
  sk: { tagBg: string; tagBg2: string; symBg: string; symBgOn: string; symInk: string; symInkOn: string; fixed: string; free: string; driven: string; text: string; proj: string; cons: string; pt: string; hole: string; pour: string; keepout: string; piece: string }
  /** Hinweisschilder an Prüfpunkten und Bohrungen */
  tag: string
  /** Bauteilvorschau (Footprint) */
  lib: { silk: string; hole: string; npth: string }
}

export const DARK: Palette = {
  bg: '#0c0f14', board: '#141b24', grid: '#ffffff22', hi: '#ffffff', hiSoft: '#ffffff80', ink: '#000000',
  silkT: '#e8e8e8', silkB: '#b48cff', silkBLg: '#8a6fb0', edge: '#d9c36a', thru: '#c9a227', via: '#b9bec7', viaPrev: '#c9ced8',
  cu: { F: '#e5484d', B: '#3b82f6', inner: ['#46a758', '#f5a524', '#12a594', '#8e4ec6', '#d6409f'] },
  warn: '#ffd24a', weak: '#ff1f1f', air: '#f2f2f2', short: '#ff4d4d', errv: '#ff8a3d', bad: '#ff5d5d', danger: '#ff6b6b',
  box: '#7fb4ff', boxFill: '#7fb4ff22', glow: '#7fd1ff', lock: '#ff9f43', fid: '#c792ea',
  refBg: '#000000a0', refT: '#f4f6f8', refB: '#a9c4ff',
  sch: { body: '#e0a45a', pin: '#7fd08f', wire: '#58c98a', wireOpen: '#c9a15a', label: '#6fd3ff', power: '#c7b0ff', pinName: '#cfd6e4', pinNum: '#8b93a5', ref: '#f4f6f8', value: '#aab2c2', dim: '#aab2c2', nc: '#8fa0b8', target: '#ffffff70', sel: '#6fd3ff', selFill: '#6fd3ff18', fieldFill: '#ffffff1c', issue: '#ff5d5d', issueWarn: '#ffc24a', badgeInk: '#111' },
  sk: { tagBg: '#0c0f14dd', tagBg2: '#0c0f14ee', symBg: '#26303c', symBgOn: '#ffd24a', symInk: '#c9d3de', symInkOn: '#000000', fixed: '#f1f1f1', free: '#5fb2ff', driven: '#9aa3ad', text: '#e8e8e8', proj: '#c084fc', cons: '#f5a524', pt: '#ffd24a', hole: '#2dd4bf', pour: '#4ade80', keepout: '#f87171', piece: '#ff5a5a' },
  tag: '#000000b0',
  lib: { silk: '#f2f2ee', hole: '#0e1014', npth: '#3a4254' }
}

export const LIGHT: Palette = {
  bg: '#e9edf3', board: '#f8faf6', grid: '#0f172a2e', hi: '#0b1220', hiSoft: '#0b122080', ink: '#ffffff',
  silkT: '#4b5160', silkB: '#7a4fd0', silkBLg: '#7a4fd0', edge: '#8a6a00', thru: '#a8820f', via: '#7d8591', viaPrev: '#6b7380',
  cu: { F: '#d93036', B: '#2563eb', inner: ['#2f8f45', '#c27c0a', '#0e8f80', '#7a3bb5', '#c02a8a'] },
  warn: '#b45309', weak: '#d11414', air: '#3b4252', short: '#d11d1d', errv: '#c2410c', bad: '#c42b2b', danger: '#c42b2b',
  box: '#1d5fd1', boxFill: '#1d5fd122', glow: '#1d7fd1', lock: '#c2410c', fid: '#8a3fc0',
  refBg: '#ffffffc8', refT: '#111827', refB: '#1d4ed8',
  sch: { body: '#8f5a0c', pin: '#1f7a35', wire: '#1a7f4b', wireOpen: '#8a6a2a', label: '#0b6e99', power: '#6d4bc4', pinName: '#2a3140', pinNum: '#5b6577', ref: '#111827', value: '#3b4252', dim: '#51596a', nc: '#5b6a80', target: '#0b122080', sel: '#0b6e99', selFill: '#0b6e9922', fieldFill: '#0f172a14', issue: '#c42b2b', issueWarn: '#b45309', badgeInk: '#ffffff' },
  sk: { tagBg: '#ffffffdd', tagBg2: '#ffffffee', symBg: '#dde3ec', symBgOn: '#b45309', symInk: '#2a3140', symInkOn: '#ffffff', fixed: '#2a3140', free: '#1d5fd1', driven: '#6b7380', text: '#171b24', proj: '#7e3fc4', cons: '#b45309', pt: '#b45309', hole: '#0e8f80', pour: '#1f7a35', keepout: '#c42b2b', piece: '#d11d1d' },
  tag: '#ffffffd0',
  lib: { silk: '#3b4252', hole: '#e9edf3', npth: '#9aa5b8' }
}

/** Gerade gültige Palette (wird beim Umschalten ausgetauscht, nie ersetzt: Verweise darauf bleiben gültig) */
export const P: Palette = { ...DARK }
export let lightNow = false
export function setPalette(light: boolean): void { lightNow = light; Object.assign(P, light ? LIGHT : DARK) }

const INNER_KEY = (n: number) => Math.max(0, n)
/** Lagenfarbe einer Kupferlage (innen der Reihe nach) */
export const copperColor = (l: string, all: string[]): string => l === 'F.Cu' ? P.cu.F : l === 'B.Cu' ? P.cu.B : P.cu.inner[INNER_KEY(all.indexOf(l) - 1) % P.cu.inner.length]
