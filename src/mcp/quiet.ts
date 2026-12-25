// stdout gehört dem Protokoll. Dieses Modul muss der ERSTE Import des Servers sein: Alles, was danach geladen wird und etwas
// ausgibt (auch Bibliotheken beim Laden), landet auf stderr und stört die Verbindung mit Claude nicht.
const real = process.stdout.write.bind(process.stdout)
console.log = console.info = console.debug = console.warn = (...a: unknown[]) => console.error(...a)
process.stdout.write = ((data: string | Uint8Array, ...rest: unknown[]) => (process.stderr.write as (...x: unknown[]) => boolean)(data, ...rest)) as typeof process.stdout.write
/** eine Protokollzeile schreiben */
export const wire = (line: string) => real(line + '\n')
