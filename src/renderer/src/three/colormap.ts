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

/** Plasma-Farbskala (Ströme), t in 0..1 → RGB 0..1 – bewusst anders als Turbo, damit Strom und Wärme übereinander lesbar bleiben */
export function plasma(t: number): [number, number, number] {
  t = Math.max(0, Math.min(1, t))
  const p = (c: number[]) => c[0] + t * (c[1] + t * (c[2] + t * (c[3] + t * (c[4] + t * (c[5] + t * c[6])))))
  const c = (v: number) => Math.max(0, Math.min(1, v))
  return [
    c(p([0.05873234392399702, 2.176514634195958, -2.689460476458034, 6.130348345893603, -11.10743619062271, 10.02306557647065, -3.658713842777788])),
    c(p([0.02333670892565664, 0.2383834171260182, -7.455851135738909, 42.3461881477227, -82.66631109428045, 71.41361770095349, -22.93153465461149])),
    c(p([0.5433401826748754, 0.7539604599784036, 3.110799939717086, -28.51885465332158, 60.13984767418263, -54.07218655560067, 18.19190778539828]))
  ]
}
/** Ströme: Anfang der Skala aufgehellt, damit schwache Bahnen auf der abgedunkelten Platine sichtbar bleiben */
export const flowColor = (t: number) => plasma(0.12 + 0.88 * Math.max(0, Math.min(1, t)))
export function flowCss(t: number): string {
  const [r, g, b] = flowColor(t)
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`
}
