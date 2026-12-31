// Woher Datenblätter kommen: Adressmuster der Hersteller und Seiten, die auf das PDF nur verweisen. Jede Zeile ist belegt: Am genannten Tag
// lieferte das Muster für die Beispiele ohne Anmeldung und mit neutraler Kennung wirklich ein PDF. Neue Hersteller: eine Zeile in MAKERS.
// Lehnt eine Seite automatische Abrufe ab, wird sie nicht umgangen. Dann steht hier nur ihre Produktseite für „Im Browser öffnen“.
import { cleanUrl, type SheetPart } from './parts'

export type SheetSource = 'projekt' | 'katalog' | 'hersteller' | 'nutzer'
export const SOURCE_TEXT: Record<SheetSource, string> = { projekt: 'Adresse aus dem Projekt', katalog: 'Teilekatalog', hersteller: 'Hersteller', nutzer: 'von dir hineingezogen' }

export interface Maker {
  id: string
  name: string
  /** Herstellername, wie ihn Projekte und Kataloge schreiben („TI(德州仪器)“, „Texas Instruments“) */
  brand: RegExp
  /** Teilenummern, die auch ohne Herstellerangabe eindeutig zu ihm gehören */
  own?: RegExp
  /** Adressen für eine Teilenummer, die genaueste zuerst */
  urls?: (mpn: string) => string[]
  /** Seite für den Browser */
  page?: (mpn: string) => string
  /** Tag der Prüfung und Beispiele */
  proof: string
  /** ruft man hier automatisch ab, kommt eine Ablehnung (Tag der Prüfung) */
  refuses?: string
}

const enc = encodeURIComponent
/** Teilenummer ohne Angaben zur Verpackung hinter Leerzeichen, Komma, Schrägstrich oder Plus: „BC817-40,215“, „MAX31856MUD+T“ */
export const bare = (mpn: string) => mpn.trim().split(/[\s,/+#(]/)[0]
/**
 * Kürzer werdende Fassungen einer Bestellnummer: Gehäuse, Temperaturbereich und Verpackung stehen hinten und fehlen im Namen des Datenblatts.
 * TPS54360BDDAR → TPS54360BDDA …, TPS54360B, TPS54360. Nie kürzer als bis zur letzten Ziffer des Typs, und höchstens max Fassungen.
 */
export function shorter(mpn: string, max = 4): string[] {
  const s = bare(mpn).replace(/[-.]$/, ''), stem = stemOf(s), rest = s.slice(stem.length), out = [s]
  // Der erste Buchstabe hinter dem Typ ist oft die Ausführung (TPS54360B, LM358B), danach kommt das Gehäuse
  for (const n of [2, 1, 0]) if (rest.length > n) out.push(stem + rest.slice(0, n))
  return [...new Set(out.map(x => x.replace(/[-.]$/, '')))].filter(x => x.length >= 4).slice(0, max)
}
/** Stamm einer Teilenummer: Buchstaben und Ziffern bis zur letzten Zifferngruppe, die den Typ unterscheidet */
export function stemOf(mpn: string): string {
  const s = bare(mpn)
  for (const re of [
    /^ESP32(?:-?[SCHP]\d+)?(?:-(?:WROOM|WROVER|MINI|PICO|SOLO)(?:-\d+[A-Z]*)?)?/i,
    /^(?:STM32|STM8|GD32|AT32|CH32|HC32|APM32|N32)[A-Z]{1,2}\d{2,3}/i,
    /^(?:SN|CD|MC|NC|M|DM)?(?:74|54)[A-Z]{1,5}\d[A-Z]\d{2,4}/i, /^(?:SN|CD|MC|DM|M)?(?:74|54)[A-Z]{0,5}\d{2,5}/i, /^NC7[A-Z]{1,3}\d{2,3}/i,
    /^\d[NS][A-Z]{0,2}\d{3,4}/i, /^PIC\d{2}[A-Z]{1,2}\d{2,5}[A-Z]?\d*/i, /^AT(?:MEGA|TINY)\d+/i, /^(?:W25|GD25|MX25|IS25|AT24|M24|AT25|24|25)[A-Z]{1,3}\d+/i
  ]) { const m = s.match(re); if (m) return m[0] }
  const m = s.match(/^[A-Z]*\d+(?:[A-Z]{1,2}\d{2,})?/i)
  if (!m) return s
  // Ein zweiter Zifferntrakt gehört zum Typ, solange der erste kurz ist (W25Q128, AO3400, SRP1265, BSC028N06)
  if ((m[0].match(/\d/g)?.length ?? 0) >= 3) { const one = s.match(/^[A-Z]*\d+/i)![0]; if ((one.match(/\d/g)?.length ?? 0) >= 4) return one }
  return m[0]
}

/** Datenblätter mit fester Adresse, deren Name sich nicht aus der Teilenummer ergibt */
const FIXED: { re: RegExp; url: string }[] = [
  { re: /^RP2040/i, url: 'https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf' },
  { re: /^RP2350/i, url: 'https://datasheets.raspberrypi.com/rp2350/rp2350-datasheet.pdf' },
  { re: /^ESP32-S3-WROOM-1/i, url: 'https://documentation.espressif.com/esp32-s3-wroom-1_wroom-1u_datasheet_en.pdf' },
  { re: /^ESP32-S3-MINI-1/i, url: 'https://documentation.espressif.com/esp32-s3-mini-1_mini-1u_datasheet_en.pdf' },
  { re: /^ESP32-C3-WROOM-02/i, url: 'https://documentation.espressif.com/esp32-c3-wroom-02_datasheet_en.pdf' },
  { re: /^ESP32-C3-MINI-1/i, url: 'https://documentation.espressif.com/esp32-c3-mini-1_datasheet_en.pdf' },
  { re: /^ESP32-C6-WROOM-1/i, url: 'https://documentation.espressif.com/esp32-c6-wroom-1_wroom-1u_datasheet_en.pdf' },
  { re: /^ESP32-C6-MINI-1/i, url: 'https://documentation.espressif.com/esp32-c6-mini-1_mini-1u_datasheet_en.pdf' },
  { re: /^ESP32-WROOM-32E|^ESP32-WROOM-32UE/i, url: 'https://documentation.espressif.com/esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf' },
  { re: /^ESP32-WROVER-E|^ESP32-WROVER-IE/i, url: 'https://documentation.espressif.com/esp32-wrover-e_esp32-wrover-ie_datasheet_en.pdf' },
  { re: /^ESP32-S2-MINI-1/i, url: 'https://documentation.espressif.com/esp32-s2-mini-1_esp32-s2-mini-1u_datasheet_en.pdf' },
  { re: /^ESP32-S3(?![-A-Z]*(?:WROOM|MINI))/i, url: 'https://documentation.espressif.com/esp32-s3_datasheet_en.pdf' },
  { re: /^ESP32-C3(?!-(?:WROOM|MINI))/i, url: 'https://documentation.espressif.com/esp32-c3_datasheet_en.pdf' },
  { re: /^ESP32-C6(?!-(?:WROOM|MINI))/i, url: 'https://documentation.espressif.com/esp32-c6_datasheet_en.pdf' },
  { re: /^ESP32-(?:D0WD|U4WDH|PICO-D4)/i, url: 'https://documentation.espressif.com/esp32_datasheet_en.pdf' },
  { re: /^BME280/i, url: 'https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bme280-ds002.pdf' },
  { re: /^BMP280/i, url: 'https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bmp280-ds001.pdf' },
  { re: /^ES1[A-D]$/i, url: 'https://www.vishay.com/docs/88586/es1.pdf' },
  { re: /^1N400[1-7]$/i, url: 'https://www.vishay.com/docs/88503/1n4001.pdf' }
]

export const MAKERS: Maker[] = [
  { id: 'ti', name: 'Texas Instruments', brand: /texas\s*instr|^ti\b|^ti[(（]|德州/i, own: /^(TPS|TLV|LMR|LMV|INA|OPA|SN74|SN65|SN75|TXS|TXB|ISO7|BQ2|DRV8|TPA\d|CSD\d|TMP\d|ADS1|UCC2|PCM5|TAS5)/i, urls: m => shorter(m).map(x => `https://www.ti.com/lit/gpn/${enc(x.toLowerCase())}`), page: m => `https://www.ti.com/product/${enc(stemOf(m).toUpperCase())}`, proof: '31.12.2026: tps54360b, lm358, csd19536ktt' },
  { id: 'st', name: 'STMicroelectronics', brand: /stmicro|^st\b|^st[(（](?!semtech)|意法/i, own: /^(STM32|STM8|VIPER|STP\d|STD\d|STTH|LSM|LIS\d|VL53)/i, urls: m => stUrls(m), page: m => `https://www.st.com/en/search.html#q=${enc(bare(m))}-t=products`, proof: '31.12.2026: stm32g431cb, l78, smbj24a, tl072' },
  { id: 'onsemi', name: 'onsemi', brand: /on\s*semi|onsemi|fairchild|安森美/i, own: /^(NCP|NCV|FDMS|FDS\d|FQP|NTMFS|FAN\d|MBR0520|MUN\d|NUP\d)/i, urls: m => shorter(m).map(x => `https://www.onsemi.com/pdf/datasheet/${enc(x.toLowerCase())}-d.pdf`), page: m => `https://www.onsemi.com/products/search?q=${enc(bare(m))}`, proof: '31.12.2026: lm317, ncp1117, fdms86181, bss138l' },
  { id: 'diodes', name: 'Diodes Incorporated', brand: /diodes\s*inc|^diodes\b|zetex|美台/i, own: /^(DMG|DMN|DMP|DMT|AP2112|AP6\d{3}|FZT|FMMT|SBR\d)/i, urls: m => shorter(m).map(x => `https://www.diodes.com/assets/Datasheets/${enc(x.toUpperCase())}.pdf`), page: m => `https://www.diodes.com/search/?q=${enc(bare(m))}`, proof: '31.12.2026: AP2112, DMG2305UX, BAV99, FZT951' },
  { id: 'aos', name: 'Alpha & Omega', brand: /alpha\s*(&|and)\s*omega|^aos\b|万国|萬國/i, own: /^AO[NDTSZ]?[A-Z]?\d{3,5}/i, urls: m => shorter(m, 2).map(x => `https://www.aosmd.com/sites/default/files/res/datasheets/${enc(x.toUpperCase())}.pdf`), page: m => `https://www.aosmd.com/search?keys=${enc(bare(m))}`, proof: '31.12.2026: AO3400A, AON6512, AOD409' },
  { id: 'infineon', name: 'Infineon', brand: /infineon|international\s*rect|^ir\b|英飞凌|cypress/i, own: /^(IRF|IRL|IPB|IPP|IPT|IPD|BSC\d|BSZ\d|BTS\d|IRS2)/i, urls: m => [`https://www.infineon.com/dgdl/Infineon-${enc(bare(m).toUpperCase().replace(/(TRPBF|PBF|TRLPBF)$/, ''))}-DataSheet-v01_01-EN.pdf`], page: m => `https://www.infineon.com/search?q=${enc(bare(m))}`, proof: '31.12.2026: IRLML6344, IRFZ44N, IRFB4110; neuere OptiMOS nur über die Produktseite' },
  { id: 'allegro', name: 'Allegro MicroSystems', brand: /allegro/i, own: /^(ACS7\d\d|A49\d\d)/i, urls: m => [`https://www.allegromicro.com/-/media/files/datasheets/${enc((bare(m).match(/^[A-Z]+\d{3,4}/i)?.[0] ?? bare(m)).toLowerCase())}-datasheet.pdf`], page: m => `https://www.allegromicro.com/en/search?q=${enc(bare(m))}`, proof: '31.12.2026: acs712, acs758, a4950, a4988' },
  { id: 'bourns', name: 'Bourns', brand: /bourns/i, own: /^(SRP|SRN|SRR|CDSOT)\d/i, urls: m => [`https://www.bourns.com/docs/Product-Datasheets/${enc((m.match(/^(SR[A-Z]\d{4}[A-Z]{0,2}|CDSOT23-\w+|PTV\d\d|3\d{3}|MF-[A-Z]+)/i)?.[0] ?? bare(m)).toUpperCase())}.pdf`], page: m => `https://www.bourns.com/search?q=${enc(bare(m))}`, proof: '31.12.2026: SRP1265A, SRN6045, PTV09, CDSOT23-SM712' },
  { id: 'espressif', name: 'Espressif', brand: /espressif|乐鑫/i, own: /^ESP(32|8266)/i, page: () => 'https://www.espressif.com/en/support/documents/technical-documents', proof: '31.12.2026: feste Adressen je Modul' },
  { id: 'raspberrypi', name: 'Raspberry Pi', brand: /raspberry/i, own: /^RP2(040|350)/i, page: () => 'https://www.raspberrypi.com/documentation/microcontrollers/', proof: '31.12.2026: RP2040' },
  // Diese Seiten weisen automatische Abrufe ab oder tragen im Namen des PDFs eine Nummer, die sich nicht ableiten lässt
  { id: 'nexperia', name: 'Nexperia', brand: /nexperia|安世/i, page: m => `https://www.nexperia.com/search?q=${enc(bare(m))}`, proof: '31.12.2026: BC817, 74HC138', refuses: '31.12.2026: 403' },
  { id: 'analog', name: 'Analog Devices', brand: /analog\s*devices|maxim|linear\s*tech|^adi\b|亚德诺|美信/i, own: /^(MAX\d{3,5}|AD[A-Z]*\d{3,4}|LTC\d{4}|LT\d{4})/i, page: m => `https://www.analog.com/en/search.html?q=${enc(stemOf(m))}`, proof: '31.12.2026: MAX31856', refuses: '31.12.2026: Verbindung getrennt' },
  { id: 'wuerth', name: 'Würth Elektronik', brand: /w[üu]e?rth/i, page: m => `https://www.we-online.com/en/components/products?sq=${enc(bare(m))}`, proof: '31.12.2026: 744771115', refuses: '31.12.2026: 403' },
  { id: 'littelfuse', name: 'Littelfuse', brand: /littelfuse|力特/i, page: m => `https://www.littelfuse.com/search-results.aspx#q=${enc(bare(m))}`, proof: '31.12.2026: SMBJ', refuses: '31.12.2026: 403' },
  { id: 'silabs', name: 'Silicon Labs', brand: /silicon\s*lab|silabs/i, own: /^CP210/i, page: m => `https://www.silabs.com/search?q=${enc(bare(m))}`, proof: '31.12.2026: CP2102N', refuses: '31.12.2026: 403' },
  { id: 'torex', name: 'Torex', brand: /torex/i, own: /^XC6\d{3}/i, page: m => `https://product.torexsemi.com/en/search?keyword=${enc(stemOf(m))}`, proof: '31.12.2026: XC6206', refuses: '31.12.2026: 403' },
  { id: 'murata', name: 'Murata', brand: /murata|村田/i, page: m => `https://www.murata.com/en-global/search/productsearch?partno=${enc(bare(m))}`, proof: '31.12.2026: kein ableitbarer Name' },
  { id: 'microchip', name: 'Microchip', brand: /microchip|atmel|微芯/i, own: /^(MCP\d{3,5}|PIC\d|ATMEGA|ATTINY|ATSAMD)/i, page: m => `https://www.microchip.com/en-us/search?searchQuery=${enc(bare(m))}`, proof: '31.12.2026: Name trägt eine Dokumentnummer' },
  { id: 'vishay', name: 'Vishay', brand: /vishay|威世/i, page: m => `https://www.vishay.com/en/search/?searchChoice=part&query=${enc(bare(m))}`, proof: '31.12.2026: Name trägt eine Dokumentnummer, einzelne feste Adressen' }
]
/** ST nennt Mikrocontroller mit Flashgröße, ohne Gehäuse und Temperatur (stm32g431cb), das übrige mit dem Stamm (l78, tl072) */
function stUrls(m: string): string[] {
  const s = bare(m), mcu = s.match(/^(STM(?:32|8)[A-Z]{1,2}\d{2,3}[A-Z][A-Z0-9])/i)
  return (mcu ? [mcu[1]] : /^L78[ML]?\d\d/i.test(s) ? [s.match(/^L78[ML]?/i)![0]] : shorter(m)).map(x => `https://www.st.com/resource/en/datasheet/${enc(x.toLowerCase())}.pdf`)
}

export const makerOf = (p: Pick<SheetPart, 'mpn' | 'maker'>): Maker | undefined => p.maker?.trim() ? MAKERS.find(m => m.brand.test(p.maker!.trim())) : MAKERS.find(m => m.own?.test(p.mpn))
/** Adressen beim Hersteller, die genaueste zuerst */
export function makerUrls(p: Pick<SheetPart, 'mpn' | 'maker'>): string[] {
  if (!p.mpn) return []
  const m = makerOf(p), fixed = FIXED.filter(f => f.re.test(p.mpn) && (!m || f.url.includes(m.id === 'raspberrypi' ? 'raspberrypi' : m.id))).map(f => f.url)
  return [...fixed, ...(m && !m.refuses && m.urls ? m.urls(p.mpn) : [])]
}

/** Rechner, die BoardLab von selbst anspricht: Hersteller und Händler. Eine Adresse aus einer fremden Platine, die woandershin zeigt, verriete dort Zeitpunkt und Netzadresse des Öffnens */
const KNOWN = new RegExp(String.raw`(?:^|\.)(?:ti\.com|ti\.com\.cn|st\.com|onsemi\.com|diodes\.com|aosmd\.com|infineon\.com|cypress\.com|allegromicro\.com|bourns\.com|espressif\.com|raspberrypi\.com|bosch-sensortec\.com|vishay\.com|nexperia\.com|nxp\.com|analog\.com|maximintegrated\.com|linear\.com|we-online\.com|littelfuse\.com|silabs\.com|torexsemi\.com|murata\.com|microchip\.com|renesas\.com|rohm\.com|semicon-storage\.com|samsungsem\.com|yageo\.com|kemet\.com|tdk\.com|tdk-electronics\.tdk\.com|panasonic\.com|te\.com|molex\.com|hirose\.com|jst-mfg\.com|jst\.com|amphenol-icc\.com|winbond\.com|gigadevice\.com|wch-ic\.com|wch\.cn|nordicsemi\.com|richtek\.com|monolithicpower\.com|sensirion\.com|melexis\.com|everlighteurope\.com|everlight\.com|osram\.com|ams-osram\.com|kingbright\.com|world-semi\.com|lcsc\.com|szlcsc\.com|jlcpcb\.com|digikey\.com|digikey\.de|mouser\.com|mouser\.de|farnell\.com|rs-online\.com|tme\.eu|reichelt\.de|conrad\.de|conrad\.com|arrow\.com)$`, 'i')
export const knownHost = (host: string): boolean => KNOWN.test(host)
/** Abfrageteile, ohne die eine Seite das PDF nicht findet; alles andere („?ordner=…“) bleibt weg */
const QUERY: Record<string, RegExp> = { productCode: /^C\d{1,12}$/, fileId: /^[0-9a-f]{16,40}$/i, did: /^\d{1,9}$/ }
/** Adresse, wie sie von selbst abgerufen werden darf; '' = nur auf Klick */
export function autoUrl(url: string | undefined): string {
  let u: URL; try { u = new URL(url ?? '') } catch { return '' }
  if (u.protocol !== 'https:' || !knownHost(u.hostname)) return ''
  const keep = [...u.searchParams].filter(([k, v]) => QUERY[k]?.test(v)); u.search = keep.length ? new URLSearchParams(keep).toString() : ''
  return u.toString()
}

/** Seiten, die das PDF nicht selbst liefern, sondern nur darauf verweisen. Gelesen wird die eine Adresse, mehr nicht; ein Platzhalter der Seite passt nicht ins Muster */
const SIGNPOSTS: { page: RegExp; link: RegExp }[] = [
  // geprüft 31.12.2026
  { page: /^(?:www|wmsc|datasheet)\.lcsc\.com$/, link: /https:\/\/datasheet\.lcsc\.com\/datasheet\/pdf\/[0-9a-f]{32}\.pdf(?:\?productCode=C\d{1,12})?/ },
  { page: /^item\.szlcsc\.com$/, link: /https:\/\/atta\.szlcsc\.com\/upload\/public\/pdf\/source\/\d{8}\/[A-Za-z0-9_]{8,80}\.pdf/ }
]
/** Verweis auf das PDF in einer solchen Seite; '' = keiner */
export function pdfLinkIn(pageUrl: string, html: string): string {
  let host = ''; try { host = new URL(pageUrl).hostname } catch { return '' }
  const s = SIGNPOSTS.find(x => x.page.test(host))
  return s ? cleanUrl(html.match(s.link)?.[0] ?? '') : ''
}
/** Dieselbe Seite in der Fassung, die sich lesen lässt: TI auf Englisch statt auf Chinesisch */
export function betterUrl(url: string): string {
  return url.replace(/^https:\/\/www\.ti\.com(?:\.cn)?\/cn\/lit\//, 'https://www.ti.com/lit/')
}

/** Wohin „Im Browser öffnen“ führt: die Adresse aus dem Projekt, die Seite des Herstellers, der Katalog, zuletzt nichts */
export function browserUrl(p: SheetPart, known?: string): string {
  // Aus einer bloßen Beschriftung wird auch hier keine Suchadresse
  const m = p.guess ? undefined : makerOf(p)
  return known && /^https:/.test(known) ? known : m?.page && p.mpn ? m.page(p.mpn) : p.url || (p.lcsc ? `https://www.lcsc.com/product-detail/${p.lcsc}.html` : '')
}
