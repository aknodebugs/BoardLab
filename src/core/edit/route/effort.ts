// Rechenaufwand als Maß statt Zeit: gleiche Platine, gleiche Schritte, gleiches Ergebnis – auch wenn der Rechner ausgelastet ist.
// Eine Einheit ist ein besuchter Zustand der Wegsuche. Die Uhr ist nur Notbremse (RouteAllOptions.budget, shouldStop).

export class Effort {
  used = 0
  constructor(readonly limit: number) {}
  add(n: number) { this.used += n }
  get rest() { return Math.max(0, this.limit - this.used) }
}
