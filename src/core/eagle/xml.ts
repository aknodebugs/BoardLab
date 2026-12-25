// Kleiner XML-Leser für EAGLE- und Fusion-Platinen: Elemente, Attribute und Text. Verweise nach außen werden nie geladen,
// eigene Entitäten der Datei nie ersetzt – übrig bleiben die fünf festen und die Zeichennummern.

export interface XmlNode {
  tag: string
  a: Record<string, string>
  kids: XmlNode[]
  /** Text direkt in diesem Element (Leerraum zwischen den Unterelementen fehlt) */
  text: string
}

const NAMED = new Map([['lt', '<'], ['gt', '>'], ['amp', '&'], ['quot', '"'], ['apos', "'"]])
const decode = (s: string): string => !s.includes('&') ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
  if (e[0] !== '#') return NAMED.get(e) ?? all
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
})
/** tiefer ist keine Platinendatei verschachtelt */
const MAX_DEPTH = 200

/** Zerlegt eine XML-Datei. Das Ergebnis ist ein Hüllknoten ohne Namen, darin das Wurzelelement. */
export function parseXml(src: string): XmlNode {
  const node = (tag: string): XmlNode => ({ tag, a: Object.create(null) as Record<string, string>, kids: [], text: '' })
  const root = node(''), stack = [root], NAME = /[^\s/>=<]+/y, ATTR = /\s*([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/y, END = /\s*(\/?)>/y
  let i = 0
  const bad = (why: string): never => { throw new Error(`Die XML-Datei ist beschädigt: ${why} (Zeile ${src.slice(0, i).split('\n').length}).`) }
  /** Stelle hinter dem nächsten `end` */
  const past = (end: string): number => { const k = src.indexOf(end, i); return k < 0 ? bad('sie bricht mitten in einem Element ab') : k + end.length }
  while (i < src.length) {
    const lt = src.indexOf('<', i), top = stack[stack.length - 1], raw = src.slice(i, lt < 0 ? src.length : lt)
    if (/\S/.test(raw)) top.text += decode(raw)
    if (lt < 0) break
    i = lt
    if (src.startsWith('<!--', i)) i = past('-->')
    else if (src.startsWith('<![CDATA[', i)) { const e = past(']]>'); top.text += src.slice(i + 9, e - 3); i = e }
    else if (src[i + 1] === '?') i = past('?>')
    else if (src[i + 1] === '!') {
      // DOCTYPE, wahlweise mit eingebetteter Beschreibung in eckigen Klammern
      const open = src.indexOf('[', i), e = past('>')
      if (open >= 0 && open < e) { i = open; i = past(']'); i = past('>') } else i = e
    } else if (src[i + 1] === '/') {
      const e = past('>'), tag = src.slice(i + 2, e - 1).trim()
      if (stack.length < 2 || top.tag !== tag) bad(`„</${tag}>" passt zu keinem offenen Element`)
      stack.pop(); i = e
    } else {
      NAME.lastIndex = i + 1
      const m = NAME.exec(src) ?? bad('ein Element hat keinen Namen'), n = node(m[0])
      let at = NAME.lastIndex
      for (;;) { ATTR.lastIndex = at; const q = ATTR.exec(src); if (!q) break; n.a[q[1]] = decode(q[2].slice(1, -1)); at = ATTR.lastIndex }
      END.lastIndex = at
      const e = END.exec(src) ?? bad(`das Element <${m[0]}> ist nicht lesbar`)
      top.kids.push(n)
      if (!e[1]) { stack.push(n); if (stack.length > MAX_DEPTH) bad('zu tief verschachtelt') }
      i = END.lastIndex
    }
  }
  if (stack.length > 1) bad(`sie endet, bevor <${stack[stack.length - 1].tag}> geschlossen ist – vermutlich unvollständig kopiert`)
  return root
}

/** erstes Unterelement mit diesem Namen, auch über mehrere Stufen („drawing/board") */
export const pick = (n: XmlNode | undefined, path: string): XmlNode | undefined => path.split('/').reduce<XmlNode | undefined>((x, tag) => x?.kids.find(k => k.tag === tag), n)
/** alle Unterelemente mit diesem Namen */
export const all = (n: XmlNode | undefined, tag: string): XmlNode[] => n?.kids.filter(k => k.tag === tag) ?? []
