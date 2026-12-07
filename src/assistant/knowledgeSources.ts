// Quellen der Wissensbasis, die mit dem Programm kommen: das Grundwissen-Paket (wissen/*.md) und die Hilfe der App.
import { TOPICS, type HelpBlock } from '../renderer/src/help/topics'
import { WISSEN_PACK } from './wissenPack.gen'
import { parsePack, sha, type PackDoc } from './knowledge'

export const packDocs = (): PackDoc[] => WISSEN_PACK.map(p => parsePack(p.text, p.file))
/** Stand des ausgelieferten Grundwissens (ändert sich mit jedem geänderten Text) */
export const packVersion = () => sha(WISSEN_PACK.map(p => p.text).join('\n'))

const blockText = (b: HelpBlock): string => {
  if ('p' in b) return b.p
  if ('steps' in b) return b.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')
  if ('list' in b) return b.list.map(s => '- ' + s).join('\n')
  if ('tip' in b) return 'Tipp: ' + b.tip
  if ('warn' in b) return 'Achtung: ' + b.warn
  if ('keys' in b) return b.keys.map(([k, v]) => `${k}: ${v}`).join('\n')
  if ('shot' in b) return Object.values(b.marks ?? {}).map(m => '- ' + m).join('\n')
  return ''
}
/** Hilfethemen als Dokumente – so weiß das Modell, wie BoardLab bedient wird. Zwischenüberschriften teilen Abschnitte. */
export function helpDocs(): PackDoc[] {
  return TOPICS.map(t => {
    const sections: { title: string; text: string }[] = [{ title: t.title, text: t.summary }]
    for (const b of t.body) {
      if ('h' in b) sections.push({ title: b.h, text: '' })
      else { const s = sections[sections.length - 1], x = blockText(b); if (x) s.text += (s.text ? '\n' : '') + x }
    }
    const merged = sections.filter(s => s.text.trim())
    return { id: 'hilfe-' + t.id, titel: 'BoardLab-Hilfe: ' + t.title, stand: 1, hash: sha(JSON.stringify(t)), sections: merged, quiz: [] }
  })
}
