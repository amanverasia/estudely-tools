import { catalog } from '../tools/catalog'
import { collections, directory, type Pair } from './directory'
import { strings } from './strings'
import { about } from './about'
import { fields } from './fields'
import { pdf } from './pdf'
import { guidance } from './applications'
import { messages } from './messages'
import { homePreview } from './homePreview'
import { taskSearch } from './taskSearch'
import { scanQuality } from './scanQuality'
import { personalise } from './personalise'
import { workflowPresets } from './workflowPresets'
import { batchMemory } from './batchMemory'
import { portalLimits } from './portalLimits'
import { dynamic } from './dynamic'

export type Language = 'en' | 'hi' | 'gu'

const copy = new Map<string, Pair>(Object.entries({
  ...collections, ...strings, ...about, ...fields, ...pdf, ...guidance, ...messages,
  ...taskSearch, ...homePreview, ...personalise, ...scanQuality, ...workflowPresets, ...batchMemory, ...portalLimits,
}))
for (const tool of catalog) {
  const local = directory[tool.title]
  if (local) {
    copy.set(tool.title, local[0])
    copy.set(tool.blurb, local[1])
  }
}

function current(): Language {
  const lang = typeof document !== 'undefined' && document.documentElement.lang
  return lang === 'hi' || lang === 'gu' ? lang : 'en'
}

/** Pass only interface copy, never input values, filenames or document text. */
export function translate(source: string, lang: Language = current()): string {
  if (lang !== 'hi' && lang !== 'gu') return source
  const i = lang === 'hi' ? 0 : 1
  const lookup = (s: string) => copy.get(s)?.[i] ?? s
  const fixed = copy.get(source)?.[i]
  if (fixed) return fixed
  if (source.endsWith(' — Estudely Tools')) return `${lookup(source.slice(0, -' — Estudely Tools'.length))} — Estudely Tools`
  if (source.startsWith('← ')) return `← ${lookup(source.slice(2))}`
  if (source.endsWith(' (opens in a new tab)'))
    return `${lookup(source.slice(0, -' (opens in a new tab)'.length))} (${i ? 'નવા ટૅબમાં ખૂલશે' : 'नए टैब में खुलेगा'})`
  return dynamic(source, i, lookup) ?? source
}
