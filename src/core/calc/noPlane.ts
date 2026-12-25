// Breite einer Bahn auf einer Außenlage, unter der keine Kupferfläche liegt. IPC-2221 unterschätzt dort die Erwärmung breiter
// Bahnen; maßgeblich sind die Messungen der IPC-2152 (Ausgleichsformel und Quelle bei ipc2152Rise in ../checks.ts).
import { ipc2152Rise } from '../checks'
import type { Basis } from './basis'

/** Nötige Breite in mm für den Strom I (A), Kupfer t (mm) und die Erwärmung dT (K). ΔT ~ B^−1,15, also B = B0·(ΔT(B0)/ΔT)^(1/1,15). */
export const widthNoPlane = (I: number, t: number, dT: number): number => I > 0 && t > 0 && dT > 0 ? Math.pow(ipc2152Rise(I, 1, t) / dT, 1 / 1.15) : 0

/** Herkunft dieser Breite; from = Herkunft der Breite nach IPC-2221, deren übrige Angaben und Grenzen weiter gelten */
export const noPlaneBasis = (from: Basis | undefined): Basis => ({
  method: 'Breite nach Messungen an einzelnen Bahnen ohne Kupferfläche (IPC-2152), mindestens die Breite nach IPC-2221',
  inputs: [
    { name: 'Erwärmung ohne Fläche', value: 'ΔT = 215,3·I²·B^−1,15·D^−1 (B, D in mil)', trust: 'norm', source: 'IPC-2152, Ausgleichsformel nach D. Brooks und J. Adam, „Trace Currents and Temperatures Revisited", PCD&F 6/2015, Gl. 5' },
    ...(from?.inputs ?? []).filter(i => i.name !== 'Erwärmung')
  ],
  limits: ['Messplatten aus Polyimid, rund 1,6 mm dick; dünnere Platinen werden wärmer', ...(from?.limits ?? []).filter(l => !/Kupferfläche auf der Gegenseite|IPC-2221/.test(l))]
})
