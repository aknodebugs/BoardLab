// Fertigungsdateien erkennen: Was steckt in dieser Datei? Zuerst zählt, was sie selbst sagt (Dateifunktion nach X2,
// `TF.FileFunction`), dann der Name nach den Gewohnheiten der Layoutprogramme, zuletzt der Inhalt. Was sich nicht zuordnen
// lässt, ist 'other' – der Aufrufer muss sagen, dass er es nicht geprüft hat.

export type FabKind = 'copper' | 'mask' | 'paste' | 'silk' | 'profile' | 'drill' | 'netlist' | 'job' | 'bom' | 'cpl' | 'other'
export interface FabFileInfo {
  kind: FabKind
  /** Außenseite: F = oben, B = unten */
  side?: 'F' | 'B'
  /** Kupferlage ab 1 (oben). Fehlt sie bei side 'B', ist es die unterste; ohne beides nennt die Datei nur „innen" */
  layer?: number
  /** Bohrdatei: mit Hülse, ohne, oder undefined = gemischt bzw. nicht gesagt */
  plated?: boolean
  /** Bohrdatei: von Lage bis Lage, ab 1 gezählt; fehlt = durchgehend oder nicht gesagt */
  from?: number; to?: number
  by: 'attribut' | 'name' | 'inhalt'
}

export const isGerberText = (t: string) => /%(FS[LTD]?[AI]?|MO(MM|IN)\*)/.test(t.slice(0, 20000)) || (/^\s*(G04|%|D\d+\*|G[0-9]+)/m.test(t.slice(0, 2000)) && /D0?[123]\*/.test(t.slice(0, 20000)))
export const isDrillText = (t: string) => /^\s*M48\b/m.test(t.slice(0, 4000))

/** Dateifunktion nach X2: als Befehl, als Kommentar (G04 #@! …) oder in einer Bohrdatei (; #@! …) */
export const fileFunction = (t: string): string => /TF\.FileFunction,([^*%\r\n]+)/.exec(t.slice(0, 6000))?.[1].trim() ?? ''

function byAttribute(fn: string): Omit<FabFileInfo, 'by'> | null {
  const p = fn.split(',').map(s => s.trim()), side = /^top$/i.test(p[1] ?? '') ? 'F' : /^bot/i.test(p[1] ?? '') ? 'B' : undefined
  if (/^copper$/i.test(p[0])) { const n = /^L(\d+)$/i.exec(p[1] ?? ''); return { kind: 'copper', ...(n ? { layer: +n[1] } : {}), ...(/^top/i.test(p[2] ?? '') ? { side: 'F' } : /^bot/i.test(p[2] ?? '') ? { side: 'B' } : {}) } }
  if (/^soldermask$/i.test(p[0])) return { kind: 'mask', side }
  if (/^paste$/i.test(p[0])) return { kind: 'paste', side }
  if (/^legend$/i.test(p[0])) return { kind: 'silk', side }
  if (/^profile$/i.test(p[0])) return { kind: 'profile' }
  if (/^(non)?plated$|^mixedplating$/i.test(p[0])) return { kind: 'drill', plated: /^mixed/i.test(p[0]) ? undefined : !/^non/i.test(p[0]), ...(+p[1] && +p[2] ? { from: +p[1], to: +p[2] } : {}) }
  return p[0] ? { kind: 'other' } : null
}

/** Seite aus dem Namen: Endung vor Lagenname (F_Cu) vor den Wörtern top/bottom; von mehreren gilt das letzte, denn vorn steht der Platinenname („Desktop-Bottom") */
function sideOfName(n: string, ext: string): 'F' | 'B' | undefined {
  if (/^(gt[lospa]|cmp|stc|plc|crc|top)$/.test(ext)) return 'F'
  if (/^(gb[lospa]|sol|sts|pls|crs|bot)$/.test(ext)) return 'B'
  const k = [...n.matchAll(/(?:^|[-_. ])([FB])[._](?=Cu|Mask|Paste|Silk)/gi)].pop() ?? [...n.matchAll(/(?:^|[-_. ])([FB])[._]/g)].pop()
  if (k) return k[1].toUpperCase() as 'F' | 'B'
  const w = [...n.matchAll(/top|bot(?:tom)?/gi)].pop()
  return w ? /^t/i.test(w[0]) ? 'F' : 'B' : undefined
}

/** Hülse und Lagen aus dem Namen einer Bohrdatei */
function drillByName(n: string): Omit<FabFileInfo, 'by'> {
  const l = /(?:^|[-_.])L(\d+)[-_]L?(\d+)(?=[-_.])/i.exec(n)
  return { kind: 'drill', plated: /NPTH|non[-_ ]?plated/i.test(n) ? false : /PTH|plated/i.test(n) ? true : undefined, ...(l ? { from: +l[1], to: +l[2] } : {}) }
}

/** Was der Dateiname allein sagt (null = nichts Bekanntes) */
export function infoByName(path: string): Omit<FabFileInfo, 'by'> | null {
  const n = path.replace(/^.*[\\/]/, ''), ext = (/\.([^.]+)$/.exec(n)?.[1] ?? '').toLowerCase()
  if (ext === 'gbrjob') return { kind: 'job' }
  if (/^(ipc|d356|356|ipc356)$/.test(ext)) return { kind: 'netlist' }
  if (/^(drl|xln|exc|drd|ncd|tap)$/.test(ext) || (ext === 'txt' && /drill|round|slot/i.test(n))) return drillByName(n)
  const side = sideOfName(n, ext)
  if (/^(gts|gbs|stc|sts)$/.test(ext) || /solder[-_ ]?mask|[FB][._]Mask|(Top|Bottom)Solder(?!Paste)/i.test(n)) return { kind: 'mask', side }
  if (/^(gtp|gbp|crc|crs)$/.test(ext) || /paste/i.test(n)) return { kind: 'paste', side }
  if (/^(gto|gbo|plc|pls)$/.test(ext) || /silk|legend|overlay/i.test(n)) return { kind: 'silk', side }
  if (/^(gko|gm1|gml|oln)$/.test(ext) || /edge[._ ]?cuts|profile|outline/i.test(n)) return { kind: 'profile' }
  if (/^(gtl|cmp|gbl|sol)$/.test(ext)) return { kind: 'copper', side, ...(side === 'F' ? { layer: 1 } : {}) }
  // „In1_Cu" zählt die Innenlagen; die Endung .g2 daneben zählt bei manchen Programmen alle Lagen
  const abs = /inner[-_ ]?L(\d+)/i.exec(n); if (abs) return { kind: 'copper', layer: +abs[1] }
  const inner = /(?:^|[-_. ])In(\d+)[._]Cu/i.exec(n) ?? /^g(\d+)$/.exec(ext) ?? /inner[-_ ]?(?:layer)?[-_ ]?(\d+)/i.exec(n)
  if (inner) return { kind: 'copper', layer: +inner[1] + 1 }
  if (/^gp?\d+$/.test(ext)) return { kind: 'copper' }
  if (side && /[FB][._]Cu|copper|signal|(top|bottom)[-_ ]?layer/i.test(n)) return { kind: 'copper', side, ...(side === 'F' ? { layer: 1 } : {}) }
  return null
}

function byContent(t: string): Omit<FabFileInfo, 'by'> | null {
  if (isDrillText(t)) return { kind: 'drill' }
  if (/^P\s+(JOB|UNITS|VER)\s/m.test(t.slice(0, 4000)) && /^3[0-9]7/m.test(t)) return { kind: 'netlist' }
  if (/^\s*\{/.test(t) && /"FilesAttributes"/.test(t)) return { kind: 'job' }
  const head = t.replace(/^\ufeff/, '').split(/\r?\n/, 1)[0]
  if (/[,;\t]/.test(head) && /designator|reference|\bref/i.test(head)) return /mid ?x|pos ?x|center ?x|\bx\b/i.test(head) ? { kind: 'cpl' } : { kind: 'bom' }
  return null
}

/** Was eine Fertigungsdatei enthält; attrs: schon gelesene Dateiattribute */
export function fabFileInfo(name: string, text: string): FabFileInfo {
  const fn = fileFunction(text), a = fn ? byAttribute(fn) : null
  if (a) return { ...a, by: 'attribut' }
  // Listen und Netzlisten verraten sich sicherer durch den Inhalt als durch den Namen
  const c = byContent(text), n = infoByName(name)
  if (c && c.kind !== 'drill') return { ...c, by: 'inhalt' }
  if (n && (n.kind !== 'drill' || c)) return { ...n, by: 'name' }
  return c ? { ...c, ...(c.kind === 'drill' ? drillByName(name) : {}), by: 'inhalt' } : { kind: 'other', by: 'inhalt' }
}

/** Bezeichnung wie in FabFile.role, sofern es eine gibt; nCu = Zahl der Kupferlagen */
export function roleOfInfo(i: FabFileInfo, nCu: number): string | undefined {
  const s = i.side === 'F' ? 'oben' : i.side === 'B' ? 'unten' : undefined
  if (i.kind === 'copper') { const n = i.layer ?? (i.side === 'F' ? 1 : i.side === 'B' ? nCu : undefined); return n === undefined || n > nCu ? undefined : n === 1 ? 'Kupfer oben' : n === nCu ? 'Kupfer unten' : `Kupfer innen ${n - 1}` }
  if (i.kind === 'profile') return 'Platinenkontur'
  if (i.kind === 'drill') return i.plated === undefined ? undefined : i.from !== undefined && i.to !== undefined && (i.from > 1 || i.to < nCu) ? `Bohrungen Lage ${i.from} bis ${i.to}` : i.plated ? 'Bohrungen durchkontaktiert' : 'Bohrungen nicht durchkontaktiert'
  const what = i.kind === 'mask' ? 'Lötstopp' : i.kind === 'paste' ? 'Lotpaste' : i.kind === 'silk' ? 'Bestückungsdruck' : undefined
  return what && s ? `${what} ${s}` : undefined
}
