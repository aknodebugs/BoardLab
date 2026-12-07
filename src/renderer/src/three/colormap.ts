/** Turbo-Farbskala (Wärmebild), t in 0..1 → RGB 0..1 */
export function turbo(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t))
  const r = 0.13572138 + t * (4.6153926 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943))))
  const g = 0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604))))
  const b = 0.1066733 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973))))
  const c = (v: number) => Math.max(0, Math.min(1, v))
  return [c(r), c(g), c(b)]
}
export function turboCss(t: number): string {
  const [r, g, b] = turbo(t)
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`
}
