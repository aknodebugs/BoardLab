// Wünsche über den Baukasten hinaus: Aufteilung statt Sackgasse, und nichts versprechen, was nicht geht
import { Session } from '../src/mcp/session'
import { divide } from '../src/core/design/division'
import { handFor } from '../src/core/design/questions'
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
type D = { built?: string[]; add: { what: string; how: string }[]; clarify: string[]; not_possible: { what: string; why: string }[]; steps: string }
const plan = (text: string, more: object = {}) => new Session().planDesign({ text, ...more }) as unknown as { blocking: string[]; division?: D; buildable: boolean }
const six = plan('Steuerung mit ESP32, 24 V Eingang, Ethernet, CAN und 6 Lagen'), eight = plan('FPGA-Board mit HDMI-Ausgang und 8 Lagen, 12 V Eingang'), small = plan('Kleine Platine mit ESP32-C3 an USB-C', { approval: 'decide' })
ok(!!six.division && six.division.add.some(a => /Ethernet/.test(a.what)) && six.division.add.some(a => a.what === '6 Lagen' && /set_layers mit count 6/.test(a.how)) && !six.division.not_possible.length, 'Ethernet und 6 Lagen: Weg genannt')
ok(six.division!.built === undefined && /Zuerst die offenen Fragen/.test(six.division!.steps), 'solange Fragen offen sind, steht keine Bausteinliste da')
ok(!!eight.division?.not_possible.some(n => n.what === '8 Lagen' && /höchstens 6/.test(n.why)) && !eight.division.add.some(a => /8 Lagen/.test(a.what)) && eight.division.clarify.some(c => /HDMI/.test(c)), '8 Lagen gehen nicht, HDMI ist zu klären')
ok(!eight.buildable && small.division === undefined, 'die Sperre bleibt; ohne Lücke keine Aufteilung')
const d = divide({ blocks: [{ block: { title: 'Regler' } }, { block: { title: 'Regler' } }] } as never, [{ what: 'X', how: 'Teil suchen' }])!; ok(d.built!.join() === '2 × Regler' && /niemand außer dir geprüft/.test(d.steps), 'Bausteine gezählt, Ergänztes gilt als ungeprüft')
ok(/set_layers mit count 1/.test(handFor('1 Lage')) && /count 6.*ungerade/.test(handFor('5 Lagen')) && !/Lagen/.test(handFor('SD-Karte')), 'andere Lagenzahlen')
const mains = plan('Platine mit ESP32-C3, schaltet 230 V Lampe direkt am Netz').division!; ok(mains.not_possible.length > 0 && !mains.add.some(a => /netz|230/i.test(a.what) || /Nicht von Hand|außerhalb/.test(a.how)) && /nicht auf der Platine nachbauen/.test(mains.steps), 'Netzspannung steht nie unter „ergänzen“')
const H = [{ what: 'Ethernet/LAN', how: 'Teil suchen' }, { what: '„HDMI“', how: 'Den Nutzer fragen, ob' }], P0 = { blocks: [] }
ok(/clarify/.test(divide(P0, H)!.steps) && /drop_missing für Ethernet\/LAN/.test(divide(P0, H)!.steps) && /entschieden, nicht noch einmal fragen/.test(divide(P0, H.slice(0, 1), { dropped: ['Ethernet/LAN'] })!.steps), 'Offenes klären, Entschiedenes nicht noch einmal fragen')
const txt = 'Steuerung mit ESP32, 24 V Eingang und Ethernet', ses = new Session(); ses.planDesign({ text: txt }); const stop = ses.planDesign({ answers: { 'exit.fehlt.Ethernet/LAN': 'So nicht bauen, Entwurf beenden (nicht baubar)' } } as never) as unknown as { division?: D }; ok(stop.division === undefined, 'Entwurf beendet: keine Aufteilung mehr')
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
