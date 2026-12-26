// Nachträge zum fertigen Entwurf (revise.ts): Satzteile mit Wirkung (wegnehmen, dazuzählen, abziehen, festsetzen, setzen),
// „statt"/„ersetzen", Versorgung nur mit Stichwort, Fehlendes, Laststrom, Anzeige der Änderungen, Chat-Erkennung,
// Schema und Säubern der Modell-Deutung – dazu die Parser-Regeln, auf denen das aufbaut.
//   npx tsx tests/revise.ts
import { applyAnswer, checkRequirements, coerceRequirements, EXTRAS, parseRequirements, type Requirements } from '../src/core/design/requirements'
import { coerceRevision, diffRequirements, looksLikeChange, REVISE_SCHEMA, revisePrompt, reviseRequirements, supplyText } from '../src/core/design/revise'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const req = (t: string) => parseRequirements(t).req
const B24 = req('ESP32 Steuerung 24 V mit 2 Relais und 2 Status-LEDs')
const B44 = req('ESP32 Steuerung 24 V mit 4 Relais und 4 Status-LEDs')
const USB = req('ESP32 mit USB-C und 2 Status-LEDs')
const AKKU = req('ESP32 mit Akku und 2 Status-LEDs')
const DISP = req('ESP32 mit USB-C, TFT-Display und 2 LEDs')
const RS = req('ESP32 Steuerung 24 V mit RS-485, 2 Relais und 2 Status-LEDs')
const BTN = req('ESP32 mit USB-C, 4 Status-LEDs und 2 Tastern')
const PWR = req('ESP32 mit USB-C, 4 Status-LEDs und Betriebs-LED')
const S2 = req('ESP32 an 2S LiPo mit 2 LEDs')
const VALVE = req('ESP32 Steuerung 24 V mit 2 Magnetventilen je 1 A')
const rev = (b: Requirements, n: string) => reviseRequirements(b, n)
const d = (b: Requirements, n: string) => diffRequirements(b, rev(b, n))
const same = (a: string[], b: string[]) => [...a].sort().join(' | ') === [...b].sort().join(' | ')
const show = (x: string[]) => x.join(' · ') || '(nichts)'
const isPackText = (r: Requirements) => supplyText(r.power).startsWith('Akkupack')

// Grundlage: die Ausgangsentwürfe sind, was die Tests annehmen
ok(B24.power.source === 'dc' && B24.counts.load === 2 && B24.counts.led === 2 && B24.loadCurrent === 0.2, 'Basis 24 V: 2 Relais (0,2 A), 2 LEDs')
ok(AKKU.power.source === 'battery' && AKKU.features.includes('lipo'), 'Basis Akku: Li-Ion-Zelle mit Laden')
ok(!!DISP.missing?.some(m => m.startsWith('Display')), 'Basis Display: „fehlt im Baukasten" gesetzt')

// ---------- revise#0: Spannung oder Maß in einem Bauteil-Wunsch ändert nicht Versorgung oder Platine ----------
{
  const a = d(B24, 'noch ein Relais für 12 V')
  ok(same(a, ['Lastausgänge: 2 → 3']), `„noch ein Relais für 12 V": nur ein Relais mehr (${show(a)})`)
  const f = rev(B24, 'noch ein 12-V-Lüfter')
  ok(f.power.vMax === B24.power.vMax && f.counts.load === 3, `„noch ein 12-V-Lüfter": Versorgung bleibt 24 V, 3 Lasten (${show(d(B24, 'noch ein 12-V-Lüfter'))})`)
  const s = rev(B24, 'LED-Streifen mit 12 V dazu')
  ok(s.power.vMax === B24.power.vMax && s.counts.load === 3, `„LED-Streifen mit 12 V dazu": Versorgung bleibt, 3 Lasten (${show(d(B24, 'LED-Streifen mit 12 V dazu'))})`)
  const i = rev(USB, '4 Eingänge für 24-V-Signale dazu')
  ok(i.power.source === 'usb' && !!i.extras?.includes('inputs') && i.counts.input === 4, `USB: „4 Eingänge für 24-V-Signale dazu" – USB bleibt, 4 Eingänge (${show(d(USB, '4 Eingänge für 24-V-Signale dazu'))})`)
  const r = rev(USB, 'Relais mit 5 V Spule dazu')
  ok(r.power.source === 'usb' && r.counts.load === 1, `USB: „Relais mit 5 V Spule dazu" – USB bleibt, ein Lastausgang (${show(d(USB, 'Relais mit 5 V Spule dazu'))})`)
  const t = rev(USB, 'noch zwei Taster 6x6 mm')
  ok(t.board.w === undefined && t.counts.button === 2 && !checkRequirements(t).some(x => x.blocking), `„noch zwei Taster 6x6 mm": Platinengröße bleibt offen, 2 Taster (${show(d(USB, 'noch zwei Taster 6x6 mm'))})`)
  // ohne Bauteil oder mit Stichwort ändert die Spannung weiter die Versorgung
  ok(same(d(B24, 'doch 12 V'), ['Versorgung: Netzteil 24 V → Netzteil 12 V']), '„doch 12 V" ändert die Versorgung')
  ok(same(d(B24, 'Versorgung auf 12 V'), ['Versorgung: Netzteil 24 V → Netzteil 12 V']), '„Versorgung auf 12 V" ändert die Versorgung')
  ok(same(d(B24, '12 V'), ['Versorgung: Netzteil 24 V → Netzteil 12 V']), '„12 V" allein ändert die Versorgung')
  ok(same(d(B24, 'noch ein Relais, Netzteil 12 V'), ['Lastausgänge: 2 → 3', 'Versorgung: Netzteil 24 V → Netzteil 12 V']), '„noch ein Relais, Netzteil 12 V": beides')
  const pl = rev(B24, 'Platine 50x40 mm')
  ok(pl.board.w === 50 && pl.board.h === 40, '„Platine 50x40 mm" setzt die Platinengröße')
}

// ---------- revise#1: Verneinung gilt für alle mit „und" angehängten Teile ----------
{
  const a = d(B24, 'ohne Relais und Eingangsschutz')
  ok(same(a, ['− Lastausgänge']), `„ohne Relais und Eingangsschutz": kein Eingangsschutz dazu (${show(a)})`)
  const b = d(B24, 'ohne LEDs und Relais')
  ok(same(b, ['− Status-LEDs', '− Lastausgänge']), `„ohne LEDs und Relais": beide weg (${show(b)})`)
  const c = d(B24, 'LEDs und Relais brauch ich nicht')
  ok(same(c, ['− Status-LEDs', '− Lastausgänge']), `„LEDs und Relais brauch ich nicht": beide weg (${show(c)})`)
  const e = d(BTN, 'ohne LEDs und Taster')
  ok(same(e, ['− Status-LEDs', '− Taster']), `„ohne LEDs und Taster": beide weg (${show(e)})`)
  const f = d(B24, 'statt LED und Relais lieber Taster')
  ok(same(f, ['− Status-LEDs', '− Lastausgänge', '+ 1 Taster']), `„statt LED und Relais lieber Taster" (${show(f)})`)
  const g = d(B24, 'ohne LEDs, Relais und Eingangsschutz')
  ok(same(g, ['− Status-LEDs', '− Lastausgänge']), `Aufzählung mit Komma: „ohne LEDs, Relais und Eingangsschutz" (${show(g)})`)
  const h = d(B24, 'ohne LEDs und mit CAN-Bus')
  ok(same(h, ['− Status-LEDs', '+ CAN-Bus']), `„ohne LEDs und mit CAN-Bus": „mit" beendet die Verneinung (${show(h)})`)
}

// ---------- revise#2: Verneinung nur für das, was sie meint ----------
{
  const a = d(B24, 'noch 2 Relais ohne Status-LEDs')
  ok(same(a, ['Lastausgänge: 2 → 4', '− Status-LEDs']), `„noch 2 Relais ohne Status-LEDs" (${show(a)})`)
  const b = d(B24, 'noch zwei Taster ohne Status-LED')
  ok(same(b, ['+ 2 Taster', '− Status-LEDs']), `„noch zwei Taster ohne Status-LED" (${show(b)})`)
  const c = d(RS, 'kein RS-485 sondern CAN')
  ok(same(c, ['− RS-485', '+ CAN-Bus']), `„kein RS-485 sondern CAN" (${show(c)})`)
  const e = rev(AKKU, 'doch 12 V ohne Akku')
  ok(e.power.source === 'dc' && Math.abs(e.power.vMax - 13.2) < 0.05 && !e.features.includes('lipo'), `Akku: „doch 12 V ohne Akku" – Netzteil 12 V, kein Laden (${show(d(AKKU, 'doch 12 V ohne Akku'))})`)
}

// ---------- revise#3: „nur noch" setzt fest, „weniger" zieht ab ----------
{
  ok(same(d(B24, 'nur noch eine LED'), ['Status-LEDs: 2 → 1']), `„nur noch eine LED": 2 → 1 (${show(d(B24, 'nur noch eine LED'))})`)
  ok(same(d(B44, 'nur noch 2 LEDs'), ['Status-LEDs: 4 → 2']), `„nur noch 2 LEDs": 4 → 2 (${show(d(B44, 'nur noch 2 LEDs'))})`)
  ok(same(d(B44, 'nur noch zwei Relais'), ['Lastausgänge: 4 → 2']), `„nur noch zwei Relais": 4 → 2 (${show(d(B44, 'nur noch zwei Relais'))})`)
  ok(same(d(B44, '1 Relais weniger'), ['Lastausgänge: 4 → 3']), `„1 Relais weniger": 4 → 3 (${show(d(B44, '1 Relais weniger'))})`)
  ok(same(d(B44, 'zwei LEDs weniger'), ['Status-LEDs: 4 → 2']), `„zwei LEDs weniger": 4 → 2 (${show(d(B44, 'zwei LEDs weniger'))})`)
  ok(same(d(B44, 'ein Relais weniger'), ['Lastausgänge: 4 → 3']), `„ein Relais weniger": 4 → 3 (${show(d(B44, 'ein Relais weniger'))})`)
  ok(same(d(B24, 'zwei LEDs weniger'), ['− Status-LEDs']), `„zwei LEDs weniger" bei zwei LEDs: keine mehr (${show(d(B24, 'zwei LEDs weniger'))})`)
  ok(d(USB, 'ein Relais weniger').length === 0, '„ein Relais weniger" ohne Relais: nichts')
  ok(same(d(B44, 'eine LED weg'), ['Status-LEDs: 4 → 3']), `„eine LED weg": eine weniger statt alle (${show(d(B44, 'eine LED weg'))})`)
}

// ---------- revise#4: „statt" mit Zahl, ohne „lieber", „anstatt", „ersetzen" ----------
{
  ok(same(d(B24, 'statt 2 Relais lieber 3'), ['Lastausgänge: 2 → 3']), `„statt 2 Relais lieber 3" (${show(d(B24, 'statt 2 Relais lieber 3'))})`)
  const m = rev(B24, 'statt Relais Motoren')
  ok(!m.features.includes('load') && m.features.includes('motor'), `„statt Relais Motoren" (${show(d(B24, 'statt Relais Motoren'))})`)
  const m2 = rev(B24, 'statt der Relais zwei Motoren')
  ok(!m2.features.includes('load') && m2.counts.motor === 2, `„statt der Relais zwei Motoren" (${show(d(B24, 'statt der Relais zwei Motoren'))})`)
  ok(same(d(B24, 'Statt 24 V soll es 12 V sein'), ['Versorgung: Netzteil 24 V → Netzteil 12 V']), `„Statt 24 V soll es 12 V sein" (${show(d(B24, 'Statt 24 V soll es 12 V sein'))})`)
  ok(same(d(B24, 'anstatt 24 V lieber 12 V'), ['Versorgung: Netzteil 24 V → Netzteil 12 V']), `„anstatt 24 V lieber 12 V" (${show(d(B24, 'anstatt 24 V lieber 12 V'))})`)
  ok(same(d(B24, 'statt 24 V lieber 12'), ['Versorgung: Netzteil 24 V → Netzteil 12 V']), `„statt 24 V lieber 12" (${show(d(B24, 'statt 24 V lieber 12'))})`)
  ok(same(d(B24, 'statt 24 V lieber USB-C'), ['Versorgung: Netzteil 24 V → USB-C 5 V']), '„statt 24 V lieber USB-C" (wie bisher)')
  const e = rev(B24, 'Relais durch Magnetventile ersetzen')
  ok(e.counts.load === 2 && e.loadCurrent === undefined, `„Relais durch Magnetventile ersetzen": 2 Ausgänge, kein Relaisstrom (${show(d(B24, 'Relais durch Magnetventile ersetzen'))})`)
  ok(same(d(B24, 'ersetze die LEDs durch Taster'), ['− Status-LEDs', '+ 1 Taster']), `„ersetze die LEDs durch Taster" (${show(d(B24, 'ersetze die LEDs durch Taster'))})`)
  ok(same(d(B44, 'statt 2 Relais nur 1'), ['Lastausgänge: 4 → 1']), `„statt 2 Relais nur 1" (${show(d(B44, 'statt 2 Relais nur 1'))})`)
  ok(d(B24, 'statt Relais').length === 0, '„statt Relais" ohne Neues: nichts raten, nichts wegnehmen')
  ok(same(d(B24, 'nicht 24 V, sondern 12 V'), ['Versorgung: Netzteil 24 V → Netzteil 12 V']), '„nicht 24 V, sondern 12 V": „sondern" erbt die Verneinung nicht')
}

// ---------- revise#5: Fehlendes kommt dazu und fällt weg ----------
{
  const n = rev(B24, 'noch 2 Relais für 230 V')
  ok(n.counts.load === 4 && !!n.missing?.some(m => m.startsWith('Netzspannung')), `„noch 2 Relais für 230 V": 4 Lasten und „Netzspannung fehlt" (${show(d(B24, 'noch 2 Relais für 230 V'))})`)
  ok(checkRequirements(n).some(i => i.blocking && /Netzspannung/.test(i.text)), '230 V im Nachtrag hält den Plan an')
  for (const t of ['ohne Display', 'Display weg', 'Display brauch ich doch nicht']) {
    const r = rev(DISP, t), x = d(DISP, t)
    ok(!r.missing && x.some(l => /^− Display \(war noch nicht baubar/.test(l)), `Display-Entwurf: „${t}" nimmt den Eintrag weg (${show(x)})`)
  }
  const s = rev(DISP, 'statt Display lieber 4 LEDs')
  ok(!s.missing && s.counts.led === 4, `„statt Display lieber 4 LEDs": Eintrag weg, 4 LEDs (${show(d(DISP, 'statt Display lieber 4 LEDs'))})`)
  ok(same(d(USB, 'mit TFT-Display'), ['noch nicht baubar: ' + DISP.missing![0]]), '„mit TFT-Display": noch nicht baubar: Display')
  // freie Antwort im Ablauf (merge): Fehlendes kommt dazu
  ok(!!applyAnswer(USB, 'frei', 'mit Display').missing?.length, 'freie Antwort „mit Display" setzt „fehlt im Baukasten"')
  // Modell-JSON: allgemein nur dazu (Parser-Fund bleibt), bei Nachträgen gilt die Liste des Modells
  const fb = req('ESP32 mit 2 Relais an 230 V'), base = { ...fb, missing: undefined }
  ok(!!coerceRequirements({ missing: [] }, fb).missing?.some(m => m.startsWith('Netzspannung')), 'coerceRequirements: leeres missing des Modells löscht den Parser-Fund nicht')
  ok(coerceRequirements({ missing: ['Kamera: fehlt', 7, ''] }, base as Requirements).missing?.join() === 'Kamera: fehlt', 'coerceRequirements: gültiges missing des Modells kommt dazu')
  ok(!coerceRevision({ ...DISP, missing: [] }, DISP).missing, 'coerceRevision: das Modell darf „Display" wieder entfernen')
}

// ---------- revise#6 / flow#8: Schema und Säubern der Modell-Deutung ----------
{
  const s = JSON.parse(JSON.stringify(REVISE_SCHEMA)) as { properties: Record<string, { items?: { enum?: string[] }; properties?: Record<string, unknown> }>; required: string[] }
  ok(s.properties.extras?.items?.enum?.join() === EXTRAS.join() && !!s.properties.missing && s.required.includes('extras') && s.required.includes('missing'), 'REVISE_SCHEMA: extras (Aufzählung) und missing, beide verlangt')
  ok(!!s.properties.counts?.properties?.input && !!s.properties.counts?.properties?.button && !!s.properties.power, 'REVISE_SCHEMA: Anzahlen für Eingänge und Taster, sonst wie REQUIREMENTS_SCHEMA')
  const p = revisePrompt(B24, 'zwei Tasten dazu')
  ok(/"extras"/.test(p) && /"missing"/.test(p) && /counts\.button/.test(p), 'revisePrompt: zeigt extras/missing und das erweiterte Schema')
  const c = coerceRevision({ ...B24, name: 'Anders', summary: 'x', extras: ['protect', 'button', 'quatsch'], counts: { ...B24.counts, button: 2 }, missing: ['Display: Ein Displayanschluss fehlt.'] }, B24)
  ok(!!c.extras?.includes('protect') && c.counts.button === 2 && c.missing?.length === 1 && c.name === B24.name && c.summary === B24.summary, 'coerceRevision: gültige extras, Taster-Anzahl und missing bleiben; Name und Satz des Entwurfs')
  ok(same(diffRequirements(B24, c), ['+ Eingangsschutz', '+ 2 Taster', 'noch nicht baubar: Display: Ein Displayanschluss fehlt.']), `Deutung des Modells als Änderung (${show(diffRequirements(B24, c))})`)
  ok(diffRequirements(B24, coerceRevision('kein json', B24)).length === 0, 'coerceRevision: Unbrauchbares ändert nichts')
  const np = coerceRequirements({ power: { source: 'dc' } }, B24)
  ok(np.power.vMin === B24.power.vMin && np.power.vMax === B24.power.vMax, 'coerceRequirements: ohne Spannung im JSON bleibt der Bereich (nicht 21,6–21,6 V)')
}

// ---------- revise#7: vom Akku auf Netzteil – Laden fällt weg ----------
{
  const a = rev(AKKU, 'doch 24 V'), x = d(AKKU, 'doch 24 V')
  ok(!a.features.includes('lipo') && x.includes('− Akku-Laden'), `Akku: „doch 24 V" nimmt das Laden weg (${show(x)})`)
  ok(!checkRequirements(a).some(i => i.blocking), 'Akku → 24 V: Plan nicht gesperrt (kein MCP73831 an 26 V)')
  const o = d(AKKU, 'ohne Akku')
  ok(same(o, ['Versorgung: Li-Ion-Zelle → USB-C 5 V', '− Akku-Laden']), `„ohne Akku": USB-C (Vorgabe) statt stiller Nichtänderung (${show(o)})`)
  ok(same(d(AKKU, 'USB-C statt Akku'), ['Versorgung: Li-Ion-Zelle → USB-C 5 V', '− Akku-Laden']), '„USB-C statt Akku"')
  ok(rev(USB, 'doch mit Akku').features.includes('lipo'), 'auf Akku: Laden kommt dazu')
}

// ---------- revise#8: Betriebs-LED ist keine Status-LED ----------
{
  const p = req('ESP32 mit USB-C und Betriebs-LED')
  ok(!p.features.includes('led') && p.counts.led === 0 && !!p.extras?.includes('pwrled'), 'Parser: „Betriebs-LED" nur als Ergänzung, keine Status-LED')
  ok(req('ESP32 mit USB-C, Power LED und 2 Status-LEDs').counts.led === 2, 'Parser: „Power LED" zählt nicht zu den Status-LEDs')
  ok(same(d(B24, 'noch eine Betriebs-LED'), ['+ Betriebs-LED']), `„noch eine Betriebs-LED" (${show(d(B24, 'noch eine Betriebs-LED'))})`)
  for (const t of ['ohne Betriebs-LED', 'Betriebs-LED brauch ich nicht']) ok(same(d(PWR, t), ['− Betriebs-LED']), `„${t}": Status-LEDs bleiben (${show(d(PWR, t))})`)
}

// ---------- revise#9: „noch ein Relais" ----------
{
  ok(same(d(B24, 'noch ein Relais'), ['Lastausgänge: 2 → 3']), `„noch ein Relais" (${show(d(B24, 'noch ein Relais'))})`)
  ok(rev(B24, 'noch eine Pumpe').counts.load === 3, `„noch eine Pumpe": 3 Lasten (${show(d(B24, 'noch eine Pumpe'))})`)
  ok(rev(B24, 'noch eine Pumpe und ein Lüfter').counts.load === 4, '„noch eine Pumpe und ein Lüfter": 4 Lasten')
}

// ---------- revise#10: Relaisstrom nicht für Ventile übernehmen ----------
{
  const v = rev(B24, 'statt Relais lieber Magnetventile'), x = d(B24, 'statt Relais lieber Magnetventile')
  ok(v.counts.load === 2 && v.loadCurrent === undefined && x.some(l => /Strom je Last: 0,2 A → nicht angegeben/.test(l)), `„statt Relais lieber Magnetventile": 2 Ausgänge, Strom offen (${show(x)})`)
  const m = rev(B24, 'noch 2 Magnetventile')
  ok(m.counts.load === 4 && m.loadCurrent === undefined, `„noch 2 Magnetventile": 4 Lasten, kein Relaisstrom (${show(d(B24, 'noch 2 Magnetventile'))})`)
  ok(rev(B24, 'noch 2 Ventile mit 1 A').loadCurrent === 1, '„noch 2 Ventile mit 1 A": 1 A')
  const r = rev(VALVE, 'noch ein Relais')
  ok(r.counts.load === 3 && r.loadCurrent === 1, `Ventile 1 A + „noch ein Relais": 1 A bleibt (${show(d(VALVE, 'noch ein Relais'))})`)
  ok(rev(B24, 'noch 2 Relais').loadCurrent === 0.2, 'Relais zu Relais: 0,2 A bleibt')
  ok(rev(req('ESP32 Steuerung 24 V mit 2 Ventilen'), 'statt Ventile lieber Relais').loadCurrent === 0.2, '„statt Ventile lieber Relais": Spulenstrom 0,2 A')
}

// ---------- revise#11: analoge Eingänge ----------
{
  const p = req('ESP32 an 24 V mit 2 analogen Eingängen')
  ok(!p.extras?.includes('inputs') && p.counts.ana_in === 2 && !p.missing, 'Parser: „2 analogen Eingängen" sind Analogeingänge, keine Optokoppler-Eingänge')
  const a = rev(USB, 'noch zwei analoge Eingänge')
  ok(!a.extras?.includes('inputs') && !!a.extras?.includes('ana_in') && a.counts.ana_in === 2 && a.power.source === 'usb', `USB: „noch zwei analoge Eingänge" (${show(d(USB, 'noch zwei analoge Eingänge'))})`)
  const z = rev(USB, 'noch 2 Eingänge 0-10 V')
  ok(z.power.source === 'usb' && !z.extras?.includes('inputs') && z.counts.ana_in === 2 && z.anaRange === 10, `USB: „noch 2 Eingänge 0-10 V" – kein Netzteil 10 V, keine Optokoppler (${show(d(USB, 'noch 2 Eingänge 0-10 V'))})`)
  const v = rev(rev(USB, 'noch zwei analoge Eingänge'), 'noch ein Analogeingang'), w = rev(v, 'keine Analogeingänge')
  ok(v.counts.ana_in === 3 && !w.extras?.includes('ana_in'), `Nachtrag zählt Analogeingänge: ${v.counts.ana_in}, dann ohne`)
  const e = req('ESP32 an 24 V mit 4 Eingängen für Endschalter')
  ok(!!e.extras?.includes('inputs') && e.counts.input === 4 && !e.missing, 'Parser: digitale Eingänge wie bisher')
  ok(req('ESP32 Sensor 4-20 mA, 2 Relais, 24 V').loadCurrent === 0.2, 'Parser: „4-20 mA" ist kein Laststrom')
  ok(req('ESP32 Netzteil 12-24 V mit 2 Relais').power.vMax > 20, 'Parser: Bereich „12-24 V" bleibt eine Versorgung')
}

// ---------- revise#12: Spannungsschienen sichtbar, „LED für 5 V" ohne 5-V-Schiene ----------
{
  const a = d(B24, 'noch eine LED für 5 V')
  ok(same(a, ['Status-LEDs: 2 → 3']) && rev(B24, 'noch eine LED für 5 V').rails.join() === '3.3', `„noch eine LED für 5 V": keine 5-V-Schiene (${show(a)})`)
  const b = d(B24, 'noch ein 5-V-Ausgang')
  ok(b.includes('Spannungen auf der Platine: 3,3 V → 5 V + 3,3 V'), `„noch ein 5-V-Ausgang": Schiene in der Änderung (${show(b)})`)
  ok(diffRequirements(AKKU, { ...AKKU, rails: [5, 3.3] }).some(l => /^Spannungen auf der Platine/.test(l)), 'jede Schienenänderung erscheint in der Änderung')
}

// ---------- revise#13: Änderung oder Frage im Chat ----------
{
  const yes = ['Ändere die Versorgung auf 12 V', 'Ändern auf 12 V', 'keine Status-LEDs', 'kein CAN-Bus', 'Relais raus', 'LEDs weglassen', 'Relais streichen', 'Relais löschen', 'auf 12 V umstellen',
    'noch eine rote LED', 'zwei Tasten dazu', 'noch eine LED bitte', 'Füge einen Taster hinzu', 'ohne Status-LED', 'mach noch einen Eingangsschutz dazu', 'doch lieber 12 V']
  const no = ['Brauche ich einen Eingangsschutz', 'Soll ich lieber 12 V nehmen', 'Wozu braucht man den Eingangsschutz', 'Wieviel kostet noch ein Relais', 'Mach die Leiterbahnen für die Relais breiter',
    'Die LED soll rot leuchten', 'Der Taster soll nach links', 'Der Taster soll weiter weg vom Rand', 'warum ist die LED rot?', 'wie funktioniert der Verpolschutz', 'mach die Leiterbahnen breiter', 'Was kostet ein Taster?', 'erklär mir den CAN-Bus']
  for (const t of yes) ok(looksLikeChange(t), `Änderung erkannt: „${t}"`)
  for (const t of no) ok(!looksLikeChange(t), `keine Entwurfsänderung: „${t}"`)
  ok(d(BTN, 'Der Taster soll weiter weg vom Rand').length === 0, '„weiter weg vom Rand" ist keine Verneinung')
}

// ---------- revise#14: Verneinungen, die der Parser kennt ----------
{
  for (const t of ['Relais brauchen wir nicht', 'Relais unnötig', 'Relais rausnehmen']) ok(same(d(B24, t), ['− Lastausgänge']), `„${t}" (${show(d(B24, t))})`)
  for (const t of ['no LEDs', 'LEDs wegnehmen', 'keine LEDs mehr']) ok(same(d(B24, t), ['− Status-LEDs']), `„${t}" (${show(d(B24, t))})`)
  ok(same(d(B24, 'weder LED noch Relais'), ['− Status-LEDs', '− Lastausgänge']), `„weder LED noch Relais" (${show(d(B24, 'weder LED noch Relais'))})`)
  ok(same(d(BTN, 'Taster rausnehmen'), ['− Taster']), `„Taster rausnehmen" (${show(d(BTN, 'Taster rausnehmen'))})`)
  ok(same(d(B24, 'LEDs brauch ich keine'), ['− Status-LEDs']), `„LEDs brauch ich keine" (${show(d(B24, 'LEDs brauch ich keine'))})`)
}

// ---------- revise#15: Tasten, Knöpfe, Druckknöpfe ----------
{
  ok(req('Steuerung mit 3 Tasten').counts.button === 3, 'Parser: „3 Tasten"')
  ok(req('Steuerung mit zwei Knöpfen').counts.button === 2, 'Parser: „zwei Knöpfen"')
  ok(req('Steuerung mit 2 Druckknöpfen').counts.button === 2, 'Parser: „2 Druckknöpfen"')
  ok(!req('ESP32 mit Reset-Knopf und Boot-Taste').extras?.includes('button'), 'Parser: Reset-Knopf und Boot-Taste gehören zum Modul')
  ok(same(d(B24, 'zwei Tasten dazu'), ['+ 2 Taster']), `„zwei Tasten dazu" (${show(d(B24, 'zwei Tasten dazu'))})`)
  ok(same(d(B24, 'noch zwei Knöpfe'), ['+ 2 Taster']), `„noch zwei Knöpfe" (${show(d(B24, 'noch zwei Knöpfe'))})`)
  ok(same(d(BTN, 'noch ein Taster'), ['Taster: 2 → 3']), '„noch ein Taster" zählt dazu')
}

// ---------- revise#16: Versorgung in Worten ----------
{
  ok(same(d(S2, 'doch 12 V'), ['Versorgung: Akkupack 7,4 V → Netzteil 12 V']), `2S-Akku: „doch 12 V" (${show(d(S2, 'doch 12 V'))})`)
  ok(supplyText(req('ESP32 mit 9 V Akku').power) === 'Akkupack 9 V', `9-V-Akku: ${supplyText(req('ESP32 mit 9 V Akku').power)}`)
  ok(supplyText({ source: 'dc', vMin: 10, vMax: 14 }) === 'Gleichspannung 10–14 V', 'freier Bereich: Gleichspannung 10–14 V')
  ok(supplyText(B24.power) === 'Netzteil 24 V' && supplyText(USB.power) === 'USB-C 5 V' && supplyText(AKKU.power) === 'Li-Ion-Zelle', 'Netzteil, USB, Zelle wie bisher')
  ok(same(d(S2, 'ohne Akku'), ['Versorgung: Akkupack 7,4 V → USB-C 5 V']), `2S-Akku: „ohne Akku" (${show(d(S2, 'ohne Akku'))})`)
}

// ---------- bisherige Nachträge bleiben ----------
{
  ok(same(d(B24, 'noch zwei Taster'), ['+ 2 Taster']), '„noch zwei Taster"')
  ok(same(d(B24, 'noch eine LED'), ['Status-LEDs: 2 → 3']), '„noch eine LED"')
  ok(same(d(B24, 'ohne Status-LED'), ['− Status-LEDs']), '„ohne Status-LED"')
  ok(same(d(B24, 'mit CAN-Bus bitte, Relais brauch ich doch nicht'), ['+ CAN-Bus', '− Lastausgänge']), '„mit CAN-Bus bitte, Relais brauch ich doch nicht"')
  ok(same(d(B24, 'noch 2 Relais und einen Eingangsschutz'), ['+ Eingangsschutz', 'Lastausgänge: 2 → 4']), '„noch 2 Relais und einen Eingangsschutz"')
  ok(same(d(B24, 'noch zwei Taster und ohne Relais'), ['+ 2 Taster', '− Lastausgänge']), '„noch zwei Taster und ohne Relais"')
  ok(same(d(B24, 'ach so, doch 24 V Netzteil'), []) && same(d(USB, 'ach so, doch 24 V Netzteil'), ['Versorgung: USB-C 5 V → Netzteil 24 V']), '„ach so, doch 24 V Netzteil"')
  ok(d(B24, 'mach das hübscher').length === 0, 'nichts Erkennbares → keine Änderung')
  ok(d(B24, 'ohne Funk').length === 0 && rev(B24, 'ohne Funk').mcu === 'esp32s3', '„ohne Funk" nimmt den Mikrocontroller nicht weg')
  ok(rev(B24, 'ohne Mikrocontroller').mcu === 'none', '„ohne Mikrocontroller" nimmt ihn weg')
  ok(!rev({ ...B24, extras: ['signal', 'preamp', 'sma'] } as Requirements, 'ohne Signaleingang').extras, 'Signaleingang weg: Vorverstärker und SMA gehen mit')
  ok(same(d(B24, '4 Lagen, 50 Stück'), ['Lagen: 2 → 4', 'Stückzahl: 5 → 50']), '„4 Lagen, 50 Stück"')
}

// ---------- Runde 2 (V1): „nicht" verneint nur, was es meint ----------
{
  const cases: [string, string[]][] = [
    ['noch eine LED die nicht blinkt', ['Status-LEDs: 2 → 3']],
    ['noch eine LED, die nicht blinkt', ['Status-LEDs: 2 → 3']],
    ['noch 2 Relais nicht so groß', ['Lastausgänge: 2 → 4']],
    ['doch 12 V wenn das nicht zu aufwendig ist', ['Versorgung: Netzteil 24 V → Netzteil 12 V']],
    ['Netzteil 12 V nicht 24 V', ['Versorgung: Netzteil 24 V → Netzteil 12 V']],
    ['noch ein Eingangsschutz falls nicht schon drin', ['+ Eingangsschutz']],
    ['mit CAN-Bus nicht RS-485', ['+ CAN-Bus']],
    ['noch 2 Relais mit NO Kontakt', ['Lastausgänge: 2 → 4']],
    ['noch ein Relais falls die LEDs nicht reichen', ['Lastausgänge: 2 → 3']],
    ['die LED soll nicht blinken', []],
    // Verneinungen bleiben Verneinungen
    ['die Relais brauche ich nicht', ['− Lastausgänge']], ['Relais werden nicht mehr gebraucht', ['− Lastausgänge']], ['nicht die Relais', ['− Lastausgänge']],
    ['LEDs nicht', ['− Status-LEDs']], ['die Relais brauchen wir nicht wirklich', ['− Lastausgänge']], ['die Relais will ich nicht haben', ['− Lastausgänge']],
    ['die LEDs nicht einbauen', ['− Status-LEDs']], ['Relais nicht mehr nötig', ['− Lastausgänge']], ['bitte nicht die LEDs', ['− Status-LEDs']],
    ['2 more relays and no LEDs', ['Lastausgänge: 2 → 4', '− Status-LEDs']],
    // doppelt verneint: bleibt
    ['die Relais nicht weglassen', []], ['Relais, bitte nicht entfernen', []], ['Relais bitte nicht entfernen, aber LEDs weg', ['− Status-LEDs']],
    // Nebensätze erben nichts
    ['noch 2 Relais und wenn möglich CAN-Bus', ['Lastausgänge: 2 → 4', '+ CAN-Bus']], ['Ich möchte dass die Relais wegfallen', ['− Lastausgänge']]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
  ok(same(d(RS, 'mit CAN-Bus nicht RS-485'), ['+ CAN-Bus', '− RS-485']), `RS-485: „mit CAN-Bus nicht RS-485" (${show(d(RS, 'mit CAN-Bus nicht RS-485'))})`)
  // „kein/nicht X sondern Y" ist eine Ersetzung: die Anzahl geht auf das Neue über
  const ks = rev(B24, 'keine Relais, sondern Ventile')
  ok(ks.counts.load === 2 && ks.loadCurrent === undefined, `„keine Relais, sondern Ventile": 2 Ventile, kein Relaisstrom (${show(d(B24, 'keine Relais, sondern Ventile'))})`)
  ok(same(d(B44, 'nicht 4 Relais sondern 3'), ['Lastausgänge: 4 → 3']), `„nicht 4 Relais sondern 3" (${show(d(B44, 'nicht 4 Relais sondern 3'))})`)
}

// ---------- Runde 2 (V2): Dezimalkomma ist keine Satzgrenze ----------
{
  ok(same(d(B24, 'doch 7,4 V'), ['Versorgung: Netzteil 24 V → Netzteil 7,4 V']), `„doch 7,4 V" (${show(d(B24, 'doch 7,4 V'))})`)
  ok(same(d(B24, 'Versorgung 13,8 V'), ['Versorgung: Netzteil 24 V → Netzteil 13,8 V']), `„Versorgung 13,8 V" (${show(d(B24, 'Versorgung 13,8 V'))})`)
  const pl = rev(B24, 'Platine 50,5x40 mm')
  ok(pl.board.w === 50.5 && pl.board.h === 40 && same(d(B24, 'Platine 50,5x40 mm'), ['Platinengröße: 50,5 × 40 mm']), `„Platine 50,5x40 mm" (${show(d(B24, 'Platine 50,5x40 mm'))})`)
  const v = rev(B24, 'noch 2 Ventile mit 1,5 A')
  ok(v.counts.load === 4 && v.loadCurrent === 1.5 && !d(B24, 'noch 2 Ventile mit 1,5 A').some(l => /nicht angegeben/.test(l)), `„noch 2 Ventile mit 1,5 A": 1,5 A (${show(d(B24, 'noch 2 Ventile mit 1,5 A'))})`)
  ok(rev(B24, 'noch 2 Lüfter mit 0,1 A').loadCurrent === 0.2, '„noch 2 Lüfter mit 0,1 A": der größere Strom (Relais 0,2 A) bleibt')
  ok(rev(USB, 'doch 3,7 V Akku').power.source === 'battery', `USB: „doch 3,7 V Akku" ist eine Li-Ion-Zelle (${show(d(USB, 'doch 3,7 V Akku'))})`)
}

// ---------- Runde 2 (V3): geerbte Wirkung nur, wo sie gemeint sein kann ----------
{
  const cases: [string, string[]][] = [
    ['zwei Taster, die Relais brauch ich nicht', ['+ 2 Taster', '− Lastausgänge']],
    ['Taster bitte, Relais brauch ich nicht', ['+ 1 Taster', '− Lastausgänge']],
    ['CAN-Bus, Relais brauch ich nicht', ['+ CAN-Bus', '− Lastausgänge']],
    ['2 Taster und die LEDs weg', ['+ 2 Taster', '− Status-LEDs']],
    ['ohne Relais, zwei Taster', ['− Lastausgänge', '+ 2 Taster']],
    ['ohne Relais und zwei Taster', ['− Lastausgänge', '+ 2 Taster']],
    ['Eingangsschutz und eine LED weniger', ['+ Eingangsschutz', 'Status-LEDs: 2 → 1']],
    ['Relais raus und CAN-Bus', ['− Lastausgänge', '+ CAN-Bus']],
    // Aufzählungen, Rückbezug und „auch" erben weiter
    ['LEDs, Relais und Taster brauch ich nicht', ['− Status-LEDs', '− Lastausgänge']],
    ['die Relais, brauch ich nicht', ['− Lastausgänge']],
    ['LEDs weg, die Relais auch', ['− Status-LEDs', '− Lastausgänge']],
    ['zwei LEDs dazu und ein Relais', ['Status-LEDs: 2 → 4', 'Lastausgänge: 2 → 3']]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
  ok(same(d(B44, 'eine LED und ein Relais weg'), ['Status-LEDs: 4 → 3', 'Lastausgänge: 4 → 3']), `„eine LED und ein Relais weg": je eins (${show(d(B44, 'eine LED und ein Relais weg'))})`)
  ok(same(d(B44, 'ein Relais weg'), ['Lastausgänge: 4 → 3']), `„ein Relais weg": eins, nicht alle (${show(d(B44, 'ein Relais weg'))})`)
  ok(same(d(B44, 'zwei LEDs und ein Relais weniger'), ['Status-LEDs: 4 → 2', 'Lastausgänge: 4 → 3']), `„zwei LEDs und ein Relais weniger" (${show(d(B44, 'zwei LEDs und ein Relais weniger'))})`)
  ok(same(d(B24, 'ohne ein Relais'), ['− Lastausgänge']), '„ohne ein Relais" meint keins')
}

// ---------- Runde 2 (V4): „nur" legt nur vor einer Zahl fest, „höchstens" begrenzt ----------
{
  ok(same(d(B24, 'noch 2 Relais nur für die Pumpen'), ['Lastausgänge: 2 → 4']), `„noch 2 Relais nur für die Pumpen": dazu, Spulenstrom bleibt (${show(d(B24, 'noch 2 Relais nur für die Pumpen'))})`)
  ok(same(d(B24, 'nur zur Sicherheit noch eine LED'), ['Status-LEDs: 2 → 3']), `„nur zur Sicherheit noch eine LED" (${show(d(B24, 'nur zur Sicherheit noch eine LED'))})`)
  ok(d(B24, 'höchstens 3 Relais').length === 0, `„höchstens 3 Relais" bei 2 Relais: keins dazu (${show(d(B24, 'höchstens 3 Relais'))})`)
  ok(same(d(B44, 'höchstens 3 Relais und 2 LEDs'), ['Lastausgänge: 4 → 3', 'Status-LEDs: 4 → 2']), `„höchstens 3 Relais und 2 LEDs" bei 4/4 (${show(d(B44, 'höchstens 3 Relais und 2 LEDs'))})`)
  ok(same(d(B24, 'maximal 2 Taster'), ['+ 2 Taster']), '„maximal 2 Taster" ohne Taster: zwei')
  ok(same(d(B24, 'nur ein Relais'), ['Lastausgänge: 2 → 1']), '„nur ein Relais" setzt fest')
  ok(same(d(B24, 'nicht so viele LEDs'), ['Status-LEDs: 2 → 1']), `„nicht so viele LEDs" zieht eine ab (${show(d(B24, 'nicht so viele LEDs'))})`)
}

// ---------- Runde 2 (V5): nur die echten Signalbereiche sind keine Versorgung/kein Laststrom ----------
{
  ok(req('ESP32 24 V mit 2 Pumpen je 4-5 A').loadCurrent === 5, 'Parser: „je 4-5 A" → 5 A')
  ok(req('ESP32 24 V mit 2 Pumpen je 0-3 A').loadCurrent === 3, 'Parser: „je 0-3 A" → 3 A')
  const lab = parseRequirements('ESP32 Labornetzteil 0-24 V mit 2 Relais'), n30 = parseRequirements('ESP32 Netzteil 0-30 V')
  ok(lab.known.includes('power') && lab.req.power.vMax > 24, `Parser: „Labornetzteil 0-24 V" ist die Versorgung (${supplyText(lab.req.power)})`)
  ok(n30.known.includes('power') && n30.req.power.vMax > 30, `Parser: „Netzteil 0-30 V" ist die Versorgung (${supplyText(n30.req.power)})`)
  ok(req('ESP32 Sensor 4-20 mA, 2 Relais, 24 V').loadCurrent === 0.2 && req('ESP32 24 V mit Sensor 0-20 mA und 2 Ventilen').loadCurrent === undefined, 'Parser: „4-20 mA"/„0-20 mA" bleiben Signale')
  const s10 = parseRequirements('ESP32 mit Sensor 0-10 V, USB-C')
  ok(s10.req.power.source === 'usb' && s10.req.anaRange === 10 && !!s10.req.extras?.includes('ana_in'), 'Parser: „0-10 V" bleibt ein Signalbereich')
}

// ---------- Runde 2 (V6): Drehzahl und Leuchten sind keine Layoutwünsche ----------
{
  for (const t of ['Ich möchte eine Drehzahlmessung', 'Drehzahl soll gemessen werden', 'Ich hätte gern eine Drehzahlerfassung', 'Ich will zwei Leuchten schalten', 'Relais herausnehmen', 'nimm die Relais heraus'])
    ok(looksLikeChange(t), `Änderung erkannt: „${t}"`)
  for (const t of ['Die LED soll heller leuchten', 'Die LED soll rot leuchten', 'dreh den Taster um 90 Grad']) ok(!looksLikeChange(t), `keine Entwurfsänderung: „${t}"`)
}

// ---------- Runde 2 (V7): Akku-Wörter ersetzen die Versorgung nicht nebenbei ----------
{
  ok(same(d(S2, 'noch Akkustand-Messung'), ['+ Spannungsmessung']), `2S-Akku: „noch Akkustand-Messung" – der Pack bleibt (${show(d(S2, 'noch Akkustand-Messung'))})`)
  ok(same(d(B24, 'Akkustand messen dazu'), ['+ Spannungsmessung']), `24 V: „Akkustand messen dazu" – Netzteil bleibt (${show(d(B24, 'Akkustand messen dazu'))})`)
  for (const t of ['Knopfzelle für die Uhr dazu', 'noch eine RTC mit Knopfzelle']) ok(rev(B24, t).power.vMax === B24.power.vMax && !rev(B24, t).features.includes('lipo'), `24 V: „${t}" – keine Li-Ion-Zelle, kein Laden (${show(d(B24, t))})`)
  ok(isPackText(rev(S2, 'mit Akku-Laden')), `2S-Akku: „mit Akku-Laden" behält den Pack (${show(d(S2, 'mit Akku-Laden'))})`)
  ok(rev(S2, 'doch eine einzelne Li-Ion-Zelle').power.source === 'battery', '2S-Akku: „doch eine einzelne Li-Ion-Zelle" wechselt ausdrücklich')
  ok(same(d(AKKU, 'doch 2S Akku'), ['Versorgung: Li-Ion-Zelle → Akkupack 7,4 V', '− Akku-Laden']), `Akku: „doch 2S Akku" (${show(d(AKKU, 'doch 2S Akku'))})`)
}

// ---------- Runde 2 (V9): heraus, Taste, I²C-Display, Akku-Laden ----------
{
  for (const t of ['Relais herausnehmen', 'nimm die Relais heraus']) ok(same(d(B24, t), ['− Lastausgänge']), `„${t}" (${show(d(B24, t))})`)
  ok(same(d(B24, 'noch eine Taste'), ['+ 1 Taster']), `„noch eine Taste" (${show(d(B24, 'noch eine Taste'))})`)
  ok(req('ESP32 mit einer Taste').counts.button === 1 && req('ESP32 mit 2 Drucktasten').counts.button === 2, 'Parser: „einer Taste", „2 Drucktasten"')
  for (const t of ['OLED über I2C', 'Display über I2C anschließen']) {
    const r = rev(DISP, t)
    ok(r.features.includes('i2c') && !r.missing, `Display-Entwurf: „${t}" – I²C dazu, „Display fehlt" entfällt (${show(d(DISP, t))})`)
  }
  ok(d(AKKU, 'Akku-Laden brauch ich nicht').every(l => !/^Versorgung/.test(l)), `Akku: „Akku-Laden brauch ich nicht" wechselt nicht auf USB-C (${show(d(AKKU, 'Akku-Laden brauch ich nicht'))})`)
  const sv = { ...S2, extras: ['vsense'] } as Requirements
  ok(same(diffRequirements(sv, rev(sv, 'ohne Akkustand-Messung')), ['− Spannungsmessung']), `2S-Akku: „ohne Akkustand-Messung" – der Pack bleibt (${show(diffRequirements(sv, rev(sv, 'ohne Akkustand-Messung')))})`)
}

// ---------- Runde 2: Parser – LNA bei HF, Prozessortakt, Pufferbatterie, Boot-Taster ----------
{
  ok(!req('Frequenzzähler bis 1 GHz mit LNA, ESP32, USB-C').extras?.includes('preamp'), 'Parser: „LNA" bei 1 GHz ist nicht der Vorverstärker (MMBT3904)')
  ok(!req('ESP32 Empfänger 433 MHz mit HF-Verstärker, USB-C').extras?.includes('preamp'), 'Parser: „HF-Verstärker" bei 433 MHz ist nicht der Vorverstärker')
  ok(!!req('ESP32 mit LNA für kleine Signale, USB-C').extras?.includes('preamp'), 'Parser: „LNA" ohne HF bleibt der Vorverstärker')
  ok(!!req('Frequenzzähler mit Vorverstärker bis 100 MHz, ESP32, USB-C').extras?.includes('preamp'), 'Parser: ausdrücklich „Vorverstärker" bleibt auch bei 100 MHz')
  for (const t of ['ESP32, Taktfrequenz 240 MHz, mit Temperatursensor, USB-C', 'ESP32 mit CPU-Takt 240 MHz, USB-C', 'LED-Dimmer mit PWM-Frequenz 1 kHz, ESP32, 12 V', 'ESP32 steuert Frequenzumrichter über RS-485, 24 V'])
    ok(!req(t).extras?.includes('signal'), `Parser: kein Signaleingang bei „${t}"`)
  ok(!!req('ESP32 mit CPU-Takt 240 MHz und Frequenzzähler bis 5 MHz, USB-C').extras?.includes('signal'), 'Parser: Frequenzzähler neben CPU-Takt bleibt Signaleingang')
  for (const t of ['ESP32 mit RTC und Pufferbatterie, Netzteil 12 V', 'ESP32 mit USB-C und Knopfzelle für die Uhr', 'ESP32 mit RTC und CR2032, USB-C', 'ESP32 mit RTC und Pufferbatterie']) {
    const p = parseRequirements(t)
    ok(p.req.power.source !== 'battery' && !p.req.features.includes('lipo'), `Parser: „${t}" – keine Akku-Versorgung (${supplyText(p.req.power)}${p.known.includes('power') ? '' : ', offen'})`)
  }
  ok(req('ESP32 mit Akku und RTC mit Knopfzelle').power.source === 'battery', 'Parser: Akku-Versorgung neben der Knopfzelle bleibt')
  for (const t of ['ESP32 mit Bootloader-Taster, USB-C', 'ESP32 mit Boot-Taster, USB-C', 'ESP32 mit Taster für den Reset, USB-C']) ok(!req(t).extras?.includes('button'), `Parser: „${t}" – kein Bedientaster`)
  ok(req('ESP32 mit Boot-Taster und 2 Tastern, USB-C').counts.button === 2, 'Parser: Boot-Taster und 2 Bedientaster → 2')
  ok(req('Grüezi, ich bräuchte en Taster am ESP32, USB-C').extras?.includes('button') === true, 'Parser: Schweizer „en Taster" ist ein Taster')
}

// ---------- Runde 3 (R2-quantity-mode-words): Zahl mit Einheit, „mehr Strom", „2 A" sind keine Anzahl ----------
{
  const cases: [string, string[]][] = [
    ['noch zwei Relais für maximal 5 A', ['Lastausgänge: 4 → 6', 'Strom je Last: 5 A']],
    ['noch ein Relais mit maximal 2 A', ['Lastausgänge: 4 → 5', 'Strom je Last: 2 A']],
    ['Relais mit maximal 2 A', ['Strom je Last: 2 A']], ['Relais mit höchstens 5 A', ['Strom je Last: 5 A']],
    ['die Relais schalten nur 2 A', ['Strom je Last: 2 A']], ['nur noch 2 Relais mit maximal 3 A', ['Lastausgänge: 4 → 2', 'Strom je Last: 3 A']],
    ['die Ventile brauchen weniger als 1 A', ['Strom je Last: 1 A']], ['Relais mit weniger als 100 mA Spulenstrom', ['Strom je Last: 0,1 A']],
    ['die Relais sollen mehr als 5 A schalten', ['Strom je Last: 5 A']], ['Relais mit mehr als 2 A', ['Strom je Last: 2 A']],
    ['Relais für mehr Strom', []], ['Relais mit 2,5 A, höchstens 2,5 A', ['Strom je Last: 2,5 A']], ['2 A mehr pro Relais', ['Strom je Last: 2 A']],
    ['Relais für 2 A weg', ['− Lastausgänge']],
    // „an" ist eine Präposition, kein englisches „an" = eins
    ['die LEDs an der Seite weg', ['− Status-LEDs']],
    // Vergleiche mit einer Anzahl: „weniger als 3" = höchstens 2, „mehr als 2" = mindestens 3, „mindestens" nimmt nichts weg
    ['weniger als 3 LEDs', ['Status-LEDs: 4 → 2']], ['mindestens 3 Relais', []], ['höchstens 3 Relais', ['Lastausgänge: 4 → 3']]
  ]
  for (const [t, want] of cases) ok(same(d(B44, t), want), `B44: „${t}" (${show(d(B44, t))})`)
  ok(same(d(B24, 'mehr als 2 Relais'), ['Lastausgänge: 2 → 3']), `„mehr als 2 Relais" bei 2 Relais: drei (${show(d(B24, 'mehr als 2 Relais'))})`)
}

// ---------- Runde 3 (R2-double-negation-distance): doppelt verneint, auch mit Abstand ----------
{
  for (const t of ['nicht die Relais weglassen', 'bitte nicht die LEDs entfernen', 'die LEDs bitte nicht komplett weglassen', 'vergiss die LEDs nicht', 'nicht die Relais vergessen',
    'entferne die LEDs nicht', 'die LEDs will ich nicht entfernen', 'nicht die LEDs und Relais entfernen', 'keine LEDs entfernen', 'die LEDs auf keinen Fall entfernen'])
    ok(d(B24, t).length === 0, `doppelt verneint, bleibt: „${t}" (${show(d(B24, t))})`)
  ok(same(d(B24, 'vergiss die Taster nicht'), ['+ 1 Taster']), `„vergiss die Taster nicht": Taster gewünscht (${show(d(B24, 'vergiss die Taster nicht'))})`)
  const still: [string, string[]][] = [
    ['Relais nicht nötig, bitte entfernen', ['− Lastausgänge']], ['keine LEDs mehr, bitte entfernen', ['− Status-LEDs']],
    ['die LEDs brauch ich nicht weg damit', ['− Status-LEDs']], ['Relais nicht entfernen aber LEDs weg', ['− Status-LEDs']],
    ['die LEDs nicht entfernen, aber ein Relais weniger', ['Lastausgänge: 2 → 1']], ['die Relais nicht weglassen, noch eine LED', ['Status-LEDs: 2 → 3']]
  ]
  for (const [t, want] of still) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
}

// ---------- Runde 3 (R2-subclause-after-comma): Nebensätze nach dem Komma erben nichts, Begründungen verlangen nichts ----------
{
  const cases: [string, string[]][] = [
    ['noch ein Relais, obwohl die LEDs schon reichen', ['Lastausgänge: 2 → 3']], ['noch 2 Relais, falls die LEDs reichen', ['Lastausgänge: 2 → 4']],
    ['ohne LEDs, weil die Relais schon eine Anzeige haben', ['− Status-LEDs']], ['ohne LEDs, falls ein Relais eine Anzeige hat', ['− Status-LEDs']],
    ['noch 2 Relais, damit ich 4 Pumpen schalten kann', ['Lastausgänge: 2 → 4']], ['noch 2 Relais, da ich 4 Pumpen habe', ['Lastausgänge: 2 → 4']],
    ['noch 2 Relais, weil ich mehr Pumpen habe', ['Lastausgänge: 2 → 4']], ['noch 2 Relais, um 4 Pumpen zu schalten', ['Lastausgänge: 2 → 4']],
    ['noch 2 Relais um die Pumpen anzusteuern', ['Lastausgänge: 2 → 4']], ['Weil ich mehr Pumpen habe, noch 2 Relais', ['Lastausgänge: 2 → 4']],
    ['noch 2 LEDs, auch wenn es teurer wird', ['Status-LEDs: 2 → 4']],
    // „da" als Ortsangabe und „weg damit" bleiben, Bedingungen bleiben Wünsche
    ['die LEDs da weg', ['− Status-LEDs']], ['Relais weg damit ich Platz habe', ['− Lastausgänge']], ['ohne LEDs, wenn möglich mit CAN-Bus', ['− Status-LEDs', '+ CAN-Bus']],
    ['noch 2 LEDs, wenn Platz ist, und ein Taster', ['Status-LEDs: 2 → 4', '+ 1 Taster']]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
}

// ---------- Runde 3 (R2-aber-particle): „aber" als Partikel, „X aber nicht" nimmt X aus ----------
{
  const cases: [string, string[]][] = [
    ['noch eine LED, die Relais aber nicht', ['Status-LEDs: 2 → 3']], ['noch 2 Relais, die LEDs aber weg', ['Lastausgänge: 2 → 4', '− Status-LEDs']],
    ['noch ein Relais, LEDs aber bitte nicht', ['Lastausgänge: 2 → 3']], ['die LEDs aber weg', ['− Status-LEDs']], ['LEDs aber raus', ['− Status-LEDs']],
    ['noch 2 Relais, LEDs aber weniger', ['Lastausgänge: 2 → 4', 'Status-LEDs: 2 → 1']], ['noch eine LED, aber nicht die Relais', ['Status-LEDs: 2 → 3']],
    ['noch eine LED aber die Relais nicht', ['Status-LEDs: 2 → 3']], ['ohne LEDs, die Relais aber nicht', ['− Status-LEDs']],
    ['LEDs weg, die Relais nicht', ['− Status-LEDs']], ['ohne LEDs, aber nicht ohne Relais', ['− Status-LEDs']],
    // „auch nicht" und „keine" bleiben Verneinungen
    ['keine LEDs, die Relais auch nicht', ['− Status-LEDs', '− Lastausgänge']], ['noch 2 Relais aber keine LEDs', ['Lastausgänge: 2 → 4', '− Status-LEDs']]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
  ok(same(d(RS, 'mit CAN-Bus, RS-485 aber nicht'), ['+ CAN-Bus', '− RS-485']), `RS-485: „mit CAN-Bus, RS-485 aber nicht" (${show(d(RS, 'mit CAN-Bus, RS-485 aber nicht'))})`)
}

// ---------- Runde 3 (R2-nur-noch-plus-additive, R2-weiter-adverb) ----------
{
  const cases: [string, string[]][] = [
    ['nur noch eine LED mehr', ['Status-LEDs: 4 → 5']], ['jetzt nur noch einen Taster zusätzlich', ['Taster: 2 → 3']], ['nur noch ein weiterer Taster', ['Taster: 2 → 3']],
    ['dann fehlt nur noch ein Taster', ['Taster: 2 → 3']], ['nur noch 2 Taster dazu', ['Taster: 2 → 4']], ['nur noch ein Taster', ['Taster: 2 → 1']],
    ['noch zwei weitere Taster', ['Taster: 2 → 4']], ['ein weiterer Taster', ['Taster: 2 → 3']],
    ['Der Taster soll weiter nach rechts', []], ['Taster weiter nach links', []], ['die LEDs weiter auseinander', []],
    // „\w*" zählt Umlaute mit: „hinzufügen" ist ein Dazu-Wort
    ['einen Taster hinzufügen', ['Taster: 2 → 3']], ['zwei Taster hinzufügen', ['Taster: 2 → 4']]
  ]
  for (const [t, want] of cases) ok(same(d(BTN, t), want), `Taster-Entwurf: „${t}" (${show(d(BTN, t))})`)
  // „plus" leitet etwas Neues ein – „nur noch zwei" setzt weiter fest
  ok(same(d(B44, 'nur noch zwei LEDs plus Betriebs-LED'), ['Status-LEDs: 4 → 2', '+ Betriebs-LED']), `„nur noch zwei LEDs plus Betriebs-LED" (${show(d(B44, 'nur noch zwei LEDs plus Betriebs-LED'))})`)
  ok(same(d(B24, 'add a relay'), ['Lastausgänge: 2 → 3']), `„add a relay" (${show(d(B24, 'add a relay'))})`)
  for (const t of ['Der Taster soll weiter nach rechts', 'die LEDs weiter auseinander', 'die Relais rausführen']) ok(!looksLikeChange(t), `keine Entwurfsänderung: „${t}"`)
  ok(looksLikeChange('einen Taster hinzufügen'), 'Änderung erkannt: „einen Taster hinzufügen"')
}

// ---------- Runde 3 (R2-small-trivial, Rückbezug, Parser) ----------
{
  const cases: [string, string[]][] = [
    ['noch 2 Relais für 2 Pumpen', ['Lastausgänge: 2 → 4']], ['noch 2 Relais für die 2 neuen Pumpen', ['Lastausgänge: 2 → 4']],
    ['die Relais müssen nicht sein', ['− Lastausgänge']], ['LEDs müssen nicht sein', ['− Status-LEDs']], ['die Relais müssen nicht unbedingt sein', ['− Lastausgänge']],
    // vorwärts geerbtes „dazu" bei „je Pumpe"/„die Pumpen" ist ein Rückbezug, kein weiteres Stück
    ['2 Pumpen dazu, 1 A je Pumpe', ['Lastausgänge: 2 → 4', 'Strom je Last: 1 A']], ['2 Pumpen dazu, die Pumpen brauchen 1 A', ['Lastausgänge: 2 → 4', 'Strom je Last: 1 A']],
    // neu ohne Zahl: die Lesart des Parsers („Motoren" = 2)
    ['Motoren mit 12 V dazu', ['+ 2 Motortreiber', 'Motorspannung: 12 V']]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
  ok(same(d(USB, 'Relais mit 5 V Spule dazu'), ['+ 1 Lastausgänge', 'Strom je Last: 0,2 A']), `USB: „Relais mit 5 V Spule dazu" – ein Lastausgang (${show(d(USB, 'Relais mit 5 V Spule dazu'))})`)
  for (const t of ['Ich möchte Drehstrom schalten', 'Ich will einen Drehstrommotor ansteuern', 'Ich möchte zwei Leuchten']) ok(looksLikeChange(t), `Änderung erkannt: „${t}"`)
  ok(req('ESP32 Steuerung 24 V mit Relais mit 5 V Spule').counts.load === 1 && req('ESP32 mit Relaisspule, 24 V').counts.load === 1, 'Parser: die Spule eines Relais ist keine eigene Last')
  ok(!!req('ESP32 Ultraschall-Empfänger 40 kHz mit rauscharmem Verstärker').extras?.includes('preamp'), 'Parser: Empfänger bei 40 kHz – der Vorverstärker passt')
  ok(!req('ESP32 Empfänger 433 MHz mit rauscharmem Verstärker, USB-C').extras?.includes('preamp') && !req('ESP32 Empfänger mit LNA, USB-C').extras?.includes('preamp'), 'Parser: Empfänger bei 433 MHz oder ohne Frequenz bleibt HF')
}

// ---------- Runde 4 (R3-whole-clause-double-neg-kein): ein „kein" hebt kein Wegnehmen über ein Bindewort hinweg auf ----------
{
  const both = ['− Status-LEDs', '− Lastausgänge']
  const cases: [string, string[]][] = [
    ['keine LEDs und die Relais entfernen', both], ['keine LEDs und Relais weg', both], ['keine LEDs und Relais streichen', both],
    ['keine LEDs aber die Relais weg', both], ['ich will keine LEDs und die Relais können weg', both], ['keine LEDs, die Relais entfernen', both],
    ['keine Taster und die Relais bitte raus', ['− Lastausgänge']], ['keine LEDs und Taster weg', ['− Status-LEDs']],
    ['bitte keine Status-LEDs und den Eingangsschutz weglassen', ['− Status-LEDs']], ['kein Eingangsschutz und die LEDs weg', ['− Status-LEDs']],
    ['kein WLAN und die LEDs weglassen', ['− Status-LEDs']], ['kein Display und LEDs weg', ['− Status-LEDs']],
    // Verb und „kein" ohne zweiten Teil dazwischen: doppelt verneint, bleibt
    ['entferne keine LEDs', []], ['bitte entferne keine LEDs', []], ['streich keine LEDs', []], ['keine LEDs entfernen', []], ['nicht die LEDs und Relais entfernen', []]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
  for (const t of ['keine Taster und die LEDs weg', 'Taster brauch ich keine und die LEDs weg']) ok(same(d(BTN, t), ['− Status-LEDs', '− Taster']), `Taster-Entwurf: „${t}" (${show(d(BTN, t))})`)
}

// ---------- Runde 4 (R3-whole-clause-double-neg-trailing-nicht, R3-und-nicht-die-X-after-removal): „X weg und Y nicht" ----------
{
  const cases: [string, string[]][] = [
    ['LEDs weg und Relais nicht', ['− Status-LEDs']], ['LEDs weg aber Relais nicht', ['− Status-LEDs']], ['Relais raus aber LEDs nicht', ['− Lastausgänge']],
    ['entferne die LEDs und die Relais nicht', ['− Status-LEDs']], ['entferne die LEDs aber die Relais nicht', ['− Status-LEDs']],
    ['die LEDs entfernen und die Relais nicht', ['− Status-LEDs']], ['Ich möchte nicht auf die LEDs verzichten', []],
    // „und nicht die X" nach einem Wegnehmen-Verb, gespiegelt „X nicht und Y weg"
    ['Relais raus und nicht die LEDs', ['− Lastausgänge']], ['die Relais weg und nicht die LEDs', ['− Lastausgänge']],
    ['entferne die Relais und nicht die LEDs', ['− Lastausgänge']], ['weg mit den Relais und nicht mit den LEDs', ['− Lastausgänge']],
    ['die LEDs nicht und die Relais weg', ['− Lastausgänge']], ['nicht die LEDs, aber die Relais entfernen', ['− Lastausgänge']],
    // bleibt: doppelt verneint für alle, Aufzählungen von Verneinungen, „nicht mehr"
    ['entferne die LEDs nicht', []], ['die LEDs und Relais nicht entfernen', []], ['die Relais nicht und die LEDs nicht', ['− Status-LEDs', '− Lastausgänge']],
    ['nicht die Relais und nicht die LEDs', ['− Status-LEDs', '− Lastausgänge']], ['keine LEDs und die Relais nicht', ['− Status-LEDs', '− Lastausgänge']],
    ['LEDs weg und Relais nicht mehr', ['− Status-LEDs', '− Lastausgänge']]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
}

// ---------- Runde 4 (R3-nicht-entfernen-sondern): „nicht X entfernen sondern Y" nimmt Y weg, nicht X ----------
{
  for (const t of ['nicht die LEDs entfernen sondern die Relais', 'lösche nicht die LEDs sondern die Relais', 'nicht die LEDs sondern die Relais entfernen', 'die LEDs nicht entfernen, sondern die Relais'])
    ok(same(d(B24, t), ['− Lastausgänge']), `„${t}" (${show(d(B24, t))})`)
  ok(same(d(B44, 'nicht die LEDs sondern ein Relais weniger'), ['Lastausgänge: 4 → 3']), `„nicht die LEDs sondern ein Relais weniger" (${show(d(B44, 'nicht die LEDs sondern ein Relais weniger'))})`)
  // Ersetzungen bleiben Ersetzungen
  ok(same(d(RS, 'kein RS-485 sondern CAN'), ['− RS-485', '+ CAN-Bus']), '„kein RS-485 sondern CAN" ersetzt weiter')
  ok(same(d(B44, 'nicht 4 Relais sondern 3'), ['Lastausgänge: 4 → 3']), '„nicht 4 Relais sondern 3" setzt weiter fest')
}

// ---------- Runde 4 (R3-reason-da-article): „da" mit Artikel ist nur mit Verb am Ende eine Begründung ----------
{
  const cases: [string, string[]][] = [
    ['da die LEDs weg', ['− Status-LEDs']], ['da die Relais raus bitte', ['− Lastausgänge']], ['da eine LED mehr', ['Status-LEDs: 2 → 3']],
    ['mach da eine LED dazu', ['Status-LEDs: 2 → 3']], ['da ein Relais weniger', ['Lastausgänge: 2 → 1']],
    // Begründungen und Zwecke verlangen weiter nichts
    ['ohne LEDs, da die Relais eine Anzeige haben', ['− Status-LEDs']], ['noch ein Relais, damit die Pumpen laufen', ['Lastausgänge: 2 → 3']],
    ['ohne Relais, damit die LEDs heller leuchten', ['− Lastausgänge']], ['noch 2 Relais, da die Pumpen mehr Strom ziehen', ['Lastausgänge: 2 → 4']]
  ]
  for (const [t, want] of cases) ok(same(d(B24, t), want), `„${t}" (${show(d(B24, t))})`)
  for (const t of ['Weil die Relais zu groß sind, lieber Ventile', 'Da die Relais zu groß sind, lieber Ventile'])
    ok(same(d(B24, t), d(B24, 'lieber Ventile')), `„${t}": die Begründung verlangt nichts (${show(d(B24, t))})`)
}

// ---------- Runde 4 (R3-also-ref-blocks-inherited-more): „die LEDs auch" ändert sich wie der Vorgänger ----------
{
  ok(same(d(B24, 'noch ein Relais, die LEDs auch'), ['Status-LEDs: 2 → 3', 'Lastausgänge: 2 → 3']), `„noch ein Relais, die LEDs auch" (${show(d(B24, 'noch ein Relais, die LEDs auch'))})`)
  ok(same(d(B24, 'ein Relais weniger, die LEDs auch'), ['Status-LEDs: 2 → 1', 'Lastausgänge: 2 → 1']), `„ein Relais weniger, die LEDs auch" (${show(d(B24, 'ein Relais weniger, die LEDs auch'))})`)
  ok(same(d(B24, '2 Pumpen dazu, die Pumpen brauchen 1 A'), ['Lastausgänge: 2 → 4', 'Strom je Last: 1 A']), 'Rückbezug ohne „auch" bleibt ein Rückbezug')
}

// ---------- Runde 4 (R3-coil-filter-magnetspule): eine Magnetspule neben dem Relais ist eine eigene Last ----------
{
  ok(req('ESP32 mit Relais und Magnetspule').counts.load === 2, `Parser: „Relais und Magnetspule" – zwei Lasten (${req('ESP32 mit Relais und Magnetspule').counts.load})`)
  ok(req('ESP32 mit Relais und Hubmagnetspule, 24 V').counts.load === 2, 'Parser: „Relais und Hubmagnetspule" – zwei Lasten')
  for (const t of ['ESP32 mit Schützspule, 24 V', 'ESP32 mit Relais mit Magnetspule, 24 V', 'ESP32 mit Relais mit 24-V-Magnetspule', 'ESP32 mit Relais, Spulen 24 V'])
    ok(req(t).counts.load === 1, `Parser: „${t}" – die Spule gehört zum Relais (${req(t).counts.load})`)
}

// ---------- Runde 5: Prüffälle (b = Basis, t = Nachtrag, want = erwartete Änderungen) ----------
const check = (b: Requirements, cases: [string, string[]][], note = '') => {
  for (const [t, want] of cases) { const got = d(b, t); ok(same(got, want), `${note}„${t}" (${show(got)})`) }
}

// ---------- Runde 5 (REG-kein-adverbial-oder-list): „auf keinen Fall" / „keine X oder Y" verneint das Verb für die ganze Liste ----------
check(B24, [
  ['auf keinen Fall die LEDs und die Relais entfernen', []], ['unter keinen Umständen die LEDs und Relais entfernen', []],
  ['noch ein Taster, aber auf keinen Fall die LEDs und Relais entfernen', ['+ 1 Taster']],
  ['bitte keine LEDs oder Relais entfernen', []], ['noch ein Taster, aber keine LEDs oder Relais entfernen', ['+ 1 Taster']],
  ['auf keinen Fall die LEDs entfernen', []], ['keinesfalls die LEDs und die Relais entfernen', []], ['keine der LEDs entfernen', []],
  // Wächter: „kein" vor dem ersten Teil mit eigener Nominalgruppe danach bleibt Wegnahme
  ['keine LEDs und die Relais entfernen', ['− Status-LEDs', '− Lastausgänge']], ['keine LEDs und Relais weg', ['− Status-LEDs', '− Lastausgänge']],
  ['keine LEDs entfernen oder die Relais weniger', ['Lastausgänge: 2 → 1']]
])

// ---------- Runde 5 (REG-verb-first-list-nicht): „vergiss X und Y nicht" behält die ganze Liste ----------
check(B24, [
  ['vergiss die LEDs und die Relais nicht', []], ['vergiss den Eingangsschutz und die LEDs nicht', ['+ Eingangsschutz']],
  ['vergiss bitte den Eingangsschutz und CAN-Bus nicht', ['+ CAN-Bus', '+ Eingangsschutz']], ['verzichte auf die LEDs und Relais nicht', []],
  // Wächter: bei „entfernen" bleibt die Lesart der ersten Runde
  ['entferne die LEDs und die Relais nicht', ['− Status-LEDs']]
])
check(BTN, [['vergiss die Taster und die LEDs nicht', []]], 'BTN: ')

// ---------- Runde 5 (REG-notButRemove-overtrigger): „sondern" mit Zahl, mit „auch" und mit eigener Wegnahme dahinter ----------
check(B44, [['nicht alle LEDs weg sondern nur 2', ['Status-LEDs: 4 → 2']], ['nicht alle LEDs weg, sondern nur zwei', ['Status-LEDs: 4 → 2']],
  ['nicht die LEDs sondern ein Relais weniger', ['Lastausgänge: 4 → 3']]], 'B44: ')
check(B24, [
  ['nicht beide LEDs entfernen sondern nur eine', ['Status-LEDs: 2 → 1']], ['nicht beide Relais rausnehmen sondern nur eins', ['Lastausgänge: 2 → 1']],
  ['keine Status-LEDs sondern eine Betriebs-LED und den Eingangsschutz weg', ['− Status-LEDs', '+ Betriebs-LED']],
  ['nicht bloß die LEDs sondern auch die Relais weg', ['− Status-LEDs', '− Lastausgänge']],
  ['nicht die LEDs sondern die Relais und den Eingangsschutz entfernen', ['− Lastausgänge']],
  ['nicht die LEDs entfernen sondern die Relais', ['− Lastausgänge']]
])
check(RS, [['kein RS-485 sondern CAN und eine LED weniger', ['+ CAN-Bus', '− RS-485', 'Status-LEDs: 2 → 1']],
  ['kein RS-485 sondern CAN und die LEDs weg', ['+ CAN-Bus', '− RS-485', '− Status-LEDs']], ['kein RS-485 sondern CAN', ['+ CAN-Bus', '− RS-485']]], 'RS: ')

// ---------- Runde 5 (REG-reason-da-und-continuation): die Begründung endet vor dem „und", das einen neuen Wunsch beginnt ----------
check(B24, [
  ['ohne Relais, da die LEDs reichen und noch ein Taster', ['− Lastausgänge', '+ 1 Taster']],
  ['ohne LEDs da die Relais eine Anzeige haben und noch ein Taster', ['− Status-LEDs', '+ 1 Taster']],
  ['noch ein Taster da die Relais manuell schaltbar sein sollen und ohne LEDs', ['− Status-LEDs', '+ 1 Taster']],
  // Wächter: „da" ohne Nebensatz bleibt ein Wunsch
  ['da die LEDs weg und noch ein Taster', ['− Status-LEDs', '+ 1 Taster']]
])

// ---------- Runde 5 (REG-also-disables-backref-same-item): „auch" beim selben Teil bleibt ein Rückbezug ----------
check(B24, [
  ['2 Pumpen dazu, die Pumpen brauchen auch 1 A', ['Lastausgänge: 2 → 4', 'Strom je Last: 1 A']],
  ['noch ein Ventil, das Ventil braucht auch 1 A', ['Lastausgänge: 2 → 3', 'Strom je Last: 1 A']],
  ['noch ein Relais, das Relais auch für 24 V', ['Lastausgänge: 2 → 3']], ['LEDs dazu, die LEDs auch', ['Status-LEDs: 2 → 3']],
  // Wächter: anderes Teil mit „auch" ändert sich wie der Vorgänger (Runde 4)
  ['noch ein Relais, die LEDs auch', ['Status-LEDs: 2 → 3', 'Lastausgänge: 2 → 3']]
])
{
  const got = d(B24, 'noch zwei Pumpen, die Pumpen laufen auch an 24 V')
  ok(got.includes('Lastausgänge: 2 → 4'), `„noch zwei Pumpen, die Pumpen laufen auch an 24 V" zählt die Pumpen einmal (${show(got)})`)
}

// ---------- Runde 5 (OPEN-und-nicht-no-separator): „X weg nicht Y" ohne Trennzeichen behält Y ----------
check(B24, [
  ['Relais raus nicht die LEDs', ['− Lastausgänge']], ['nur die LEDs entfernen nicht die Relais', ['− Status-LEDs']],
  ['mach die Relais weg nicht die LEDs', ['− Lastausgänge']], ['entfern die Relais nicht die LEDs', ['− Lastausgänge']],
  ['die LEDs weg nicht die Relais entfernen', ['− Status-LEDs']], ['nicht die LEDs und entferne die Relais', ['− Lastausgänge']],
  ['noch eine LED nicht die Relais', ['Status-LEDs: 2 → 3']],
  // mehrdeutig („die Relais, nicht die LEDs, entfernen" oder umgekehrt): lieber nichts wegnehmen
  ['die LEDs nicht die Relais entfernen', []]
])

// ---------- Runde 5 (REG-coil-parenthetical): Spule in Klammern, Relativsatz oder „eigener" gehört zum Relais ----------
{
  for (const t of ['ESP32 mit Relais (Magnetspule 12 V)', 'ESP32 mit Relais, deren Magnetspule 24 V hat', 'ESP32 mit Relais mit eigener Magnetspule'])
    ok(req(t).counts.load === 1, `Parser: „${t}" – die Spule gehört zum Relais (${req(t).counts.load})`)
  ok(req('ESP32 mit Relais und Magnetspule').counts.load === 2, 'Parser: „Relais und Magnetspule" bleibt zwei Lasten')
}

// ---------- Runde 6 (VREG-auf-keinen-Fall-after-verb-list): „auf keinen Fall"/„keinesfalls" vor einer Aufzählung verneint alle ----------
check(B24, [
  ['ich will auf keinen Fall LEDs und Relais', ['− Status-LEDs', '− Lastausgänge']], ['ich möchte auf keinen Fall Relais und LEDs', ['− Status-LEDs', '− Lastausgänge']],
  ['wir brauchen auf keinen Fall LEDs und Relais', ['− Status-LEDs', '− Lastausgänge']], ['ich will auf keinen Fall LEDs oder Relais', ['− Status-LEDs', '− Lastausgänge']],
  ['ich will keinesfalls LEDs und Relais', ['− Status-LEDs', '− Lastausgänge']], ['wir brauchen keinesfalls Relais oder LEDs', ['− Status-LEDs', '− Lastausgänge']],
  ['noch eine LED und auf keinen Fall Relais', ['Status-LEDs: 2 → 3', '− Lastausgänge']],
  // Wächter: vor einem Wegnehmen hebt es das Wegnehmen auf; vor „weniger" das Abziehen
  ['auf keinen Fall die LEDs und die Relais entfernen', []], ['entferne auf keinen Fall die LEDs', []], ['keinesfalls LEDs und Relais entfernen', []],
  ['keinesfalls weniger LEDs', []], ['bitte keinesfalls weniger Relais', []], ['LEDs und Relais brauchen wir auf keinen Fall', ['− Status-LEDs', '− Lastausgänge']]
])
check(BTN, [['ich will auf keinen Fall Taster und LEDs', ['− Status-LEDs', '− Taster']]], 'BTN: ')

// ---------- Runde 6 (REG-reason-da-und-continuation): „da" + Verb ist ein Nebensatz, auch wenn „und … auch/nicht" ihn fortsetzt ----------
check(B24, [
  ['ohne Relais, da die LEDs reichen und die Taster auch', ['− Lastausgänge']], ['ohne Relais, da die LEDs reichen und auch die Anzeige', ['− Lastausgänge']],
  ['ohne Relais, da die LEDs genügen und der Taster auch', ['− Lastausgänge']], ['ohne Relais, da die LEDs reichen und die Relais nicht', ['− Lastausgänge']],
  ['ohne Relais, da die LEDs reichen und CAN-Bus', ['− Lastausgänge']], ['ohne LEDs, da die Relais eine Anzeige haben und die Taster auch', ['− Status-LEDs']],
  // ein neuer Wunsch hinter der Fortsetzung beendet den Nebensatz
  ['ohne Relais, da die LEDs reichen und die Taster auch und noch ein Taster', ['− Lastausgänge', '+ 1 Taster']]
])

// ---------- Runde 6 (REG-notButRemove-overtrigger a): „sondern nur 2 und …" – die Zahl gilt dem Verneinten, der Rest für sich ----------
check(B44, [
  ['nicht alle LEDs entfernen sondern nur 2 und noch ein Taster', ['Status-LEDs: 4 → 2', '+ 1 Taster']],
  ['nicht alle Relais weg sondern nur eins und noch ein Taster', ['Lastausgänge: 4 → 1', '+ 1 Taster']],
  ['nicht alle LEDs weg sondern nur 2 und ein Relais weniger', ['Status-LEDs: 4 → 2', 'Lastausgänge: 4 → 3']],
  ['statt 4 Relais lieber 3 und noch ein Taster', ['Lastausgänge: 4 → 3', '+ 1 Taster']], ['nicht 4 Relais sondern 3 und eine LED weniger', ['Lastausgänge: 4 → 3', 'Status-LEDs: 4 → 3']],
  // Wächter: ein Teil, der etwas nennt, nimmt weiter weg
  ['nicht die LEDs sondern die Relais entfernen', ['− Lastausgänge']]
], 'B44: ')

// ---------- Runde 7 (VREG-auf-keinen-Fall-trailing-nur): „kein/ohne X, nur Y" – das „nur Y" ist gewünscht, es erbt kein Wegnehmen ----------
check(B24, [
  ['ich will auf keinen Fall Relais, nur Taster', ['− Lastausgänge', '+ 1 Taster']], ['keine Relais, nur Taster', ['− Lastausgänge', '+ 1 Taster']],
  ['ohne Relais, nur Taster', ['− Lastausgänge', '+ 1 Taster']], ['ich will keine Relais, nur Taster', ['− Lastausgänge', '+ 1 Taster']],
  ['keine Relais und nur Taster', ['− Lastausgänge', '+ 1 Taster']], ['keine Relais, bloß CAN', ['− Lastausgänge', '+ CAN-Bus']],
  ['ich will auf keinen Fall Relais und LEDs, nur Taster und CAN', ['− Lastausgänge', '− Status-LEDs', '+ 1 Taster', '+ CAN-Bus']],
  ['keine LEDs, nur die Relais', ['− Status-LEDs']], ['keine Relais, nur Taster und LEDs weg', ['− Lastausgänge', '− Status-LEDs', '+ 1 Taster']],
  // Wächter: „nur" vor einem Zweck oder einer Zahl legt nichts Neues fest bzw. setzt die Anzahl
  ['ohne Relais, nur für die Pumpen', ['− Lastausgänge']], ['keine LEDs, nur noch ein Relais', ['− Status-LEDs', 'Lastausgänge: 2 → 1']],
  ['keine Relais, nur einen Taster', ['− Lastausgänge', '+ 1 Taster']], ['ohne LEDs, Relais und Eingangsschutz', ['− Status-LEDs', '− Lastausgänge']]
])
check(BTN, [['weg mit den LEDs, nur Taster', ['− Status-LEDs']]], 'BTN: ')

console.log(fails ? `\n${fails} FEHLER` : '\nNachträge: alles in Ordnung')
process.exit(fails ? 1 : 0)
