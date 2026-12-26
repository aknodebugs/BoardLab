// Programmmenü (Alt). Ohne „Neu laden": Danach wäre das offene Projekt weg. Das Standardmenü von Electron hatte dafür Strg+R und
// Strg+Umschalt+R. Bearbeiten, Vergrößern und Vollbild bleiben. „Oberfläche neu starten" nach einem Absturz (crashScreen.tsx) geht ohne Menü.
// Reine Daten, damit es sich testen lässt (tests/gemeinsam.ts).
import type { MenuItemConstructorOptions } from 'electron'

export const appMenu = (dev: boolean): MenuItemConstructorOptions[] => [
  { label: 'Fenster', submenu: [{ role: 'minimize', label: 'Minimieren' }, { role: 'togglefullscreen', label: 'Vollbild' }, { type: 'separator' }, { role: 'close', label: 'Schließen' }, { role: 'quit', label: 'Beenden' }] },
  { label: 'Bearbeiten', submenu: [{ role: 'undo', label: 'Rückgängig' }, { role: 'redo', label: 'Wiederholen' }, { type: 'separator' }, { role: 'cut', label: 'Ausschneiden' }, { role: 'copy', label: 'Kopieren' }, { role: 'paste', label: 'Einfügen' }, { role: 'delete', label: 'Löschen' }, { role: 'selectAll', label: 'Alles auswählen' }] },
  { label: 'Ansicht', submenu: [{ role: 'resetZoom', label: 'Normale Größe' }, { role: 'zoomIn', label: 'Größer' }, { role: 'zoomOut', label: 'Kleiner' }, ...(dev ? [{ type: 'separator' as const }, { role: 'reload' as const }] : []), { type: 'separator' }, { role: 'toggleDevTools', label: 'Entwicklerwerkzeuge' }] }
]
