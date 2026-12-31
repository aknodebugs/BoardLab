// Firmware des angeklickten Controllers: Code einfügen, hineinziehen, öffnen (Datei, Ordner, Zip) und wählen, womit er gerechnet wird.
import { useEffect, useRef, type ReactNode } from 'react'
import { AVR_CHIPS } from '@core/firmware/avrChips'
import { FIRMWARE_ENDUNGEN, type Datei } from '@core/firmware/dateien'
import { NumInput } from '../numInput'
import { typing } from '../util'
import { istHexText, type FirmwareBox } from './firmwareBox'
import './firmwareCard.css'

const LEERER_SKETCH = 'void setup() {\n  \n}\n\nvoid loop() {\n  \n}\n'
/** Beim Öffnen eines Ordners gehört nicht alles dazu: Nur lesen, was Firmware sein kann, und nur so viel, wie ein Sketch groß ist */
const LESBAR = new RegExp(`\\.(${FIRMWARE_ENDUNGEN.join('|')})$`, 'i'), GROSS = 64 * 2 ** 20, VIELE = 400
export async function leseDateien(files: File[]): Promise<Datei[]> {
  const l = files.length === 1 ? files : files.filter(f => LESBAR.test(f.name) && !/(^|\/)(node_modules|\.git|\.pio)\//.test(f.webkitRelativePath)).slice(0, VIELE)
  const out: Datei[] = []; let n = 0
  for (const f of l) { if ((n += f.size) > 2 * GROSS) throw new Error('Die Auswahl ist zu groß für eine Firmware.'); out.push({ name: f.webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer()) }) }
  return out.length ? out : files.slice(0, 1).map(f => ({ name: f.name, bytes: new Uint8Array() }))
}
/** Hineingezogenes samt Ordnern; ohne Ordner undefined. Muss vor dem ersten Warten aufgerufen werden, danach sind die Einträge weg */
export function gezogeneOrdner(d: DataTransfer): Promise<Datei[]> | undefined {
  const e = [...d.items].map(i => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x); if (!e.some(x => x.isDirectory)) return undefined
  const out: Datei[] = []; let summe = 0
  const lies = async (x: FileSystemEntry, tief: number): Promise<void> => {
    if (out.length >= VIELE || tief > 6 || /^(node_modules|\.git|\.pio)$/.test(x.name)) return
    if (x.isFile) {
      if (!LESBAR.test(x.name)) return
      const f = await new Promise<File>((ja, nein) => (x as FileSystemFileEntry).file(ja, nein)); if ((summe += f.size) > 2 * GROSS) throw new Error('Der Ordner ist zu groß für eine Firmware.')
      out.push({ name: x.fullPath.replace(/^\//, ''), bytes: new Uint8Array(await f.arrayBuffer()) }); return
    }
    const r = (x as FileSystemDirectoryEntry).createReader()
    for (;;) { const l = await new Promise<FileSystemEntry[]>((ja, nein) => r.readEntries(ja, nein)); if (!l.length) return; for (const y of l) await lies(y, tief + 1) }
  }
  return (async () => { for (const x of e) await lies(x, 0); return out })()
}

export function FirmwareCard({ box, setRef, beispiel, children, rot }: { box: FirmwareBox; /** anderen Controller wählen */ setRef: (ref: string) => void; beispiel: () => string; children?: ReactNode; /** Laufzeitfehler */ rot?: string }) {
  const { ablage: a, setze, teil, ziel, arduino } = box, avr = ziel?.target.chip, rp = ziel?.target.id === 'rp2040', feld = useRef<HTMLTextAreaElement>(null), wurzel = useRef<HTMLElement>(null)
  const nimm = (l: File[]) => { if (l.length) void leseDateien(l).then(box.annehmen).catch((e: Error) => box.melde(e.message)) }
  const text = (t: string) => box.annehmen([{ name: istHexText(t) ? 'eingefügt.hex' : 'sketch.ino', bytes: new TextEncoder().encode(t) }])
  const wahl = useRef(box); wahl.current = box
  // Strg+V gilt im ganzen Bereich, nicht nur im Textfeld
  useEffect(() => {
    const on = (e: ClipboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.dlgback')) return
      const files = [...e.clipboardData?.files ?? []], t = e.clipboardData?.getData('text/plain') ?? '', el = e.target as HTMLElement | null, hier = !!el && !!wurzel.current?.contains(el)
      if (typing(el) && !(hier && (files.length || istHexText(t)))) return
      if (files.length) { e.preventDefault(); nimm(files) } else if (t.trim() && (hier || istHexText(t) || /\bvoid\s+(setup|loop)\s*\(/.test(t))) { e.preventDefault(); text(t) }
    }
    window.addEventListener('paste', on); return () => window.removeEventListener('paste', on)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!teil || !ziel) return null
  const oeffnen = <label className="filebtn">Datei öffnen …<input type="file" multiple accept={FIRMWARE_ENDUNGEN.map(x => '.' + x).join(',')} onChange={e => { nimm([...e.target.files ?? []]); e.target.value = '' }} /></label>
  const ordner = <label className="filebtn" title="Ordner des Sketches mit allen .ino, .h und .cpp">Ordner öffnen …<input type="file" ref={i => { if (i) i.webkitdirectory = true }} onChange={e => { nimm([...e.target.files ?? []]); e.target.value = '' }} /></label>
  const vorlage = <button onClick={() => setze({ src: beispiel(), name: undefined, on: true, nutze: 'quelltext' })}>Beispiel für diese Platine</button>
  const leer = !a.src && !a.datei, datei = a.nutze === 'datei' && !!a.datei, z = a.src.split('\n').length
  const mhz = (hz: number) => +(hz / 1e6).toFixed(4)
  return (
    <section className="fwbox" ref={wurzel} aria-label={`Firmware für ${teil.ref}`}>
      <h2 data-help="firmware">Firmware <small>{box.programm ? rot ? 'angehalten' : 'wird mitgerechnet' : box.fehler.length ? 'Fehler' : leer ? '' : 'aus'}</small></h2>
      <div className="fwchip">
        {box.alle.length > 1 ? <select aria-label="Controller, auf dem die Firmware läuft" value={teil.ref} onChange={e => setRef(e.target.value)}>{box.alle.map(f => <option key={f.ref} value={f.ref}>{f.ref} · {f.value}</option>)}</select> : <b>{teil.ref} · {teil.value}</b>}
        {box.alle.length > 1 && <small>Die Pins der anderen Controller bleiben offen.</small>}
      </div>
      {box.gesagt.text && <div className={`advice${box.gesagt.nein ? ' err' : ''}`} role="alert"><b>{box.gesagt.nein ? 'Nicht übernommen' : 'Hinweis'}</b>{box.gesagt.text}<div><button className="mini" onClick={() => box.melde('')}>Verstanden</button></div></div>}
      {leer ? <div className="fwdrop" tabIndex={0} aria-label="Code hier ablegen oder mit Strg+V einfügen">
        <b>Code hierher ziehen oder mit Strg+V einfügen</b>
        <span>Sketch (.ino, .cpp, .h), ganzer Ordner oder Zip{avr ? '. Auch ein fertiges Programm als .hex oder .elf' : rp ? '. Auch ein fertiges Programm als .uf2 oder .elf' : ''}</span>
        <div className="row">{oeffnen}{ordner}</div>
        <div className="row"><button onClick={() => { setze({ src: LEERER_SKETCH, on: true, nutze: 'quelltext' }); setTimeout(() => feld.current?.focus()) }}>Selbst schreiben</button>{vorlage}</div>
      </div> : <>
        {a.datei && !!a.src && <div className="seg small fwwahl" role="radiogroup" aria-label="Was gerechnet wird">
          <button role="radio" aria-checked={!datei} className={datei ? '' : 'on'} onClick={() => setze({ nutze: 'quelltext' })}>Quelltext</button>
          <button role="radio" aria-checked={datei} className={datei ? 'on' : ''} onClick={() => setze({ nutze: 'datei' })}>Fertiges Programm</button></div>}
        {datei ? <div className="fwdatei"><b title={a.datei!.name}>{a.datei!.name}</b><span>{box.fertig?.art === 'programm' ? box.fertig.text : 'läuft hier nicht'}</span><button className="link" onClick={() => setze({ datei: undefined, nutze: 'quelltext' })}>entfernen</button></div>
          : <><textarea ref={feld} className="code" spellCheck={false} rows={12} aria-label="Quelltext des Sketches" value={a.src} onChange={e => setze({ src: e.target.value, on: a.on || !a.src })} />
            <div className="fwzeile"><span>{a.name ? `${a.name}, ` : ''}{z} Zeilen</span><button className="link" onClick={() => setze({ src: '', name: undefined, bau: undefined })}>leeren</button></div></>}
        <div className="row">{oeffnen}{ordner}{!datei && vorlage}</div>
        {!datei && arduino.da && avr && <div className="wbf"><span>Übersetzen mit</span><div><div className="seg small" role="radiogroup" aria-label="Übersetzer">
          <button role="radio" aria-checked={a.nutze !== 'arduino'} className={a.nutze !== 'arduino' ? 'on' : ''} title="Rechnet den Quelltext direkt, ohne Zusatzprogramm" onClick={() => setze({ nutze: 'quelltext' })}>BoardLab</button>
          <button role="radio" aria-checked={a.nutze === 'arduino'} className={a.nutze === 'arduino' ? 'on' : ''} title="Nutzt arduino-cli, wenn die Arduino IDE installiert ist; danach läuft das echte Programm" onClick={() => setze({ nutze: 'arduino' })}>Arduino-Umgebung</button></div></div></div>}
        {!datei && a.nutze === 'arduino' && (arduino.grund ? <div className="advice"><b>Arduino-Umgebung nicht nutzbar</b>{arduino.grund}<div><button className="mini" onClick={() => setze({ nutze: 'quelltext' })}>Mit BoardLab rechnen</button></div></div>
          : <div className="fwbau">{arduino.laeuft ? <><span role="status">Wird übersetzt …</span><button className="mini" onClick={arduino.abbrechen}>abbrechen</button></> : <><button className={arduino.frisch ? '' : 'primary'} disabled={!a.src.trim() || arduino.frisch} onClick={arduino.bauen}>{arduino.frisch ? 'Übersetzt' : 'Übersetzen'}</button><span>{arduino.frisch ? a.bau?.womit : a.bau ? 'Der Quelltext hat sich geändert.' : arduino.stand ? `arduino-cli ${arduino.stand.version}` : arduino.stand === undefined ? 'arduino-cli wird gesucht …' : ''}</span></>}</div>)}
        {avr && (datei || a.nutze === 'arduino') && <div className="wbf"><span title="Takt, mit dem der Controller läuft">Takt</span><div><div className="num"><NumInput min={0.03} step="any" value={mhz(ziel.takt.hz)} onCommit={v => setze({ takt: v * 1e6 })} /><em>MHz</em></div>{a.takt ? <button className="link" onClick={() => setze({ takt: undefined })}>zurück</button> : <small>{ziel.takt.annahme ? 'Annahme' : ziel.takt.von}</small>}</div></div>}
        {box.fehler.map((x, k) => <div key={k} className="advice err"><b>{datei ? 'Läuft hier nicht' : 'Sketch nicht ausführbar'}</b>{x}</div>)}
        {rot && <div className="advice err"><b>Firmware angehalten</b>{rot}</div>}
        {box.hinweise.map((x, k) => <p key={k} className="hint">{x}</p>)}
        <label className="check line"><input type="checkbox" checked={a.on} onChange={e => setze({ on: e.target.checked })} />Firmware mitrechnen{box.bereit && box.womit ? <em>{box.womit}</em> : null}</label>
        <label className="check line" title="Im Quelltext stehen oft WLAN-Kennwörter. Ohne Haken bleibt die Firmware nur auf diesem Rechner"><input type="checkbox" checked={!!a.mit} onChange={e => setze({ mit: e.target.checked || undefined })} />mit dem Projekt speichern<em>sonst nur auf diesem Rechner</em></label>
      </>}
      {avr && !leer && datei && box.bereit && <p className="hint">Gerechnet wird der {AVR_CHIPS[avr].name} Takt für Takt, mit den Spannungen der Schaltung an seinen Eingängen.</p>}
      {rp && !leer && datei && box.bereit && <p className="hint">Gerechnet wird der RP2040 Befehl für Befehl, mit den Spannungen der Schaltung an seinen Eingängen. Der zweite Prozessorkern und Bausteine an I²C und SPI sind nicht nachgebildet.</p>}
      {children}
    </section>
  )
}
