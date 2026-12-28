// Gemeinsame Typen der Update-Funktion: Hauptprozess (src/main/update.ts) ↔ Oberfläche (updateDialog.tsx).
// Keine Node-Importe hier – die Oberfläche bindet diese Datei ein.

/** Änderungen einer Version, wie sie im Release auf GitHub stehen (Markdown). */
export interface UpdateNote { version: string; date: string; title: string; notes: string }

/** Angebot einer neueren Version. notes: alle Versionen zwischen installierter (ausschließlich) und neuester, neueste zuerst. */
export interface UpdateOffer {
  current: string
  version: string
  date: string
  /** Name und Größe des Installers in Byte */
  file: string
  size: number
  notes: UpdateNote[]
  /** Seite des Releases auf GitHub */
  url: string
}

/** Arbeitsschritte, die die Oberfläche als Liste zeigt */
export type UpdateStepId = 'download' | 'verify' | 'save' | 'install'
export type UpdateStepState = 'wait' | 'run' | 'done' | 'error' | 'skip'
export interface UpdateStep { id: UpdateStepId; state: UpdateStepState; detail?: string }

export interface UpdateProgress { received: number; total: number; /** Byte je Sekunde, geglättet */ speed: number; /** Sekunden bis fertig, -1 = unbekannt */ eta: number }

/** Woher der Zugang zum (privaten) Repository stammt – nie der Schlüssel selbst. */
export type UpdateAuth = 'none' | 'settings' | 'env' | 'gh'

export type UpdatePhase =
  | 'idle'          // noch nicht gesucht
  | 'checking'      // fragt GitHub
  | 'none'          // aktuell
  | 'offline'       // kein Netz oder GitHub nicht erreichbar – beim Start still
  | 'available'     // neue Version gefunden, Nutzer entscheidet
  | 'working'       // Schritte laufen (laden, prüfen, sichern, installieren)
  | 'ready'         // geladen und geprüft, wartet auf Neustart (sofort oder beim Beenden)
  | 'error'

export interface UpdateLogLine { time: number; text: string; level?: 'ok' | 'warn' | 'error' }

export interface UpdateStatus {
  current: string
  phase: UpdatePhase
  offer?: UpdateOffer
  steps?: UpdateStep[]
  progress?: UpdateProgress
  /** Was gerade passiert, neueste Zeile zuletzt (für die Anzeige „aktuell laufende Schritte") */
  log: UpdateLogLine[]
  error?: string
  /** Zeitpunkt der letzten erfolgreichen Prüfung (ms) */
  lastCheck?: number
  /** Installer starten ist möglich (installierte Anwendung, nicht die Entwicklungsfassung) */
  canInstall: boolean
  claude?: UpdateClaude
  /** Die Installation wartet, bis dieser Schritt von Claude fertig ist (Werkzeugname) */
  waitsFor?: string
  /** ready: wann installiert wird */
  installAt?: 'now' | 'quit'
  auth: UpdateAuth
  /** Diese Version hat der Nutzer übersprungen */
  skipped?: string
  /** Nach einem Update einmalig: von welcher auf welche Version, mit Änderungen */
  justUpdated?: { from: string; to: string; notes: UpdateNote[]; /** vor dem Neustart wurde Ungespeichertes gesichert */ saved?: boolean }
  /** Beim letzten Mal sollte installiert werden, die Version ist aber unverändert */
  failed?: { to: string; file?: string; /** warum nicht installiert wurde, falls bekannt (z. B. beim Beenden war noch ein Fenster offen) */ reason?: string; /** neuer Inhalt, aber das Programm selbst ließ sich nicht ersetzen */ partial?: boolean }
}

/** Claude arbeitet über eigene Server mit BoardLab; der Installer beendet sie. held: davon hinter dem Vermittler, der die Verbindung hält */
export interface UpdateClaude { servers: number; held: number }

export interface UpdateSettings {
  /** bei jedem Start nach Updates suchen */
  auto: boolean
  /** auch Vorabversionen anbieten */
  prerelease: boolean
  /** ein eigener GitHub-Zugang ist hinterlegt (der Schlüssel selbst verlässt den Hauptprozess nie) */
  hasToken: boolean
}
