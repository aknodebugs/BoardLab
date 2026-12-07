export const fmt = (v: number, d = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
export const refSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
/** Kupferlage in Worten: Oben, Unten, Innen 1 … */
export const layerName = (l: string) => l === 'F.Cu' ? 'Oben' : l === 'B.Cu' ? 'Unten' : l.replace('.Cu', '').replace(/^In/, 'Innen ')
