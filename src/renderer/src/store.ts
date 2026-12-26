// Kleine Vorlieben der Oberfläche auf diesem Rechner (localStorage). Ist der Speicher voll oder gesperrt, gilt die Wahl nur bis zum
// Schließen – eine Bedienung darf daran nie scheitern.
export const remember = (key: string, value: string): void => { try { localStorage.setItem(key, value) } catch { /* beim nächsten Start eben die Vorgabe */ } }
export const recall = (key: string): string | null => { try { return localStorage.getItem(key) } catch { return null } }
