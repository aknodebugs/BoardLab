// Sucht EasyEDA Pro abseits des Fensters: Liegt es an einem ungewöhnlichen Ort, fragt die Suche die Registrierung und alle Laufwerke. Das dauert
// auf manchen Rechnern Sekunden, so lange stünde sonst das Fenster.
import { parentPort } from 'node:worker_threads'
import { findEasy } from '../mcp/easyeda/link'
parentPort?.postMessage(findEasy())
