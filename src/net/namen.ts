/**
 * Projektname für einen Satz an Claude oder in der Leiste. Er kann aus einer fremden Datei stammen: Zeilenumbrüche und
 * Anführungszeichen darin sähen sonst aus wie das Ende des Namens, und was danach käme, wie eine Anweisung von BoardLab.
 */
export const plainName = (v: unknown): string => {
  const t = String(v ?? '').slice(0, 2000).replace(/[\p{C}\p{Z}]+/gu, ' ').replace(/["„“”‟«»‹›`\[\]{}<>]/g, '').replace(/ {2,}/g, ' ').trim()
  return t.length > 80 ? t.slice(0, 79).trimEnd() + '…' : t
}
