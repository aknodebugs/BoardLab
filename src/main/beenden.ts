// Arbeit, auf die das Beenden wartet (Adresse schließen, Update starten). Ein einziger Aufschub für alle: Hielte jeder für sich das Beenden an
// und stieße es danach wieder an, beendete der erste, der fertig ist, auch die Arbeit der anderen. Ohne Electron, damit es sich testen lässt.
interface QuitApp { on(event: 'will-quit', f: (e: { preventDefault(): void }) => void): unknown; quit(): void }
interface Step { run: () => Promise<unknown> | null; cap: number }
const lists = new WeakMap<QuitApp, Step[]>()

/** run beim Beenden ausführen; null = nichts zu tun, dann gibt es keinen Aufschub. Länger als cap ms wartet niemand. */
export function beforeQuit(app: QuitApp, run: Step['run'], cap = 6000) {
  const had = lists.get(app)
  if (had) { had.push({ run, cap }); return }
  const steps: Step[] = [{ run, cap }]; lists.set(app, steps)
  let state: 'offen' | 'wartet' | 'fertig' = 'offen'
  app.on('will-quit', e => {
    if (state === 'fertig') return
    if (state === 'wartet') { e.preventDefault(); return }
    const jobs = steps.flatMap(s => {
      let job: Promise<unknown> | null = null
      try { job = s.run() } catch (x) { console.error('Beenden:', x) }
      return job ? [Promise.race([job.catch(x => console.error('Beenden:', x)), new Promise(r => setTimeout(r, s.cap))])] : []
    })
    if (!jobs.length) { state = 'fertig'; return }
    state = 'wartet'; e.preventDefault()
    void Promise.all(jobs).then(() => { state = 'fertig'; app.quit() })
  })
}
