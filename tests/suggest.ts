// Mitdenken im Entwurf: Vorschläge je Art von Gerät, Mehrkosten, Übernahme der Auswahl, Nachträge nach dem Ende,
// Erkennen von Änderungswünschen im Chat, Preise der Stückliste – und jede Ergänzung mit der echten Bibliothek gebaut.
//   npx tsx tests/suggest.ts [Bibliotheksordner]
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseRequirements, defaultRequirements, type Requirements } from '../src/core/design/requirements'
import { applySuggestions, costOf, fmtCost, mergeModel, parseChoice, resolvePick, suggest, suggestPrompt, suggestSchema, topics, unitPrice, withRequirements, type Suggestion } from '../src/core/design/suggest'
import { diffRequirements, looksLikeChange, reviseRequirements } from '../src/core/design/revise'
import { planDesign, SAFE_GPIO } from '../src/core/design/plan'
import { priceBom, tierPrice } from '../src/core/export/bomPrice'
import { JLC_PART_PRICES } from '../src/core/design/prices.gen'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const req = (t: string) => parseRequirements(t).req
const ids = (t: string) => { const r = suggest(req(t), t); return { all: r.list.map(s => s.id), rec: r.list.filter(s => s.recommended).map(s => s.id), r } }

// ---------- Regeln: was zu welcher Art Gerät passt ----------
{
  const f = ids('Frequenzzähler mit ESP32 und USB-C für kleine Signale')
  ok(f.rec.includes('signal') && f.rec.includes('preamp'), `Frequenzzähler, kleine Signale: Signaleingang und Vorverstärker empfohlen (${f.rec.join(' ')})`)
  ok(f.all.includes('sma') && f.all.includes('hint:tcxo'), 'Frequenzzähler: SMA-Buchse und TCXO zur Wahl')
  ok(!f.all.includes('protect'), 'USB-Versorgung: kein Eingangsschutz (nur für Klemmen)')
  const hf = ids('Frequenzzähler mit ESP32 bis 100 MHz, genau messen')
  ok(hf.rec.includes('hint:prescaler') && !hf.rec.includes('preamp') && hf.all.includes('preamp'), 'über 20 MHz: Vorteiler empfohlen, Vorverstärker (nur bis einige MHz) nicht')
  ok(hf.r.list.find(s => s.id === 'preamp')!.why.includes('LNA'), 'Vorverstärker bei hohen Frequenzen: Begründung verweist auf LNA')
  const i = ids('ESP32 Steuerung 24 V Hutschiene mit 4 Relais und Endschaltern')
  ok(['protect', 'inputs', 'pwrled'].every(x => i.rec.includes(x)), `Hutschiene 24 V: Eingangsschutz, Eingänge, Betriebs-LED empfohlen (${i.rec.join(' ')})`)
  ok(i.r.list.find(s => s.id === 'inputs')!.asked === true, 'Endschalter genannt: Eingänge als „von dir gewünscht"')
  const a = ids('Akku-Sensor mit ESP32 und Temperatursensor, Logger mit Zeitstempel')
  ok(['vsense', 'i2c', 'hint:rtc'].every(x => a.rec.includes(x)) && !a.rec.includes('led'), `Akku-Logger: Akkustand, I²C, RTC empfohlen, keine Dauer-LED (${a.rec.join(' ')})`)
  const can = ids('ESP32 mit CAN-Bus an 12 V')
  ok(!can.all.includes('busprotect'), 'CAN: Busschutz ist immer dabei und wird nicht mehr zur Wahl gestellt')
  const none = ids('USB-C LED-Lampe ohne Controller')
  ok(none.all.every(x => x === 'pwrled'), `ohne Controller: nur Betriebs-LED zur Wahl (${none.all.join(' ')})`)
  ok(!topics(req('Status-LED als Signal für den Nutzer')).has('freq'), '„Signal" allein ist kein Frequenzeingang')
  const order = f.r.list.map(s => s.group)
  ok(order.every((g, k) => k === 0 || ['Schutz', 'Signal', 'Messen', 'Genauigkeit', 'Bedienung', 'Später'].indexOf(order[k - 1]) <= ['Schutz', 'Signal', 'Messen', 'Genauigkeit', 'Bedienung', 'Später'].indexOf(g)), 'Vorschläge nach Gruppen sortiert')
}

// ---------- Kosten aus dem Unterschied der Pläne ----------
{
  const base = req('ESP32 Steuerung 24 V mit 2 Relais')
  const p = costOf(base, { ...base, extras: ['protect'] })
  ok(p.parts === 1 && p.perBoard > 0.05 && p.perBoard < 1 && p.oneTime === 3 && /Extended/.test(p.detail), `Eingangsschutz: ein Teil mehr (die PTC; die TVS gehört zu jeder Klemme), ${fmtCost(p)} (${p.detail})`)
  const sig = { ...base, extras: ['signal' as const] }
  const sma = costOf(sig, { ...sig, extras: ['signal', 'sma'] })
  ok(sma.parts === 0 && /entfällt/.test(sma.detail) && /SMA-Buchse/.test(sma.detail), `SMA statt Stiftleiste: getauscht, nicht doppelt gezählt (${sma.detail})`)
  const led = costOf(base, { ...base, extras: ['pwrled'] })
  ok(led.perBoard > 0 && led.perBoard < 0.1 && led.oneTime === 0 && /Basic/.test(led.detail), `Betriebs-LED: nur Basic-Teile, ${fmtCost(led)}`)
  const back = costOf({ ...base, extras: ['pwrled'] }, base)
  ok(back.perBoard < 0 && /^−/.test(fmtCost(back)), `Weglassen kostet weniger: ${fmtCost(back)}`)
  for (const s of suggest(base, base.summary).list) if (s.kind !== 'hint') ok(s.cost.perBoard > 0 && s.cost.perBoard < 5, `${s.id}: Mehrkosten plausibel (${fmtCost(s.cost)})`)
  const t = Object.keys(JLC_PART_PRICES)[0]
  ok(unitPrice(t, 1)!.usd >= unitPrice(t, 100000)!.usd, 'Staffelpreis sinkt mit der Menge')
}

// ---------- Auswahl übernehmen ----------
{
  const text = 'Frequenzzähler mit ESP32 und USB-C, genau'
  const r0 = req(text), list = suggest(r0, text).list
  const r1 = applySuggestions(r0, list, ['signal', 'sma', 'hint:tcxo'], 'noch zwei Taster')
  ok(!!r1.extras?.includes('sma') && !!r1.extras.includes('signal') && r1.extras.includes('button') && r1.counts.button === 2, `Übernahme: SMA, Signaleingang, „Sonstiges: noch zwei Taster" (${r1.extras?.join(' ')}, Taster ${r1.counts.button})`)
  ok(r1.todo?.length === 1 && r1.todo[0].startsWith('hint:tcxo'), 'Hinweis vorgemerkt, nicht gebaut')
  const r2 = applySuggestions(r1, list, ['sma'], '')
  ok(!r2.todo && !!r2.extras?.includes('signal'), 'Hinweis abgewählt: Vormerkung weg; SMA braucht den Signaleingang')
  const asked = req('ESP32 mit Eingangsschutz an 24 V')
  const la = suggest(asked, asked.summary).list
  ok(la.find(s => s.id === 'protect')?.asked === true, 'genannter Eingangsschutz: „von dir gewünscht"')
  ok(!applySuggestions(asked, la, [], '').extras?.includes('protect'), 'gewünschte Ergänzung lässt sich abwählen')
  ok(parseChoice('Empfohlene übernehmen', list).pick.join() === list.filter(s => s.recommended).map(s => s.id).join(), 'Text „Empfohlene übernehmen" = Empfehlung')
  ok(parseChoice('Ohne Ergänzungen', la).pick.join() === 'protect', '„Ohne Ergänzungen" behält ausdrücklich Gewünschtes')
  ok(parseChoice('Abbrechen', list).cancel, 'Abbrechen erkannt')
  const j = parseChoice(JSON.stringify({ pick: ['sma', 'erfunden'], other: 'x' }), list)
  ok(j.pick.includes('sma') && j.pick.includes('signal') && !j.pick.includes('erfunden') && j.other === 'x', `JSON-Antwort: unbekannte Kennungen fallen weg, SMA bringt den Signaleingang mit (${j.pick.join(' ')})`)
}

// ---------- Sprachmodell: nur Kennungen aus der Liste ----------
{
  const text = 'Frequenzzähler mit ESP32 und USB-C'
  const r0 = req(text), res = suggest(r0, text)
  const sp = suggestPrompt(text, r0)
  ok(sp.ids.includes('preamp') && /Liste:/.test(sp.prompt) && JSON.stringify(suggestSchema(sp.ids)).includes('"enum"'), 'Aufgabe fürs Modell: Kandidaten mit Kennungen, Schema mit enum')
  const m = mergeModel(res, { recommend: [{ id: 'preamp', why: 'Sensorsignale sind klein.' }, { id: 'erfunden', why: 'x' }, { id: 'i2c', why: 'Für Sensoren.' }], ideas: ['Gehäuse mit BNC-Durchführung vorsehen.', 'kurz'] }, r0)
  const pre = m.list.find(s => s.id === 'preamp')!
  ok(pre.recommended && pre.by === 'modell' && pre.why === 'Sensorsignale sind klein.', 'Empfehlung des Modells hakt an und begründet')
  ok(!m.list.some(s => s.id === 'erfunden') && m.ideas.length === 1, 'erfundene Kennung und zu kurze Idee verworfen')
  ok(m.list.some(s => s.id === 'i2c' && s.by === 'modell'), 'passender, von den Regeln nicht gezeigter Kandidat kommt dazu')
  ok(mergeModel(res, 'Unsinn', r0).list.length === res.list.length, 'kaputte Modellantwort ändert nichts')
}

// ---------- Prüfbefunde: Kosten ohne Überschneidung (suggest#0) ----------
{
  const sumOf = (list: Suggestion[], pick: string[]) => {
    const sel = list.filter(s => pick.includes(s.id) && s.kind !== 'hint')
    return { per: sel.reduce((x, s) => x + s.cost.perBoard, 0), one: sel.reduce((x, s) => x + s.cost.oneTime, 0) }
  }
  const cases: [string, string[][]][] = [
    ['Zähler für Impulse vom Wasserzähler, ESP32, USB-C', [['signal', 'preamp', 'sma'], ['sma'], ['preamp'], ['signal']]],
    ['Frequenzzähler mit Vorverstärker und SMA-Buchse, ESP32, USB-C', [['signal', 'preamp', 'sma'], ['signal'], ['signal', 'sma']]],
    ['Frequenzzähler mit ESP32 und USB-C für kleine Signale', [['signal', 'preamp'], ['signal', 'preamp', 'sma']]],
    ['ESP32 Steuerung 24 V Hutschiene mit 4 Relais und Endschaltern', [['protect', 'inputs', 'pwrled', 'vsense', 'led', 'button']]],
    ['ESP32 mit CAN-Bus an 12 V mit Frequenzeingang', [['protect', 'signal', 'preamp', 'sma', 'vsense', 'pwrled', 'led', 'button', 'i2c']]]
  ]
  for (const [t, picks] of cases) {
    const r = req(t), list = suggest(r, t).list, none = applySuggestions(r, list, [])
    for (const p0 of picks) {
      const p = withRequirements(p0), sum = sumOf(list, p), real = costOf(none, applySuggestions(r, list, p))
      ok(Math.abs(sum.per - real.perBoard) < 0.005 && sum.one === real.oneTime, `Summe der Einzelkosten = echte Mehrkosten: „${t.slice(0, 32)}…" [${p.join(' ')}] ${sum.per.toFixed(3)} $/${sum.one} $ ↔ ${real.perBoard.toFixed(3)} $/${real.oneTime} $`)
    }
  }
  const w = suggest(req('Zähler für Impulse vom Wasserzähler, ESP32, USB-C')).list
  const pre = w.find(s => s.id === 'preamp')!, sma = w.find(s => s.id === 'sma')!, sig = w.find(s => s.id === 'signal')!
  ok(pre.requires?.join() === 'signal' && sma.requires?.join() === 'signal' && !sig.requires, 'Vorverstärker und SMA-Buchse setzen den Signaleingang voraus (requires)')
  ok(/Signaleingang/.test(pre.cost.detail) && pre.cost.oneTime === 0 && sma.cost.oneTime === 0, `Vorverstärker: nur die Mehrkosten zum Signaleingang, ohne dessen Rüstgebühr (${pre.cost.detail})`)
  const all3 = suggest(req('Frequenzzähler mit Vorverstärker und SMA-Buchse, ESP32, USB-C')).list
  ok(Math.abs(all3.find(s => s.id === 'signal')!.cost.perBoard - sig.cost.perBoard) < 0.001, 'gewünschter Signaleingang: Kosten ohne Vorverstärker und Buchse (nicht doppelt)')
  const b3 = req('ESP32 mit 3 Tastern, USB-C'), btn3 = suggest(b3).list.find(s => s.id === 'button')!
  ok(btn3.asked === true && btn3.cost.parts === costOf({ ...b3, extras: b3.extras?.filter(e => e !== 'button') }, b3).parts && btn3.cost.parts > 3, `gewünschte 3 Taster: Kosten für alle drei (${btn3.cost.detail})`)
  const ap = applySuggestions(req('Frequenzzähler mit ESP32 und USB-C'), suggest(req('Frequenzzähler mit ESP32 und USB-C')).list, ['preamp'])
  ok(!!ap.extras?.includes('signal') && ap.extras.includes('preamp'), 'Übernahme: gewählter Vorverstärker bringt den Signaleingang mit')
  const rp = resolvePick(all3, [], ['signal'])
  ok(!rp.includes('signal') && !rp.includes('preamp') && !rp.includes('sma'), 'Signaleingang abgewählt: Vorverstärker und Buchse gehen mit')
  ok(parseChoice('Empfohlene übernehmen', w).pick.every(id => !w.find(s => s.id === id)?.requires || w.find(s => s.id === id)!.requires!.every(q => parseChoice('ja', w).pick.includes(q))), 'Text-Antwort: Voraussetzungen der Empfehlung sind mit gewählt')
}

// ---------- Prüfbefunde: Stichwörter ohne Fehltreffer (suggest#1–5, #11) ----------
{
  const tp = (t: string) => topics(req(t), t)
  const rec = (t: string) => suggest(req(t), t).list.filter(s => s.recommended).map(s => s.id)
  const all = (t: string) => suggest(req(t), t).list.map(s => s.id)
  // suggest#1: Kontakt ist kein Takt; WLAN, Funk, PWM, CPU-Takt und Echtzeituhr sind keine Frequenzmessung
  for (const t of ['ESP32 mit 2 Relais mit potentialfreien Kontakten, 12 V Netzteil', 'Alarmanlage mit ESP32 und 4 Türkontakten, 12 V', 'ESP32 mit WLAN (2,4 GHz) und Temperatursensor, USB-C',
    'Funksteckdosen schalten mit ESP32 und 433 MHz Sender, USB-C', 'LED-Dimmer mit ESP32, PWM mit 2 kHz, 12 V', 'ESP32 board with real-time clock and temperature sensor, USB-C', 'ESP32 mit 240 MHz Takt, USB-C'])
    ok(!tp(t).has('freq') && !tp(t).has('fast') && !rec(t).includes('signal') && !all(t).includes('hint:prescaler'), `kein Frequenzeingang: „${t}" (${[...tp(t)].join(' ')})`)
  for (const t of ['Frequenzzähler mit ESP32 bis 100 MHz', 'Drehzahl messen mit ESP32, USB-C', 'Taktsignal zählen mit ESP32, USB-C', 'ESP32, Signale bis 50 kHz zählen, USB-C', 'pulse counter with ESP32, USB-C'])
    ok(tp(t).has('freq'), `Frequenzeingang erkannt: „${t}"`)
  ok(tp('Frequenzzähler mit ESP32 bis 100 MHz').has('veryfast') && tp('Frequenzzähler mit ESP32, Signale bis 1 GHz').has('fast') && tp('Frequenzzähler mit ESP32 für 50 MHz').has('veryfast'), 'Messfrequenz über 20 MHz bleibt „schnell"')
  ok(!tp('ESP32 mit 240 MHz und Temperatursensor, USB-C').has('fast') && !tp('ESP32 mit 240 MHz und Temperatursensor, USB-C').has('freq'), '„ESP32 mit 240 MHz" ist der Prozessortakt')
  // suggest#2: Ausgabe von Messwerten ist kein Generator
  const fz = 'Frequenzzähler mit ESP32, USB-C, Ausgabe der Messwerte in der App'
  ok(!tp(fz).has('generator') && all(fz).includes('preamp') && all(fz).includes('hint:tcxo') && !all(fz).includes('hint:generator'), `„Ausgabe der Messwerte": kein Generator, Vorverstärker und TCXO bleiben (${all(fz).join(' ')})`)
  const gen = 'Signalgenerator mit ESP32 und Si5351, USB-C'
  ok(rec(gen).includes('hint:generator') && !all(gen).includes('hint:tcxo') && !all(gen).includes('preamp') && !rec(gen).includes('signal'), `Signalgenerator: Hinweis Signalerzeugung, keine Zähler-Hinweise (${rec(gen).join(' ')})`)
  const both = 'Frequenzzähler und Signalgenerator mit ESP32, USB-C'
  ok(all(both).includes('hint:generator') && all(both).includes('hint:tcxo') && all(both).includes('preamp'), 'Zähler und Generator: beides zur Wahl')
  // suggest#3: Bootloader, Mobile App, Kaffeemaschine, Solaranlage
  const boot = 'ESP32 an 12 V mit Bootloader-Taster und 2 Relais'
  ok(!tp(boot).has('vehicle') && !/Fahrzeug/.test(suggest(req(boot), boot).list.find(s => s.id === 'protect')!.why) && !rec(boot).includes('vsense'), '„Bootloader-Taster" ist kein Boot')
  ok(!tp('ESP32 mit BOOT-Taster, 12 V').has('vehicle') && tp('ESP32 fürs Boot an 12 V').has('vehicle') && tp('Wohnmobil-Steuerung mit ESP32').has('vehicle'), 'Boot als Fahrzeug erkannt, BOOT-Taster nicht')
  const app = 'Steuerung per Mobile App, ESP32, USB-C'
  ok(!tp(app).has('battery') && rec(app).includes('led'), '„Mobile App" ist kein Akkubetrieb')
  ok(tp('mobiles Messgerät mit ESP32').has('battery') && !tp('Datenübertragbar per WLAN, ESP32, USB-C').has('battery') && !topics({ ...req('ESP32 mit Echtzeituhr und Pufferbatterie, USB-C'), power: { source: 'usb', vMin: 4.75, vMax: 5.25 } }, 'ESP32 mit Echtzeituhr und Pufferbatterie, USB-C').has('battery'), 'mobil/tragbar nur als Wort, Pufferbatterie ist kein Akku (Stichwörter)')
  for (const t of ['Kaffeemaschine mit ESP32 steuern, USB-C', 'Solaranlage überwachen mit ESP32, USB-C']) ok(!tp(t).has('industry') && !rec(t).includes('pwrled'), `keine Industrie: „${t}"`)
  ok(tp('ESP32 für eine Industrieanlage, USB-C').has('industry') && tp('industrial controller with ESP32, USB-C').has('industry'), 'Industrieanlage/industrial erkannt')
  // suggest#4: Ausgänge sind keine Eingänge, Fernbedienung und Reset-Taster keine Bedienung vor Ort
  for (const t of ['ESP32 mit 4 Lastschaltern für Ventile an 24 V', 'ESP32 mit 2 Relais mit potentialfreien Kontakten, 12 V Netzteil']) ok(!tp(t).has('inputs') && !rec(t).includes('inputs'), `keine Eingänge: „${t}"`)
  ok(tp('Alarmanlage mit ESP32 und 4 Türkontakten, 12 V').has('inputs'), 'Türkontakte sind Eingänge')
  for (const t of ['Garagentor-Steuerung per Fernbedienung und App, ESP32, USB-C', 'ESP32 mit Reset-Taster, USB-C', 'Bedienung per App, ESP32, USB-C']) ok(!tp(t).has('ui') && !rec(t).includes('button'), `keine Bedienung vor Ort: „${t}"`)
  ok(tp('ESP32 mit Taster zur Bedienung vor Ort, USB-C').has('ui'), 'Taster vor Ort erkannt')
  // suggest#5: Protokoll ist keine Uhr; RTC, Echtzeituhr, real-time clock schon
  for (const t of ['RS-485 Modbus-Protokoll Gateway mit ESP32, USB-C', 'Solaranlage mit ESP32 und MQTT-Protokoll, USB-C', 'ESP32 mit Lüfter für die Wärmeabfuhr, USB-C']) ok(!all(t).includes('hint:rtc'), `keine Uhr: „${t}"`)
  for (const t of ['ESP32 mit RTC und Temperatursensor, USB-C', 'ESP32 mit Echtzeituhr, USB-C', 'ESP32 board with real-time clock, USB-C', 'Messwerte protokollieren mit ESP32, USB-C']) ok(rec(t).includes('hint:rtc'), `Uhr erkannt: „${t}"`)
  // suggest#11: englische Aufträge
  const en = 'precise frequency counter with ESP32 for antenna signals, USB-C'
  ok(['precision', 'hf', 'weak'].every(x => tp(en).has(x)) && rec(en).includes('hint:tcxo') && rec(en).includes('sma') && all(en).includes('hint:lna'), `englisch: genau, Antenne → TCXO, SMA, LNA (${[...tp(en)].join(' ')})`)
  ok(tp('measure temperature with ESP32, USB-C').has('measure') && tp('ESP32 with limit switch inputs, 24 V').has('inputs'), 'englisch: measure, limit switch')
}

// ---------- Prüfbefunde: LNA, Preferred, Kostentext, Modell, Wortlaut (suggest#6, #7, #9, #10) ----------
{
  // suggest#6: „LNA" bei 1 GHz ist nicht der einfache Vorverstärker
  const t = 'Frequenzzähler bis 1 GHz mit LNA, ESP32, USB-C', r = req(t), l = suggest(r, t).list
  const pre = l.find(s => s.id === 'preamp')!, lna = l.find(s => s.id === 'hint:lna')!
  ok(!pre.asked && !pre.recommended && /LNA/.test(pre.why), `LNA bei 1 GHz: Vorverstärker nicht „gewünscht" und nicht angehakt (${pre.why})`)
  ok(lna.recommended && lna.asked === true, 'LNA bei 1 GHz: HF-Verstärker (LNA) angehakt als gewünscht')
  ok(!applySuggestions(r, l, parseChoice('Empfohlene übernehmen', l).pick).extras?.includes('preamp'), 'LNA bei 1 GHz: mit der Empfehlung wird keine MMBT3904-Stufe gebaut')
  const v = 'Frequenzzähler mit Vorverstärker bis 100 MHz, ESP32, USB-C', vp = suggest(req(v), v).list.find(s => s.id === 'preamp')!
  ok(vp.asked === true && /LNA/.test(vp.why), 'ausdrücklich „Vorverstärker" bei 100 MHz: bleibt gewünscht, mit Warnung')
  // suggest#7: Preferred Extended ohne Rüstgebühr
  ok(JLC_PART_PRICES.C19077542?.preferred === true && JLC_PART_PRICES.C12084?.preferred === true && !JLC_PART_PRICES.C25804?.preferred, 'Preistabelle: SMAJ24CA und SN65HVD230 als Preferred markiert')
  ok(unitPrice('C19077542', 5)!.preferred && !unitPrice('C19077542', 5)!.basic, 'unitPrice meldet Preferred')
  ok(Object.values(JLC_PART_PRICES).every(p => p.basic || p.preferred), 'alle Tabellenteile sind Basic oder Preferred (das Sortiment enthält nur diese)')
  const sortiment = join(process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek', 'online', 'jlc-sortiment.json')
  if (existsSync(sortiment)) {
    const lst = (JSON.parse(readFileSync(sortiment, 'utf8')) as { data: { componentPageInfo: { list: { componentCode: string; componentLibraryType: string; preferredComponentFlag?: boolean }[] } } }).data.componentPageInfo.list
    const byCode = new Map(lst.map(x => [x.componentCode, x]))
    ok(Object.entries(JLC_PART_PRICES).every(([c, p]) => { const x = byCode.get(c); return !!x && p.basic === (x.componentLibraryType === 'base') && !!p.preferred === (!p.basic && x.preferredComponentFlag === true) }), 'Preistabelle stimmt mit dem Sortiment überein (Basic/Preferred)')
  }
  const b24 = req('ESP32 Steuerung 24 V mit 2 Relais')
  // suggest#10: Taster des Moduls schon bestückt – nicht „nur Basic"
  const btn = suggest(b24, b24.summary).list.find(s => s.id === 'button')!
  ok(!/nur JLC-Basic/.test(btn.cost.detail) && /schon bestückt/.test(btn.cost.detail) && btn.cost.oneTime === 0, `Taster: „schon bestückt", keine neue Rüstgebühr (${btn.cost.detail})`)
  // suggest#9: Modellantwort mit null bricht nicht ab und ändert res nicht
  const ft = 'Frequenzzähler mit ESP32 und USB-C', res = suggest(req(ft), ft), before = JSON.stringify(res.list)
  let m: ReturnType<typeof mergeModel> | undefined, err = ''
  try { m = mergeModel(res, { recommend: [{ id: 'preamp', why: 'Sensorsignale sind klein.' }, null, 7, 'x'], ideas: [] }, req(ft)) } catch (e) { err = (e as Error).message }
  ok(!err && !!m?.list.find(s => s.id === 'preamp' && s.by === 'modell'), `Modellantwort mit null: kein Absturz, gültige Einträge gelten${err ? ' – ' + err : ''}`)
  ok(JSON.stringify(res.list) === before, 'Modellantwort: die Regel-Vorschläge selbst bleiben unverändert')
  const mp = mergeModel(res, { recommend: [{ id: 'sma', why: 'Für HF.' }] }, req(ft))
  ok(mp.list.find(s => s.id === 'sma')!.recommended && mp.list.find(s => s.id === 'signal')!.recommended, 'Modell empfiehlt SMA: Signaleingang wird mit angehakt')
  // Empfindlichkeit nach der Schaltungskorrektur: etwa 1,5 V ohne, 0,15 V mit Vorverstärker (≈ 20 dB)
  const fl = suggest(req(ft), ft).list, sg = fl.find(s => s.id === 'signal')!, pa = fl.find(s => s.id === 'preamp')!
  ok(/1,5 V/.test(sg.value) && /20 dB/.test(pa.title) && /0,15 V/.test(pa.value) && /1,5 V/.test(pa.value) && !/22 dB|0,1 V|ab etwa 1 V/.test(sg.value + pa.title + pa.value), `Wortlaut Empfindlichkeit: ${sg.value.match(/ab etwa [^.]*/)?.[0]} · ${pa.title}`)
}

// ---------- Prüfbefunde Runde 2: Frequenzen im Umfeld, Generator neben Zähler, Bedienung aus der Ferne, Wortlaut ----------
{
  // Stichwörter allein prüfen: Was der Parser selbst als Ergänzung erkennt (z. B. „Taktfrequenz" → Signaleingang), bleibt außen vor
  const clean = (t: string): Requirements => { const r = req(t); return { ...r, extras: (r.extras ?? []).filter(e => !['signal', 'preamp', 'sma', 'button'].includes(e)) } }
  const tp = (t: string) => topics(clean(t), t)
  const sg = (t: string) => { const l = suggest(clean(t), t).list; return { all: l.map(s => s.id), rec: l.filter(s => s.recommended).map(s => s.id), l } }
  // suggest#1-rest: Prozessortakt, WLAN-Signal, Dual-Core, PWM-Pulse – auch als Kompositum und mit Messwort in der Nähe
  for (const t of ['ESP32, Taktfrequenz 240 MHz, mit Temperatursensor, USB-C', 'ESP32 mit gutem WLAN-Signal (2,4 GHz), USB-C', 'ESP32-S3 mit Dual-Core 240 MHz und 2 Relais',
    'LED-Dimmer mit PWM-Pulsen, ESP32, 12 V', 'LED-Dimmer mit ESP32, PWM-Frequenz 20 kHz, 12 V', 'ESP32-S3, 240 MHz, USB-C', 'ESP32 board running at 240 MHz with BME280, USB-C',
    'ESP32 mit LoRa 868 MHz, USB-C', 'ESP32 mit 32,768-kHz-Quarz für die RTC, USB-C']) {
    const x = tp(t), s = sg(t)
    ok(!['freq', 'fast', 'rf', 'hf', 'count'].some(k => x.has(k)) && !s.rec.includes('signal') && !s.rec.includes('sma') && !s.all.includes('hint:prescaler') && !s.all.includes('hint:lna'), `kein Messsignal: „${t}" (${[...x].join(' ')})`)
  }
  const cpu = 'ESP32 mit CPU-Takt 240 MHz und Frequenzzähler bis 5 MHz, USB-C', c5 = sg(cpu)
  ok(tp(cpu).has('freq') && !tp(cpu).has('fast') && !tp(cpu).has('rf') && !c5.all.includes('hint:prescaler') && c5.all.includes('preamp') && !/LNA/.test(c5.l.find(s => s.id === 'preamp')!.why), `CPU-Takt neben Frequenzzähler bis 5 MHz: Zähler ja, 240 MHz kein Messbereich (${[...tp(cpu)].join(' ')})`)
  // Funkmodul mit Antenne ist keine HF-Messaufgabe – ein SDR-Empfänger schon
  ok(!tp('ESP32 mit externer WLAN-Antenne, USB-C').has('hf') && !sg('ESP32 mit externer WLAN-Antenne, USB-C').all.includes('hint:lna') && tp('SDR-Empfänger mit Antenne und ESP32, USB-C').has('rf'), '„WLAN-Antenne" ist kein HF-Eingang, SDR mit Antenne schon')
  // … und Messaufgaben bleiben erkannt
  for (const [t, want] of [['Taktfrequenz messen mit ESP32, USB-C', ['freq']], ['Messung der Taktfrequenz, ESP32, USB-C', ['freq']], ['Frequenzzähler für WLAN-Signale bis 2,4 GHz, ESP32', ['freq', 'veryfast']],
    ['ESP32 mit 50-MHz-Zähler, USB-C', ['veryfast']], ['ESP32 mit 50 MHz Zähleingang, USB-C', ['freq', 'veryfast']], ['Frequenzzähler, Messbereich: 10 Hz bis 50 MHz, ESP32', ['freq', 'veryfast']],
    ['Frequenzzähler mit ESP32 (240 MHz) bis 5 MHz, USB-C', ['freq']]] as [string, string[]][])
    ok(want.every(k => tp(t).has(k)), `Messaufgabe erkannt: „${t}" (${[...tp(t)].join(' ')})`)
  ok(!tp('Frequenzzähler mit ESP32 (240 MHz) bis 5 MHz, USB-C').has('fast'), '„ESP32 (240 MHz)" ist der Prozessortakt, „bis 5 MHz" der Messbereich')
  // suggest#1-mcu-comma: Komma hinter dem ESP32 – die Zahl ist der Messbereich, nicht der Takt
  const cm = 'Frequenzzähler mit ESP32, 50 MHz, USB-C', cs = sg(cm)
  ok(tp(cm).has('veryfast') && cs.rec.includes('hint:prescaler') && /LNA/.test(cs.l.find(s => s.id === 'preamp')!.why), `„Frequenzzähler mit ESP32, 50 MHz": schnell, Vorteiler empfohlen, Vorverstärker mit LNA-Hinweis (${[...tp(cm)].join(' ')})`)
  // suggest#2-regress: Zähler, der auch eine Frequenz erzeugen soll – Generator und Zähler-Hinweise zusammen
  const ge = 'Frequenzzähler mit ESP32, soll auch eine Frequenz erzeugen, USB-C', gs = sg(ge)
  ok(gs.all.includes('hint:generator') && gs.all.includes('preamp') && gs.all.includes('hint:tcxo') && gs.rec.includes('signal'), `Zähler und „Frequenz erzeugen": Signalerzeugung, Vorverstärker und TCXO zur Wahl (${gs.all.join(' ')})`)
  for (const t of ['Frequenzzähler mit ESP32, gemessene Frequenz ausgeben, USB-C', 'PWM-Signal erzeugen mit ESP32 für LEDs, USB-C']) ok(!tp(t).has('generator') && !sg(t).all.includes('hint:generator'), `kein Generator: „${t}"`)
  ok(tp('ESP32 soll eine Frequenz ausgeben, USB-C').has('generator') && tp('Taktsignal erzeugen 10 MHz mit ESP32, USB-C').has('generator'), '„Frequenz ausgeben" ohne Zähler und „Taktsignal erzeugen" sind ein Generator')
  // suggest#4-rest: Bedienung aus der Ferne mit Artikel, Beiwort oder als „bedienbar"
  for (const t of ['Bedienung über das Handy, ESP32, USB-C', 'Bedienung über die App, ESP32, USB-C', 'Bedienung per WLAN, ESP32, USB-C', 'Bedienung über eine mobile App, ESP32, USB-C', 'per App bedienbar, ESP32, USB-C'])
    ok(!tp(t).has('ui') && !sg(t).rec.includes('button'), `keine Bedienung vor Ort: „${t}"`)
  for (const t of ['Bedienung über Handy und Taster, ESP32, USB-C', 'Bedienung mit langem Tastendruck, ESP32, USB-C', 'Bedienung per App und vor Ort mit Tastern, ESP32', 'ESP32 mit WLAN und Bedienelementen am Gehäuse, USB-C'])
    ok(tp(t).has('ui'), `Bedienung vor Ort erkannt: „${t}"`)
  // crossgroup-suggest-wording: Verstärkung wie im Plan (preampBlock „rund N-fach"), Eingangsschutz je nach Eingangsstrom
  const fz = 'Frequenzzähler mit ESP32 und USB-C', fr = req(fz), pa = suggest(fr, fz).list.find(s => s.id === 'preamp')!
  const planPre = planDesign({ ...fr, extras: ['signal', 'preamp'] }).blocks.find(b => b.block.id === 'preamp')!.block.descr.match(/rund (\d+)-fach/)?.[1]
  ok(!!planPre && pa.value.startsWith(`Rund ${planPre}-fache Verstärkung`), `Vorverstärker: „${pa.value.slice(0, 26)}…" wie der Plan (rund ${planPre}-fach)`)
  const seen = new Set<boolean>()
  for (const t of ['ESP32 Steuerung 24 V mit 2 Relais', 'ESP32 an 12 V mit 4 Lastausgängen je 2 A']) {
    const r = req(t), p = suggest(r, t).list.find(s => s.id === 'protect')!
    const ptc = planDesign({ ...r, extras: [...(r.extras ?? []), 'protect'] }).blocks.find(b => b.block.id === 'protect')!.block.parts.some(x => /Polyfuse/.test(x.symbol))
    seen.add(ptc)
    ok(ptc === /PTC-Sicherung und/.test(p.title) && (ptc || (/Schmelzsicherung im Halter/.test(p.value) && /2,4 A/.test(p.value) && !/rückstellende Sicherung aus/.test(p.value))), `Eingangsschutz-Karte passt zum Plan (${ptc ? 'mit' : 'ohne'} PTC): „${p.title}"`)
  }
  ok(seen.size === 2, 'Eingangsschutz: beide Fälle geprüft (PTC passt / Eingangsstrom über rund 2,4 A)')
  ok(/bis rund 2,4 A Eingangsstrom/.test(suggestPrompt('ESP32 Steuerung 24 V', req('ESP32 Steuerung 24 V')).prompt), 'ohne Plan (Aufgabe fürs Modell): PTC nur bis rund 2,4 A, darüber Schmelzsicherung')
}

// ---------- Prüfbefunde Runde 3: Funk als Messgegenstand, Aufzählungsglieder, Generator neben Zählen ----------
{
  const clean = (t: string): Requirements => { const r = req(t); return { ...r, extras: (r.extras ?? []).filter(e => !['signal', 'preamp', 'sma', 'button'].includes(e)) } }
  const tp = (t: string) => topics(clean(t), t)
  const sg = (t: string) => { const l = suggest(clean(t), t).list; return { all: l.map(s => s.id), rec: l.filter(s => s.recommended).map(s => s.id), l } }
  // suggest#1-radio-object-regress: Funk oder Quarz, der gemessen wird, nimmt der Zahl nicht den Messbereich
  for (const t of ['Frequenzzähler für Amateurfunk, 150 MHz, ESP32, USB-C', 'Frequenzzähler für das 2-m-Band (144 MHz), ESP32, USB-C', 'Frequenzzähler für den Amateurfunk (144 MHz)',
    'Frequenzzähler für CB-Funk 27 MHz', 'Frequenzzähler zum Abgleich von Funkgeräten auf 27 MHz', 'Frequenzzähler für 433-MHz-Funksignale']) {
    const x = tp(t), s = sg(t), pre = s.l.find(q => q.id === 'preamp')
    ok(x.has('veryfast') && x.has('hf') && s.rec.includes('hint:prescaler') && s.rec.includes('sma') && !!pre && !pre.recommended && /LNA/.test(pre.why), `Funk als Messgegenstand: „${t}" schnell und HF, Vorteiler empfohlen, Vorverstärker mit LNA-Hinweis (${[...x].join(' ')})`)
  }
  for (const t of ['Frequenzzähler für Quarzoszillatoren, 50 MHz', 'Frequenzzähler für Quarze und Oszillatoren (1–50 MHz)'])
    ok(tp(t).has('veryfast') && sg(t).rec.includes('hint:prescaler'), `Quarz als Messgegenstand: „${t}" (${[...tp(t)].join(' ')})`)
  ok(tp('Frequenz von Funkgeräten messen, 2-m-Band, ESP32').has('hf'), '„Frequenz von Funkgeräten messen": HF-Messaufgabe')
  // … das eigene Funkmodul, der eigene Quarz und eine andere Messgröße bleiben kein Messbereich
  for (const t of ['ESP32 mit 433-MHz-Funkmodul, USB-C', '433-MHz-Sender mit ESP32, USB-C', 'Frequenzzähler mit ESP32 und LoRa 868 MHz, USB-C', 'Frequenzzähler mit WLAN 2,4 GHz, ESP32',
    'Frequenzzähler im Gehäuse mit Funkmodul 868 MHz', 'Frequenzzähler für den Keller, Funk 868 MHz, ESP32', 'Temperatur messen für Funkthermometer 433 MHz, ESP32', 'Funkmodul für 868 MHz mit ESP32']) {
    const x = tp(t), s = sg(t)
    ok(!x.has('fast') && !x.has('hf') && !s.all.includes('hint:prescaler') && !s.rec.includes('sma'), `eigenes Funkmodul ist kein Messbereich: „${t}" (${[...x].join(' ')})`)
  }
  // suggest#1-rest-comma: das eigene Aufzählungsglied zuerst; die Zahl hinter „ESP32," ist der Takt, außer dort steht ein Zähler
  for (const [t, counter] of [['ESP32-S3, 240 MHz, Frequenzzähler bis 5 MHz, USB-C', true], ['Frequenzmessung bis 1 MHz, ESP32-S3, 240 MHz, USB-C', true], ['ESP32, 240 MHz, misst Drehzahl bis 10 kHz, 12 V', true],
    ['ESP32-S3, CPU-Takt: 240 MHz, Frequenzmessung bis 1 MHz, USB-C', true], ['ESP32 mit CPU-Takt von 240 MHz, Frequenz messen bis 1 MHz, USB-C', true],
    ['Taktfrequenz des Mikrocontrollers 240 MHz, Spannung messen, ESP32, USB-C', false], ['Frequenzzähler bis 5 MHz mit ESP32, 240 MHz, USB-C', true], ['ESP32: 240 MHz, Temperatursensor, USB-C', false]] as [string, boolean][]) {
    const x = tp(t), s = sg(t)
    ok(!['fast', 'rf', 'hf'].some(k => x.has(k)) && x.has('freq') === counter && !s.all.includes('hint:prescaler') && !s.rec.includes('sma'), `Komma-Aufzählung, 240 MHz ist der Takt: „${t}" (${[...x].join(' ')})`)
  }
  for (const t of ['ESP32, Frequenzzähler, 50 MHz, USB-C', 'ESP32, Zähleingang 50 MHz, USB-C', 'Frequenzzähler mit ESP32, 50 MHz Messbereich, USB-C', 'Frequenzzähler, 50 MHz, ESP32'])
    ok(tp(t).has('veryfast') && sg(t).rec.includes('hint:prescaler'), `Messbereich im Glied oder beim Zähler: „${t}" (${[...tp(t)].join(' ')})`)
  // suggest#2-generator-sensor-subject: die Quelle, die gemessen wird, „erzeugt" ein Signal – das ist kein Generator
  for (const t of ['Drehzahlmessung mit ESP32, ein Hallsensor erzeugt ein Signal pro Umdrehung, 12 V', 'Frequenzzähler mit ESP32, der Sensor erzeugt eine Frequenz proportional zur Feuchte, USB-C',
    'Impulszähler: der Geber erzeugt ein Rechtecksignal', 'Frequenzzähler mit hoher Frequenzgenauigkeit, ESP32, USB-C']) {
    const s = sg(t)
    ok(!tp(t).has('generator') && !s.all.includes('hint:generator') && s.all.includes('preamp') && s.all.includes('hint:tcxo'), `kein Generator: „${t}"`)
  }
  for (const t of ['Ein Testsignal soll erzeugt werden, Frequenzzähler, ESP32', 'Frequenzzähler mit Signalerzeugung, ESP32', 'Frequenzzähler mit ESP32, Testsignal erzeugen kann, USB-C', 'ESP32 erzeugt ein Taktsignal, USB-C'])
    ok(tp(t).has('generator') && sg(t).rec.includes('hint:generator'), `Generator gewünscht: „${t}"`)
  // Generator im Kompositum (wie vor Runde 1): Sinus-, Puls-, Rechteckgenerator – nur erzeugen, keine Zähler-Hinweise
  for (const t of ['Sinusgenerator mit ESP32, USB-C', 'Pulsgenerator mit ESP32 und SMA-Ausgang, USB-C', 'Impulsgenerator 1 Hz bis 1 MHz, ESP32', 'ESP32 mit Taktausgang 10 MHz für ein anderes Gerät, USB-C']) {
    const s = sg(t)
    ok(tp(t).has('generator') && s.rec.includes('hint:generator') && !s.all.includes('preamp') && !s.all.includes('hint:tcxo'), `Signalgenerator: „${t}" (${[...tp(t)].join(' ')})`)
  }
}

// ---------- Prüfbefunde Runde 4: Zahl allein im Glied, Funk des Geräts, Wort fürs Messen, Gerät als Subjekt ----------
{
  const clean = (t: string): Requirements => { const r = req(t); return { ...r, extras: (r.extras ?? []).filter(e => !['signal', 'preamp', 'sma', 'button'].includes(e)) } }
  // mit und ohne die Ergänzungen, die der Parser selbst erkennt
  const both = (t: string) => [clean(t), req(t)].map(r => { const l = suggest(r, t).list; return { x: topics(r, t), all: l.map(s => s.id), rec: l.filter(s => s.recommended).map(s => s.id), l } })
  // suggest#1-mcu-list-regress: „NN MHz" allein im Glied gehört zur genannten Messaufgabe ohne eigene Frequenz – nicht zum
  // Controller oder zum Funk/PWM-Wort links daneben, außer die Zahl passt dazu (Takt des ESP32, Funkband)
  for (const [t, hf] of [['Frequenzzähler, ESP32, 50 MHz, USB-C', false], ['Frequenzzähler, ESP32-S3, 100 MHz, USB-C', true], ['Frequenzzähler, ESP32-S3, 100 MHz, USB-C, SMA', true],
    ['Frequenzzähler mit Display, ESP32, 100 MHz', true], ['Frequenzzähler, WLAN, 50 MHz, USB-C', false], ['Frequenzzähler, Bluetooth, 100 MHz', true], ['Frequenzzähler, PWM-Ausgang, 50 MHz', false],
    ['Frequenzzähler; ESP32; 50 MHz', false], ['Frequenzzähler, ESP32, bis 50 MHz', false], ['ESP32, Frequenzzähler, 50 MHz', false]] as [string, boolean][])
    for (const s of both(t)) {
      const pre = s.l.find(q => q.id === 'preamp')
      ok(s.x.has('veryfast') && s.x.has('hf') === hf && s.rec.includes('hint:prescaler') && !!pre && !pre.recommended && /LNA/.test(pre.why) && s.rec.includes('sma') === hf, `Zahl allein im Glied gehört zum Zähler: „${t}" schnell${hf ? ', HF' : ''}, Vorteiler empfohlen, Vorverstärker mit LNA-Hinweis (${[...s.x].join(' ')})`)
    }
  for (const t of ['Frequenzzähler, ESP32, 240 MHz, USB-C', 'Frequenzzähler, ESP32-S3, 160 MHz', 'Frequenzzähler, WLAN, 2,4 GHz, ESP32', 'Frequenzzähler, LoRa, 868 MHz', 'Frequenzzähler mit ESP32 und LoRa, 868 MHz',
    'Frequenzzähler bis 5 MHz, WLAN, 2,4 GHz', 'Frequenzzähler, TCXO, 10 MHz, ESP32', 'ESP32, 240 MHz, Eingang für Taster, USB-C', 'ESP32-S3, 240 MHz, Drehzahl messen, 12 V', 'Spannungseingang, ESP32, 240 MHz'])
    for (const s of both(t)) ok(!['fast', 'hf', 'rf'].some(k => s.x.has(k)) && !s.all.includes('hint:prescaler') && !s.rec.includes('sma'), `Zahl passt zum Takt oder Funkband daneben: „${t}" (${[...s.x].join(' ')})`)
  // suggest#1-radio-object-ble-wlan: Funkstandard im Kompositum ist das eigene Funk des Geräts (Clients, Beacons zählen)
  for (const t of ['Besucherzähler für Bluetooth-Geräte (BLE-Scanner), ESP32, USB-C', 'Personenzähler für WLAN-Clients, ESP32', 'Zähler für Bluetooth-Beacons, ESP32, USB-C',
    'Erfassung von BLE-Beacons im Raum, ESP32', 'Anwesenheitserkennung, Zählung der WLAN-Geräte im Netz, ESP32'])
    for (const s of both(t)) ok(!s.x.has('hf') && !s.x.has('rf') && !s.rec.includes('sma') && !s.all.includes('hint:lna') && !s.all.includes('hint:prescaler'), `eigenes Funk, kein HF-Messgegenstand: „${t}" (${[...s.x].join(' ')})`)
  for (const t of ['Frequenzzähler für LoRa-Signale 868 MHz', 'Erfassung von WLAN-Signalen 2,4 GHz, ESP32', 'Messung von Funksignalen 433 MHz, ESP32'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.x.has('hf') && s.rec.includes('hint:prescaler'), `Funksignal als Messgegenstand: „${t}" (${[...s.x].join(' ')})`)
  // suggest#1-radio-object-generic-head: Messwerte, Zählerstand, Verbrauch und Funkverbindungen machen den Funk nicht zum Messgegenstand
  for (const t of ['Messung des Stromverbrauchs von Funksteckdosen 433 MHz', 'Zählerstand des Gaszählers zum Funk-Gateway senden, 868 MHz, ESP32',
    'Temperaturmessung im Garten, Messwerte zum Funkempfänger im Haus, 433 MHz', 'Messwerte im Funknetz 868 MHz übertragen', 'Impulse zählen vom Funksensor 433 MHz, ESP32'])
    for (const s of both(t)) ok(!s.x.has('fast') && !s.all.includes('hint:prescaler') && !s.rec.includes('sma'), `Funkverbindung ist kein Messbereich: „${t}" (${[...s.x].join(' ')})`)
  for (const t of ['Zähler für Amateurfunk 144 MHz', 'HF-Zähler für Funkgeräte bis 500 MHz', 'Frequenzzähler zum Abgleich von Sendern auf 27 MHz', 'Frequenzzähler für Funksender bis 150 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.x.has('hf') && s.rec.includes('hint:prescaler'), `Funk als Messgegenstand eines Zählers: „${t}" (${[...s.x].join(' ')})`)
  // suggest#2-generator-device-subject: das Gerät selbst erzeugt (Relativsatz, „auch/außerdem", ohne eigenes Subjekt)
  for (const t of ['Frequenzzähler, der zusätzlich ein Testsignal erzeugt, ESP32, USB-C', 'Drehzahlmesser, der auch ein Rechtecksignal erzeugt, 12 V', 'Frequenzzähler, erzeugt außerdem einen Takt von 1 MHz, ESP32',
    'Messgerät, das Sinus und Rechteck erzeugt und Frequenzen misst', 'Frequenzzähler mit ESP32; der ESP32 erzeugt ein Testsignal'])
    for (const s of both(t)) ok(s.x.has('generator') && s.rec.includes('hint:generator') && s.x.has('count') && s.all.includes('preamp'), `Gerät erzeugt selbst: „${t}" (${[...s.x].join(' ')})`)
  // … die Quelle, die gemessen wird, erzeugt das Signal – auch als Relativsatz
  for (const t of ['Impulszähler, der Encoder erzeugt 600 Impulse pro Umdrehung', 'Drehzahlmesser für einen Lüfter, der ein Tachosignal erzeugt, 12 V', 'Frequenzzähler für einen Sensor, der eine Frequenz erzeugt',
    'Frequenzzähler für das Signal, das der Oszillator erzeugt', 'Wasserzähler mit ESP32, der Zähler erzeugt Impulse', 'Frequenzzähler, der Signalgeber erzeugt auch Impulse'])
    for (const s of both(t)) ok(!s.x.has('generator') && !s.all.includes('hint:generator'), `Quelle erzeugt, kein Generator: „${t}"`)
}

// ---------- Prüfbefunde Runde 5: Frequenz als Kopf, Funkgerät nach Frequenzkopf, Generator nur fürs Gerät, Zahl nur zur echten Aufgabe ----------
{
  const clean = (t: string): Requirements => { const r = req(t); return { ...r, extras: (r.extras ?? []).filter(e => !['signal', 'preamp', 'sma', 'button'].includes(e)) } }
  const both = (t: string) => [clean(t), req(t)].map(r => { const l = suggest(r, t).list; return { x: topics(r, t), all: l.map(s => s.id), rec: l.filter(s => s.recommended).map(s => s.id), l } })
  const lna = (s: ReturnType<typeof both>[number]) => { const p = s.l.find(q => q.id === 'preamp'); return !!p && !p.recommended && /LNA/.test(p.why) }
  // R1-messung-der-frequenz-von: „Messung/Messen der Frequenz von X" – das Frequenzwort zwischen Kopf und X macht X zum Messgegenstand
  for (const t of ['Messung der Frequenz von Funkgeräten 144 MHz', 'Messung der Frequenz von Sendern 433 MHz', 'Messung der Sendefrequenz von Funkgeräten 144 MHz', 'Messen der Frequenz von Amateurfunk-Sendern 144 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.x.has('hf') && s.x.has('rf') && s.rec.includes('hint:prescaler') && s.rec.includes('sma') && lna(s), `Frequenz von Funkgeräten gemessen: „${t}" (${[...s.x].join(' ')})`)
  for (const t of ['Messung der Frequenz von Quarzen 25 MHz', 'Messen der Frequenz von Quarzoszillatoren 50 MHz', 'Messung der Frequenz eines Quarzoszillators, 25 MHz, ESP32'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.rec.includes('hint:prescaler'), `Frequenz von Quarzen gemessen: „${t}" (${[...s.x].join(' ')})`)
  for (const s of both('Messung der Frequenz von Funkgeräten, 2-m-Band')) ok(s.x.has('hf') && s.x.has('rf') && s.rec.includes('sma'), `Frequenz von Funkgeräten im 2-m-Band (${[...s.x].join(' ')})`)
  // R2-standard-link-veto-ignores-frequency-head: nach einem ausdrücklichen Frequenzkopf sind auch Funkstandard- und Funkgeräte-Komposita Messgegenstand
  for (const t of ['Frequenzzähler für Funkfernbedienungen 433 MHz', 'Frequenzzähler zum Testen von Funkfernbedienungen, 433 MHz, ESP32, USB-C', 'Frequenzzähler für Funkthermometer 433 MHz',
    'Frequenzzähler für Funk-Wetterstationen 868 MHz', 'Frequenzzähler für LoRa-Sender 868 MHz', 'Frequenzzähler zur Kontrolle von WLAN-Sendern 2,4 GHz', 'Frequenzmessung von Bluetooth-Geräten 2,4 GHz',
    'Frequenzzähler für GSM-Handys 900 MHz', 'Frequenzzähler für Zigbee-Geräte 2,4 GHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.x.has('hf') && s.rec.includes('hint:prescaler') && s.rec.includes('sma') && lna(s), `Funkgerät nach Frequenzkopf gemessen: „${t}" (${[...s.x].join(' ')})`)
  for (const t of ['Frequenzzähler mit Vorteiler zum Messen von LoRa-Sendern, 868 MHz', 'Frequenzzähler zum Abgleich von Funkempfängern auf 27 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.rec.includes('hint:prescaler'), `Frequenzzähler mit Funkgerät als Gegenstand: „${t}" (${[...s.x].join(' ')})`)
  // … allgemeine Köpfe lassen das eigene Funk weiter nicht zum Messgegenstand werden
  for (const t of ['Zähler für Bluetooth-Beacons, ESP32, USB-C', 'Personenzähler für WLAN-Clients, ESP32', 'Impulse zählen vom Funksensor 433 MHz, ESP32', 'Frequenzzähler und Personenzähler für WLAN-Clients, ESP32'])
    for (const s of both(t)) ok(!s.x.has('hf') && !s.x.has('rf') && !s.rec.includes('sma') && !s.all.includes('hint:prescaler'), `allgemeiner Kopf, kein HF-Messgegenstand: „${t}" (${[...s.x].join(' ')})`)
  // G1-generator-relative-clause-on-measured-object: Relativsatz/Ellipse zum gemessenen Gegenstand oder verneint – kein Generator
  for (const t of ['Frequenzzähler für eine Schaltung, die einen Takt erzeugt', 'Frequenzzähler für ein Gerät, das ein Rechtecksignal erzeugt', 'Frequenzmesser für eine Platine, die ein Taktsignal erzeugt',
    'Zähler für Durchflussmesser, der ein Rechtecksignal erzeugt', 'Drehzahlmesser für ein Fahrrad, das pro Umdrehung ein Signal erzeugt', 'Drehzahlmessung am Lüfter, erzeugt ein Tachosignal, 12 V',
    'Drehzahlmessung am Motor; erzeugt ein Tachosignal pro Umdrehung', 'Frequenzzähler, der selbst kein Signal erzeugt, ESP32', 'Frequenzzähler, soll kein Signal erzeugen, ESP32'])
    for (const s of both(t)) ok(!s.x.has('generator') && !s.all.includes('hint:generator'), `gemessener Gegenstand erzeugt / verneint, kein Generator: „${t}"`)
  // G4-genVerb-compound-without-count: Schalt-, Licht-, Start-, Wecksignal und „Kontakt" sind keine Signalerzeugung
  for (const t of ['Garagentorsteuerung, ESP32 erzeugt das Schaltsignal', 'Ampelsteuerung mit ESP32, erzeugt die Lichtsignale', 'Bewegungsmelder, erzeugt ein Schaltsignal für das Relais, 12 V',
    'ESP32 generiert Startsignale für drei Motoren', 'Wecker mit ESP32, erzeugt ein Wecksignal', 'ESP32 erzeugt einen Kontakt für die Alarmanlage', 'ESP32 erzeugt Kontaktimpulse'])
    for (const s of both(t)) ok(!s.x.has('generator') && !s.all.includes('hint:generator'), `Steuersignal ist kein Generator: „${t}"`)
  for (const s of both('ESP32 erzeugt ein Testsignal, USB-C')) ok(s.x.has('generator') && s.rec.includes('hint:generator'), `Testsignal bleibt Generator (${[...s.x].join(' ')})`)
  // F1-free-number-generic-task-words: Eingang/Signal/Puls allein sind keine Frequenzaufgabe für eine Zahl allein im Glied
  for (const t of ['ESP32-H2, 96 MHz, Zigbee, Eingang für Taster', 'Mikrocontroller, 50 MHz, Eingang für Taster, USB-C', 'ESP32-P4, 400 MHz, Eingang für Taster, USB-C', 'Modellbau-Empfänger, Funk, 35 MHz, Signal für Servo'])
    for (const s of both(t)) ok(!['fast', 'veryfast', 'freq'].some(k => s.x.has(k)) && !s.all.includes('hint:prescaler') && !s.rec.includes('sma') && !s.rec.includes('signal'), `keine Frequenzaufgabe, kein Messbereich: „${t}" (${[...s.x].join(' ')})`)
  for (const s of both('Frequenzzähler, ESP32-H2, 96 MHz')) ok(!s.x.has('fast') && !s.all.includes('hint:prescaler'), `96 MHz ist Takt des ESP32-H2 (${[...s.x].join(' ')})`)
}

// ---------- Prüfbefunde Runde 6: Quarz und Funkgerät mit eigenem Band nach allgemeinem Wort fürs Messen ----------
{
  const clean = (t: string): Requirements => { const r = req(t); return { ...r, extras: (r.extras ?? []).filter(e => !['signal', 'preamp', 'sma', 'button'].includes(e)) } }
  const both = (t: string) => [clean(t), req(t)].map(r => { const l = suggest(r, t).list; return { x: topics(r, t), all: l.map(s => s.id), rec: l.filter(s => s.recommended).map(s => s.id), l } })
  // V1-timebase-generic-head: einen Quarz oder Quarzoszillator messen heißt seine Frequenz messen – auch nach Messung, Erfassung, Messgerät
  for (const t of ['Messung von Quarzoszillatoren, 25 MHz', 'Messen von Quarzoszillatoren 50 MHz', 'Erfassung von Quarzoszillatoren 50 MHz', 'Messung am Quarzoszillator, 50 MHz',
    'Taktmessung am Quarzoszillator 50 MHz', 'Messgerät für Quarze, 25 MHz', 'Prüfgerät zur Messung von Quarzen, 25 MHz, ESP32', 'Messung des Quarztakts, 25 MHz',
    'Messung von Quarzen bis 50 MHz', 'Quarze messen, 25 MHz'])
    for (const s of both(t)) ok(s.x.has('freq') && s.x.has('veryfast') && s.rec.includes('hint:prescaler') && s.rec.includes('signal'), `Quarz nach allgemeinem Wort fürs Messen gemessen: „${t}" (${[...s.x].join(' ')})`)
  for (const s of both('Messung des Quarztakts, 8 MHz')) ok(s.x.has('freq') && !s.x.has('fast') && s.rec.includes('signal') && !s.all.includes('hint:prescaler'), `Quarztakt 8 MHz: Frequenzeingang ohne Vorteiler (${[...s.x].join(' ')})`)
  for (const s of both('Messgerät für Quarze, 25 MHz')) ok(s.rec.includes('sma'), `Messgerät für Quarze: SMA empfohlen (${s.rec.join(' ')})`)
  // … Funkgerät mit einem Band dieses Geräts im eigenen Aufzählungsglied: die Bandangabe zeigt die Frequenzaufgabe
  for (const t of ['Messung von Funkgeräten 144 MHz', 'Messung von CB-Funkgeräten 27 MHz', 'Erfassung von Funksendern 433 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.x.has('hf') && s.x.has('rf') && s.rec.includes('sma') && s.rec.includes('hint:prescaler'), `Funkgerät mit eigenem Band gemessen: „${t}" (${[...s.x].join(' ')})`)
  // … weiter kein Messgegenstand: eigener Quarz, eigenes Funk, andere Messgröße, Funkverbindung, Zahl im anderen Glied oder kein Band
  for (const t of ['ESP32 mit 32,768-kHz-Quarz für die RTC, USB-C', 'Messung des Stromverbrauchs von Funksteckdosen 433 MHz', 'Zähler für Bluetooth-Beacons, ESP32, USB-C',
    'Personenzähler für WLAN-Clients, ESP32', 'Impulse zählen vom Funksensor 433 MHz, ESP32', 'ESP32 mit Quarz 40 MHz, Spannung messen', 'Temperaturmessung, ESP32 mit 40-MHz-Quarz',
    'Messung der Temperatur des Quarzes, 25 MHz', 'Messung des Stromverbrauchs von Funkgeräten 144 MHz', 'Messung von Funkgeräten, ESP32, 240 MHz', 'Messung von Sendern 50 MHz',
    'Erfassung von Funksensoren 433 MHz', 'Messung am Referenzeingang 10 MHz'])
    for (const s of both(t)) ok(!s.x.has('fast') && !s.x.has('hf') && !s.all.includes('hint:prescaler') && !s.rec.includes('sma'), `kein Messgegenstand nach allgemeinem Wort fürs Messen: „${t}" (${[...s.x].join(' ')})`)
}

// ---------- Prüfbefunde Runde 7: andere Messgröße nach allgemeinem Kopf, Band im nächsten Glied ----------
{
  const clean = (t: string): Requirements => { const r = req(t); return { ...r, extras: (r.extras ?? []).filter(e => !['signal', 'preamp', 'sma', 'button'].includes(e)) } }
  const both = (t: string) => [clean(t), req(t)].map(r => { const l = suggest(r, t).list; return { x: topics(r, t), all: l.map(s => s.id), rec: l.filter(s => s.recommended).map(s => s.id), l } })
  // B-suggest-V2-generic-head-other-quantity: eine andere Messgröße zwischen allgemeinem Kopf und Gegenstand oder vorn im Kopf ist das Gemessene
  for (const t of ['Messung der Sendeleistung von Funkgeräten 144 MHz', 'Messung der Leistungsaufnahme von Funkgeräten 144 MHz', 'Messung der Akkuladung von Funkgeräten 144 MHz',
    'Messung der Reichweite von Funksendern 433 MHz', 'Reichweitenmessung von Funksendern 433 MHz', 'Messung der Feldstärke von Sendern 433 MHz', 'Messung des Pegels von Sendern 433 MHz',
    'Messung der Güte von Quarzen, 25 MHz', 'Messung des ESR von Quarzen, 25 MHz', 'Messung der Lastkapazität von Quarzen 25 MHz', 'Messung der Ausgangsleistung von Quarzoszillatoren 25 MHz'])
    for (const s of both(t)) ok(!s.x.has('fast') && !s.x.has('hf') && !s.all.includes('hint:prescaler') && !s.rec.includes('sma'), `andere Messgröße, keine Frequenzaufgabe: „${t}" (${[...s.x].join(' ')})`)
  // Takt, Impulse, Periodendauer, Toleranz sind Frequenzgrößen; Testen, Anzeige, Kalibrierung sind Tätigkeiten, keine Messgröße
  for (const t of ['Messung des Takts von Quarzoszillatoren 25 MHz', 'Messung des Takts von Quarzen, 25 MHz', 'Erfassung des Takts von Quarzoszillatoren 25 MHz',
    'Zählung der Impulse von Quarzoszillatoren 25 MHz', 'Messung der Pulse von Quarzoszillatoren 25 MHz', 'Messung der Periodendauer von Quarzoszillatoren 25 MHz',
    'Gerät zum Messen und Testen von Quarzen 25 MHz', 'Messung und Anzeige von Quarzen 25 MHz', 'Messgerät zum Testen von Quarzen 25 MHz',
    'Messgerät zur Prüfung von Quarzen 25 MHz', 'Messgerät zur Kontrolle von Quarzen 25 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.all.includes('hint:prescaler'), `Quarzfrequenz gemessen: „${t}" (${[...s.x].join(' ')})`)
  for (const s of both('Messung und Kalibrierung von Funkgeräten 144 MHz')) ok(s.x.has('veryfast') && s.x.has('hf') && s.all.includes('hint:prescaler'), `Funkgeräte kalibrieren (${[...s.x].join(' ')})`)
  for (const s of both('Messung am Quarz 16 MHz eines Arduino')) ok(s.x.has('freq') && s.rec.includes('signal'), `Quarz am Arduino gemessen (${[...s.x].join(' ')})`)
  for (const t of ['Messung der Frequenz von Funkgeräten 144 MHz', 'HF-Messung von Funkgeräten 144 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.x.has('hf') && s.rec.includes('hint:prescaler') && s.rec.includes('sma'), `Frequenz von Funkgeräten: „${t}" (${[...s.x].join(' ')})`)
  for (const t of ['Messung der Frequenz von Quarzen, 25 MHz', 'Messung der Quarze, 25 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.rec.includes('hint:prescaler'), `Frequenz von Quarzen: „${t}" (${[...s.x].join(' ')})`)
  // B-suggest-V3-radio-band-next-item: Band allein im Glied direkt hinter dem Funkgerät gehört dazu – nicht hinter einem anderen Glied
  for (const t of ['Messung von Funkgeräten, 144 MHz', 'Messung von CB-Funkgeräten, 27 MHz', 'Messgerät für Funkgeräte, 144 MHz', 'Messung von Funksendern, 433 MHz'])
    for (const s of both(t)) ok(s.x.has('veryfast') && s.x.has('hf') && s.x.has('rf') && s.rec.includes('sma') && s.rec.includes('hint:prescaler'), `Band im nächsten Glied: „${t}" (${[...s.x].join(' ')})`)
  for (const t of ['Messung von Funkgeräten, ESP32, 240 MHz', 'Messung der Sendeleistung von Funkgeräten, 144 MHz'])
    for (const s of both(t)) ok(!s.x.has('fast') && !s.x.has('hf') && !s.all.includes('hint:prescaler') && !s.rec.includes('sma'), `Band nicht beim Funkgerät / andere Messgröße: „${t}" (${[...s.x].join(' ')})`)
}

// ---------- Nachträge nach dem Ende ----------
{
  const base = req('ESP32 Steuerung 24 V mit 2 Relais und 2 Status-LEDs')
  const d = (n: string) => diffRequirements(base, reviseRequirements(base, n))
  ok(d('noch zwei Taster').join() === '+ 2 Taster', '„noch zwei Taster" → + 2 Taster')
  ok(d('noch eine LED').join() === 'Status-LEDs: 2 → 3', '„noch eine LED" zählt dazu')
  ok(d('ohne Status-LED').join() === '− Status-LEDs', '„ohne Status-LED" nimmt weg')
  ok(d('doch 12 V').join() === 'Versorgung: Netzteil 24 V → Netzteil 12 V', '„doch 12 V" ändert die Versorgung')
  ok(d('statt 24 V lieber USB-C').join() === 'Versorgung: Netzteil 24 V → USB-C 5 V', '„statt 24 V lieber USB-C"')
  ok(d('mit CAN-Bus bitte, Relais brauch ich doch nicht').join() === '+ CAN-Bus,− Lastausgänge', 'mehrere Teilsätze: CAN dazu, Relais weg')
  ok(d('noch 2 Relais und einen Eingangsschutz').sort().join() === ['+ Eingangsschutz', 'Lastausgänge: 2 → 4'].sort().join(), '„noch 2 Relais und einen Eingangsschutz"')
  ok(d('mach das hübscher').length === 0, 'nichts Erkennbares → keine Änderung')
  ok(d('ohne Funk').length === 0 && reviseRequirements(base, 'ohne Funk').mcu === 'esp32s3', '„ohne Funk" nimmt den Mikrocontroller nicht weg')
  ok(reviseRequirements(base, 'ohne Mikrocontroller').mcu === 'none', '„ohne Mikrocontroller" nimmt ihn weg')
  const sig = { ...base, extras: ['signal', 'preamp', 'sma'] } as Requirements
  ok(!reviseRequirements(sig, 'ohne Signaleingang').extras, 'Signaleingang weg: Vorverstärker und SMA gehen mit')
  ok(parseRequirements('Füge einen Taster hinzu').req.extras?.includes('button') === true, '„einen Taster" wird erkannt (EN-Taster-Filter frisst ihn nicht mehr)')
  ok(!parseRequirements('ESP32 mit EN-Taster und Reset-Taster').req.extras?.includes('button'), 'EN-/Reset-Taster bleiben Teil des Moduls')
}

// ---------- Änderungswunsch oder Frage? (Chat) ----------
{
  const yes = ['noch eine LED bitte', 'Füge einen Taster hinzu', 'ohne Status-LED', 'mach noch einen Eingangsschutz dazu', 'doch lieber 12 V']
  const no = ['warum ist die LED rot?', 'wie funktioniert der Verpolschutz', 'mach die Leiterbahnen breiter', 'Was kostet ein Taster?', 'erklär mir den CAN-Bus']
  for (const t of yes) ok(looksLikeChange(t), `Änderung erkannt: „${t}"`)
  for (const t of no) ok(!looksLikeChange(t), `keine Entwurfsänderung: „${t}"`)
}

// ---------- GPIO: Ergänzungen zählen mit ----------
{
  const r = req('ESP32 an 24 V mit 8 Eingängen für Endschalter, 4 Tastern, Spannung messen und Frequenzeingang')
  const p = planDesign(r)
  const want = (r.counts.input ?? 0) + (r.counts.button ?? 0) + 2
  ok(p.gpio.length >= want && p.gpio.length <= SAFE_GPIO.length, `GPIO: ${p.gpio.length} belegt (mindestens ${want} für Eingänge, Taster, Messung, Frequenz)`)
  const adc = p.gpio.find(g => /SENSE/.test(g.signal))
  ok(!!adc && /^IO([1-9]|10)$/.test(adc.pin), `Spannungsmessung an einem ADC1-Pin (${adc?.pin})`)
  const many = planDesign({ ...r, counts: { ...r.counts, led: 8 }, features: [...r.features, 'led', 'can', 'i2c'] })
  ok(many.blocking?.some(b => /GPIO/.test(b)) || many.gpio.length <= SAFE_GPIO.length, 'zu viele Signale: Plan hält an statt doppelt zu belegen')
}

// ---------- Stückliste mit Preisen ----------
{
  ok(tierPrice([{ qty: 1, price: 0.1 }, { qty: 100, price: 0.05 }, { qty: 1000, price: 0.02 }], 250)!.unit === 0.05, 'Staffel: 250 Stück → Preis ab 100')
  ok(tierPrice([{ qty: 20, price: 0.1 }], 5)!.unit === 0.1, 'unter der kleinsten Staffel: kleinste Staffel')
  ok(tierPrice([], 5) === undefined, 'ohne Staffel kein Preis')
  const lines = [
    { value: '10k', refs: ['R1', 'R2', 'R3'], footprint: 'R_0603', lcsc: 'C25804' },
    { value: 'X', refs: ['U1'], footprint: 'SOIC-8', lcsc: 'C999' },
    { value: 'Y', refs: ['U2'], footprint: 'SOIC-8', lcsc: '' },
    { value: 'Z', refs: ['U3', 'U4'], footprint: 'QFN', lcsc: 'C777' }
  ]
  const src = (c: string) => c === 'C25804' ? { prices: [{ qty: 1, price: 0.01 }, { qty: 100, price: 0.002 }], jlc: 'basic' as const, stock: 1e6, from: 'sortiment' as const }
    : c === 'C777' ? { prices: [{ qty: 1, price: 1.5 }], jlc: 'extended' as const, stock: 3, from: 'online' as const } : undefined
  const b = priceBom(lines, 5, src)
  const r = b.lines[0], z = b.lines[3]
  ok(r.perBoard === 3 && r.order === 15 && r.unit === 0.01 && r.lineBoard === 0.03 && r.lineOrder === 0.15, `Position: 3 je Platine, 15 bestellt, Stückpreis 0,01 → 0,03 je Platine, 0,15 gesamt`)
  ok(b.perBoard === 0.03 + 3 && b.order === 0.15 + 15, `Summen je Platine (${b.perBoard}) und Bestellung (${b.order})`)
  ok(b.priced === 2 && b.unpriced === 1 && b.noCode === 1 && b.extended === 1 && b.extendedFee === 3, 'Zählungen: mit Preis, ohne Preis, ohne Nummer, Extended mit Rüstgebühr')
  ok(z.stock === 3 && b.short === 1, 'zu wenig Lagerbestand erkannt')
  ok(priceBom(lines, 200, src).lines[0].unit === 0.002, 'mehr Platinen → günstigere Staffel')
}

// ---------- jede Ergänzung mit der echten Bibliothek gebaut ----------
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
if (!existsSync(join(lib, 'index', 'symbols.json'))) console.log('  (Bibliothek nicht gefunden – Bau übersprungen)')
else {
  process.env.BOARDLAB_LIB = lib
  const { Session } = await import('../src/mcp/session')
  const cases: [string, Requirements][] = [
    ['alle Ergänzungen an 24 V mit CAN und RS-485', { ...defaultRequirements('alle'), name: 'Alle', power: { source: 'dc', vMin: 21.6, vMax: 26.4 }, rails: [3.3], mcu: 'esp32s3', features: ['can', 'rs485', 'led'], counts: { led: 1, load: 0, motor: 0, input: 4, button: 2 }, extras: ['protect', 'vsense', 'pwrled', 'button', 'signal', 'preamp', 'sma', 'inputs', 'busprotect'] }],
    ['12-V-Eingänge, Signaleingang ohne Vorverstärker', { ...defaultRequirements('12'), name: 'Zwoelf', power: { source: 'dc', vMin: 10.8, vMax: 13.2 }, rails: [3.3], mcu: 'esp32s3', features: [], counts: { led: 0, load: 0, motor: 0, input: 2 }, extras: ['protect', 'signal', 'inputs'] }],
    ['Akku mit Spannungsmessung', { ...defaultRequirements('akku'), name: 'Akku', power: { source: 'battery', vMin: 3, vMax: 4.2 }, rails: [3.3], mcu: 'esp32s3', features: ['lipo'], counts: { led: 0, load: 0, motor: 0 }, extras: ['vsense'] }]
  ]
  for (const [title, r] of cases) {
    const s = new Session()
    try {
      const plan = planDesign(r)
      ok(!plan.blocking?.length, `${title}: Plan ohne Sperre${plan.blocking?.length ? ' – ' + plan.blocking.join(' | ') : ''}`)
      const out = s.buildDesign({ text: '', requirements: r, route: false })
      const bl = plan.blocks.map(b => b.block.id)
      ok(bl.filter(i => i === 'esp32s3').length === 1 && bl.filter(i => i === 'protect').length === (r.extras?.includes('protect') ? 1 : 0), `${title}: genau ein ESP32${r.extras?.includes('protect') ? ' und ein Eingangsschutz' : ''}`)
      ok(!out.schematic_warnings.some(w => /nicht gefunden|unbekannt|fehlt/i.test(w)), `${title}: gebaut, ${out.parts} Bauteile, keine fehlenden Pins (${out.schematic_warnings.length} Hinweise)`)
      const net = s.board!.nets
      for (const e of r.extras ?? []) {
        const need: Record<string, string[]> = { protect: ['VIN_EXT', 'VIN_RAW'], vsense: [r.power.source === 'battery' ? 'VBAT_SENSE' : 'VIN_SENSE'], signal: ['FREQ_IN'], preamp: ['AMP_OUT'], inputs: ['DI1', 'DI_COM'], busprotect: r.features.includes('can') ? ['CANH', 'CANL'] : [], button: ['BTN1'], pwrled: [], sma: ['SIG_IN'] }
        const miss = (need[e] ?? []).filter(n => !net.some(x => x === n || x.endsWith('/' + n)))
        ok(!miss.length, `${title}: ${e} verdrahtet${miss.length ? ' – fehlt ' + miss.join(', ') : ''}`)
      }
    } catch (e) { ok(false, `${title}: ${(e as Error).message}`) }
  }
  // suggest#8 / flow#2: MCP suggest_design mit pick behält ausdrücklich Gewünschtes, weg kommt es nur über drop
  {
    type Out = { requirements: Requirements; picked: string[]; added: string[]; removed: string[] }
    const s = new Session(), t = 'ESP32 an 24 V mit Eingangsschutz und 2 Relais'
    const plan = s.planDesign({ text: t, detail: true }) as unknown as { suggestions: { id: string }[]; asked_extras: string[] }
    ok(!plan.suggestions.some(x => x.id === 'protect') && plan.asked_extras.includes('protect'), 'plan_design: Eingangsschutz als schon gewünscht gemeldet (nicht unter den neuen Vorschlägen)')
    const o1 = s.suggestDesign({ text: t, pick: ['vsense'] }) as unknown as Out
    ok(!!o1.requirements.extras?.includes('protect') && o1.requirements.extras.includes('vsense') && !o1.removed.length, `suggest_design pick=[vsense]: Eingangsschutz bleibt (${o1.requirements.extras?.join(' ')})`)
    const o2 = s.suggestDesign({ requirements: o1.requirements, pick: ['pwrled'] }) as unknown as Out
    ok(['protect', 'vsense', 'pwrled'].every(x => o2.requirements.extras?.includes(x as never)), `requirements zurückgegeben, nur Neues gewählt: nichts geht verloren (${o2.requirements.extras?.join(' ')})`)
    const o3 = s.suggestDesign({ text: t, drop: ['protect'] }) as unknown as Out
    ok(!o3.requirements.extras?.includes('protect') && o3.removed.some(x => x.startsWith('protect')), 'drop=[protect]: gewünschter Eingangsschutz lässt sich ausdrücklich abwählen und wird gemeldet')
    const f = 'Frequenzzähler mit ESP32 und USB-C'
    const o4 = s.suggestDesign({ text: f, pick: ['sma'] }) as unknown as Out
    ok(!!o4.requirements.extras?.includes('signal') && o4.picked.includes('signal'), 'pick=[sma]: Signaleingang kommt als Voraussetzung mit')
    // plan_design → build_design ohne suggest_design: steht der einfache Vorverstärker nur wegen „LNA" bei 1 GHz in den
    // Anforderungen, meldet plan_design ihn als fraglich (statt ihn still bauen zu lassen)
    type PlanOut = { requirements: Requirements; questioned_extras?: { id: string }[]; next: string }
    const lt = 'Frequenzzähler bis 1 GHz mit LNA, ESP32, USB-C', lr = req(lt)
    const lna = s.planDesign({ text: lt, requirements: { ...lr, extras: [...new Set([...(lr.extras ?? []), 'signal', 'preamp'])] } }) as unknown as PlanOut
    ok(!!lna.requirements.extras?.includes('preamp') && !!lna.questioned_extras?.some(q => q.id === 'preamp') && /questioned_extras/.test(lna.next), 'plan_design: Vorverstärker (MMBT3904) bei „LNA" und 1 GHz in den Anforderungen → als fraglich gemeldet')
    const lp = s.planDesign({ text: lt }) as unknown as PlanOut
    ok(!lp.requirements.extras?.includes('preamp') || !!lp.questioned_extras?.some(q => q.id === 'preamp'), `plan_design aus dem Text: kein still gebauter Vorverstärker bei 1 GHz (${lp.requirements.extras?.join(' ') ?? '–'})`)
    ok(!(s.planDesign({ text: t }) as unknown as { questioned_extras?: unknown }).questioned_extras, 'plan_design: ausdrücklich Gewünschtes ist nicht fraglich')
    // mcp-questioned-after-pick: hat der Nutzer den Vorverstärker in suggest_design gewählt, fragt plan_design nicht erneut
    const s2 = new Session(), picked = s2.suggestDesign({ text: lt, pick: ['preamp'] }) as unknown as Out
    ok(!!picked.requirements.extras?.includes('preamp'), `suggest_design pick=[preamp] bei „LNA" und 1 GHz: Vorverstärker übernommen (${picked.requirements.extras?.join(' ')})`)
    const after = s2.planDesign({ requirements: picked.requirements }) as unknown as PlanOut
    ok(!after.questioned_extras && !/questioned_extras/.test(after.next), 'plan_design nur mit den requirements aus suggest_design: gewählter Vorverstärker nicht fraglich')
    const afterT = s2.planDesign({ text: lt, requirements: picked.requirements }) as unknown as PlanOut
    ok(!afterT.questioned_extras?.some(q => q.id === 'preamp'), 'plan_design mit text und den gewählten requirements: gewählter Vorverstärker nicht fraglich')
    ok(!!(new Session().planDesign({ requirements: picked.requirements }) as unknown as PlanOut).requirements.extras?.includes('preamp'), 'plan_design mit requirements allein (neue Sitzung): Anforderungen bleiben, wie gewählt')
    const s3 = new Session(), redo = s3.suggestDesign({ text: lt, pick: ['preamp'] }) as unknown as Out
    s3.suggestDesign({ text: lt, drop: ['preamp'] })
    ok(!!(s3.planDesign({ text: lt, requirements: redo.requirements }) as unknown as PlanOut).questioned_extras?.some(q => q.id === 'preamp'), 'wieder abgewählt (drop): plan_design mit text meldet den Vorverstärker erneut als fraglich')
  }
}

console.log(fails ? `\n${fails} FEHLER` : '\nVorschläge: alles in Ordnung')
process.exit(fails ? 1 : 0)
