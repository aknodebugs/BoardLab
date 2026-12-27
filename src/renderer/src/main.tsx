import './gemerkt'
import './allStyles'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { CrashScreen } from './crashScreen'
import { initKernels } from '@core/native/kernels'

// Rust-Rechenkerne (WebAssembly) im Hauptfenster asynchron laden; bis dahin rechnet BoardLab in TypeScript
void initKernels()

createRoot(document.getElementById('root')!).render(<CrashScreen><App /></CrashScreen>)
