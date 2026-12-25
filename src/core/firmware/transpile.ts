// Prüft einen Arduino-Sketch und bereitet ihn für die Simulation vor. Früher entstand hier JavaScript, das mit new Function lief –
// ein fremder Sketch konnte damit beliebigen Code im Programm ausführen. Jetzt liest compile.ts den Sketch selbst und rechnet ihn
// in einer abgeschlossenen Umgebung; weitergereicht wird nur noch der geprüfte Quelltext.
import type { Rt } from './api'
import { compile } from './compile'
import { TARGETS, type Target } from './target'

export interface Transpiled {
  /** Programm für die Laufzeit: der Sketch selbst (der Name stammt aus der Zeit, als hier JavaScript stand). */
  js: string
  errors: string[]; warnings: string[]; functions: string[]; libs: string[]
}

export function transpile(source: string, target: Target = TARGETS.esp32): Transpiled {
  const { errors, warnings, functions, libs } = compile(source, target, { target } as Rt) // nur prüfen, nichts ausführen
  return { js: source, errors, warnings, functions, libs }
}
