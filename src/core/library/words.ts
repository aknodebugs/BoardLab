// Deutsche Suchwörter für englische Bauteilkataloge (KiCad, LCSC/JLCPCB). Bewusst klein: die Gattungen, nach denen man wirklich sucht.
// Je Wort die englischen Entsprechungen, die übliche zuerst – sie geht bei der Online-Suche hinaus.
const WORDS: Record<string, string[]> = {
  widerstand: ['resistor'], widerstände: ['resistor'], kondensator: ['capacitor'], kondensatoren: ['capacitor'], kerko: ['capacitor'], elko: ['electrolytic', 'polarized capacitor', 'cp_radial', 'cp_elec'],
  spule: ['inductor'], drossel: ['inductor', 'choke'], induktivität: ['inductor'], ferrit: ['ferrite'],
  stiftleiste: ['pin header', 'pinheader'], buchsenleiste: ['female header', 'pinsocket', 'socket strip'], stecker: ['connector', 'plug'], steckverbinder: ['connector'], buchse: ['receptacle', 'socket', 'jack', 'connector'],
  klemme: ['terminal block', 'terminalblock', 'screw terminal'], schraubklemme: ['terminal block', 'terminalblock', 'screw terminal'], anschlussklemme: ['terminal block', 'terminalblock'],
  taster: ['tactile switch', 'push button', 'sw_push', 'tactile'], taste: ['tactile switch', 'push button', 'sw_push'], schalter: ['switch'], drehgeber: ['rotary encoder', 'rotaryencoder'], poti: ['potentiometer'],
  quarz: ['crystal'], schwinger: ['oscillator', 'resonator'], sicherung: ['fuse'], relais: ['relay'], trafo: ['transformer'], transformator: ['transformer'], übertrager: ['transformer'],
  leuchtdiode: ['led'], gleichrichter: ['rectifier'], brückengleichrichter: ['bridge rectifier', 'rectifier bridge'], schutzdiode: ['tvs'], zenerdiode: ['zener'],
  regler: ['regulator'], spannungsregler: ['voltage regulator', 'regulator'], schaltregler: ['buck converter', 'switching regulator', 'step-down'], verstärker: ['amplifier'], operationsverstärker: ['operational amplifier', 'opamp'],
  komparator: ['comparator'], optokoppler: ['optocoupler', 'optoisolator', 'opto'], treiber: ['driver'], wandler: ['converter'], pegelwandler: ['level shifter', 'level translator', 'translator'], mikrocontroller: ['microcontroller', 'mcu'],
  speicher: ['memory'], uhr: ['rtc', 'clock'], anzeige: ['display'], fühler: ['sensor'], temperatur: ['temperature'], feuchte: ['humidity'], druck: ['pressure'], strom: ['current'], spannung: ['voltage'], magnet: ['magnetic'],
  batterie: ['battery'], akku: ['battery'], batteriehalter: ['battery holder', 'batteryholder'], summer: ['buzzer'], lautsprecher: ['speaker'], mikrofon: ['microphone'], antenne: ['antenna'], motor: ['motor'], lüfter: ['fan'],
  kühlkörper: ['heatsink'], bohrung: ['mounting hole', 'mountinghole'], befestigungsloch: ['mounting hole', 'mountinghole'], loch: ['mounting hole', 'mountinghole'], prüfpunkt: ['test point', 'testpoint'], messpunkt: ['test point', 'testpoint'],
  passermarke: ['fiducial'], lötbrücke: ['solder jumper', 'solderjumper'], brücke: ['bridge', 'jumper'], masse: ['gnd', 'ground'], versorgung: ['power supply', 'power'], netzteil: ['power supply', 'ac/dc', 'converter_acdc'], modul: ['module'], einstellbar: ['adjustable'], isoliert: ['isolated']
}
/** ohne Umlaute getippt („kuehlkoerper", „pruefpunkt") */
const plain = (w: string) => w.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
const MAP = new Map(Object.entries(WORDS).flatMap(([k, v]) => [[k, v], [plain(k), v]] as const))

/** Schreibweisen, die für ein Suchwort gelten: das Wort selbst und seine englischen Entsprechungen */
export const wordsFor = (w: string): string[] => [w, ...(MAP.get(w.toLowerCase()) ?? [])]
/** Suchbegriff für eine Online-Quelle, die nur Englisch versteht: „widerstand 10k 0603" → „resistor 10k 0603" */
export const toEnglish = (query: string): string => query.split(/(\s+)/).map(w => MAP.get(w.toLowerCase())?.[0] ?? w).join('')
