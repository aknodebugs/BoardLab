// Versorgungsnetze am Namen erkennen – für Vorschläge beim Verdrahten und für die Schaltplan-Prüfungen. Masse kommt aus
// netNames.ts. Bewusst nur am Anfang des Namens: „5V_USB" und „VDD_IO" sind Schienen, „EN_1V8" und „I2C_SCL_3V3" sind Signale.
import { isGround, netLeaf } from '../netNames'

/** Masse, auch mit langem Zusatz (GNDPOWER) */
export const isGnd = (n: string) => isGround(n) || /^[ADP]?GND/.test(netLeaf(n))
/** +5V, 3V3, 3.3V, 12V0, 5V_USB, P3V3 … */
const VOLTS = /^(?:[+-]|[PN](?=\d))?\d{1,3}(?:[.,]\d{1,2})?V\d{0,2}[AD]?(?:$|[-_ .])/
/** VCC, AVDD, VDDIO, VDD_IO, VCC3V3, VBUS_5V, VIN_RAW, +BATT … */
const NAMED = /^\+?(?:[AD]|IO)?(?:V(?:CC|DD|EE|PP|AA|DC|BUS|BATT?|SYS|MOT|MEM|USB|LOGIC)(?:IO|[AD])?(?:\d{1,3}(?:V\d{0,2})?)?|BATT?)(?:$|[_ .]|\+$)|^VIN\d{0,2}(?:$|[_ .])|^VCCIO|^VIO(?:$|[_ .])|^V\+$/
/** Zusätze, die aus dem Namen einer Schiene ein Signal machen (5V_MONITOR, VBAT_SENSE, 3V3_EN) oder einen Pin ihres Wandlers (5V_BOOT, 5V_COMP), oder einen Netzleiter (230V_L) */
const SIGNAL = /[-_ .](?:N?EN|ENABLE|ON|OFF|PG|PGOOD|GOOD|OK|N?FAULT|N?FLT|ERR|MON|MONITOR|SENSE|SNS|SENS|MEAS|MESS|ADC|DIV|FB|DET|DETECT|STAT|STATUS|CTRL|SEL|ALERT|INT|N?RST|N?RESET|BOOT|BST|SS|MODE|COMP|ILIM|PHASE|LX|FSW|RT|GATE|TH|NTC|TEMP|L[123]?|N|P|PE|AC)\d*(?=$|[-_ .])/
/** Versorgungsschiene (ohne Masse) */
export const isSupplyName = (n: string) => { const t = netLeaf(n); return (VOLTS.test(t) || NAMED.test(t)) && !SIGNAL.test(t) && !isGnd(n) }
