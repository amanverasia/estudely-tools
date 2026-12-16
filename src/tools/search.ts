import type { Item } from './catalog'
import { collections, directory } from '../i18n/directory'
import type { SizeOffer } from '../lib/handoff'

const images = ['jpg', 'jpeg', 'png', 'image', 'photo', 'photos', 'picture', 'pictures']
const aliases: Partial<Record<Item['id'], string[]>> = {
  'images-to-pdf': images.map(name => `${name} to pdf`),
  'pdf-to-images': images.map(name => `pdf to ${name}`),
  'image-to-text': images.map(name => `${name} to text`),
  'convert-image': ['jpg to png', 'jpeg to png', 'png to jpg', 'png to jpeg'],
  'heic-to-jpg': ['heic to jpeg'],
  'pdf-to-text': ['pdf to txt'],
  'text-pdf': ['txt to pdf'],
  'csv-json': ['csv to json', 'json to csv'],
  merge: ['join pdfs', 'combine pdfs'],
  compress: ['reduce pdf file size', 'shrink pdf', 'pdf compressor'],
  organise: ['organize pages', 'organize pdf'],
  protect: ['encrypt pdf', 'lock pdf'],
  unlock: ['decrypt pdf'],
  'compress-image': ['compress photo', 'reduce image size', 'shrink photo'],
  'target-size': ['photo kb', 'image kb', 'compress jpg to kb', 'compress photo to kb', 'resize photo to kb'],
  signature: ['signature kb'],
  palette: ['color palette'],
}

// Fold spelling variants only in the disposable index/query, never in a field.
function fold(s: string) {
  return s.toLowerCase().normalize('NFKC').replace(/\u200c|\u200d|\u093c|\u0abc/g, '')
    .replace(/[०-९૦-૯]/g, d => String(d.charCodeAt(0) - (d < '૦' ? 0x966 : 0xae6)))
    .replace(/पी\s*डी\s*एफ|પી\s*ડી\s*એફ/g, 'pdf')
    .replace(/के\s*बी|કે\s*બી/g, 'kb')
    .replace(/क्यू\s*आर|ક્યૂ?\s*આર/g, 'qr')
    .replace(/([a-z0-9])(?=[\u0900-\u097f\u0a80-\u0aff])|([\u0900-\u097f\u0a80-\u0aff])(?=[a-z0-9])/g, '$& ')
    .trim().replace(/\s+/g, ' ')
}

// A conversion can be written in three scripts, even in one phrase. Preserve
// its direction, including a Gujarati postposition joined to the source word.
const wordsFor: Record<string, string> = {
  photo: 'फोटो तस्वीर तसवीर फोटा ફોટા ફોટો ચિત્ર ચિત્રો चित्र इमेज ઇમેજ tasvir tasveer foto chitra',
  text: 'पाठ टेक्स्ट अक्षर લખાણ ટેક્સ્ટ lakhan likhan',
  application: 'आवेदन અરજી avedan aavedan arji',
  signature: 'हस्ताक्षर साइन दस्तखत સહી સહીનું હસ્તાક્ષર સાઇન સાઈન hastakshar dastakhat dastkhat sahi sahee',
  size: 'आकार साइज साईज સાઇઝ સાઈઝ કદ માપ',
  password: 'पासवर्ड પાસવર્ડ',
  zip: 'जिप ઝિપ',
  code: 'कोड કોડ',
  merge: 'मर्ज जोडें जोडना मिलाएं જોડો જોડવા ભેગા મર્જ jodo jodna jodvu jodva jodein milao',
  split: 'स्प्लिट बांटें बाँटें तोडें विभाजित વહેંચો વહેંચવા ભાગ અલગ સ્પ્લિટ todo banto baanto',
  compress: 'कंप्रेस कम्प्रेस छोटा छोटी घटाएं कम ઘટાડો નાનો નાનું નાની ઓછી ઓછું કમ્પ્રેસ chota chhota choti chhoti ghatado nano nanu nani kam',
  crop: 'क्रॉप काटें काटना કાપો ક્રોપ kato kaato kapo',
  resize: 'रीसाइज बदलें રીસાઇઝ બદલો badlo',
  ocr: 'ओसीआर ઓસીઆર', hindi: 'हिंदी हिन्दी હિન્દી હિંદી', gujarati: 'गुजराती ગુજરાતી', english: 'अंग्रेजी અંગ્રેજી',
}
const equivalents = new Map(Object.entries(wordsFor).flatMap(([key, synonyms]) =>
  fold(synonyms).split(' ').map(s => [s, key] as const)))
const joiners = new Set('से में को का की के માટે થી માં માંથી ને ની ના નું se me mein ko ka ki ke thi ma maa mathi'.split(' '))
const actions = new Set('करें करो करना बनाएं बनाएँ बनाओ बदलो બનાવો કરો કરવું ફેરવો બનાવવું karo karna banao banavo'.split(' '))

function taskWords(s: string) {
  return s.replace(/(ફોટા|ફોટો|ચિત્ર|ચિત્રો|લખાણ|સહી)(માંથી|થી|ને|નું|ની|ના|માં)/g, '$1 $2')
    .split(' ').map(word => equivalents.get(word) ?? word)
}

function taskQuery(s: string) {
  const words = taskWords(s)
  const core = words.filter(word => !joiners.has(word) && !actions.has(word))
  if (core.length === 2 && words.some(word => joiners.has(word) || actions.has(word)) &&
    core.every(word => /^(?:pdf|photo|image|jpg|jpeg|png|text|txt|csv|json|heic)$/.test(word))) return core.join(' to ')
  if (core.includes('compress') && core.includes('size')) core.splice(core.indexOf('size'), 1)
  return core.join(' ') || s
}

// Ranking can tolerate a typo or a partial word. Applying settings must be
// stricter: consume one complete expression and account for every other word.
const amount = /(?:^| )(\d+)(?: *(?:kb *)?(?:[-‐‑‒–—−]|to|से|થી|se|thi) *(\d+))? *kb(?= |$)/
const beforeLimit = /(?:^| )(under|below|less than|smaller than|<|max(?:imum)?|at most|up to|no more than|<=|≤|अधिकतम|મહત્તમ)$/
const afterLimit = /^(से कम|से छोटा|से छोटी|થી (?:ઓછ|નાન)(?:ું|ા|ો|ી)|se kam|thi ochhu|तक|સુધી|tak|sudhi|max(?:imum)?|or less)(?: |$)/
const exclusive = /^(?:under|below|less than|smaller than|<$|से |થી |se |thi )/
const sizeWords = new Set('size compress resize resizer reduce shrink target file limit please the my लिए घटाओ घटाना ઘટાડવા'.split(' '))

function sizeOffer(raw: string): SizeOffer | undefined {
  if (raw.length > 200 || !raw.includes('kb')) return
  const text = raw.replace(/(<=?|≤)/g, ' $1 ').replace(/ +/g, ' ').trim()
    .replace(/\bbetween (\d+(?: ?kb)?) and (\d+ ?kb)\b/, '$1–$2')
  const match = amount.exec(text)
  if (!match) return
  const before = text.slice(0, match.index).trim()
  const after = text.slice(match.index + match[0].length).trim()
  const prefix = beforeLimit.exec(before)?.[1]
  const suffix = afterLimit.exec(after)?.[1]
  const minKB = match[2] ? Number(match[1]) : undefined
  const maxKB = Number(match[2] ?? match[1])
  if (maxKB < 1 || maxKB > 100000 || (prefix && suffix)) return
  // “१० से २० केबी तक” and “૧૦ થી ૨૦ કેબી સુધી” include both ends.
  if (minKB !== undefined && (minKB >= maxKB || prefix || (suffix && !/^(तक|સુધી|tak|sudhi)$/.test(suffix)))) return

  const subject = `${before.replace(beforeLimit, '').replace(/ to$/, '')} ${after.replace(afterLimit, '')}`.trim()
  let role: 'photo' | 'signature' | 'pdf' | undefined
  let application = false
  for (const word of taskWords(subject)) {
    if (/^(?:application|form|फॉर्म|फार्म|ફોર્મ)$/.test(word)) { application = true; continue }
    if (/^(?:से|થી|se|thi)$/.test(word)) return // missing the other end of a comparison
    if (sizeWords.has(word) || joiners.has(word) || actions.has(word)) continue
    if (role) return // conflicting tasks, including conversions
    if (/^(?:photo|photos|photograph|image|images|picture|pictures|jpg|jpeg)$/.test(word)) role = 'photo'
    else if (word === 'signature' || word === 'pdf') role = word
    else return
  }
  if (!role || (role === 'pdf' && minKB !== undefined)) return
  const id = role === 'pdf' ? 'submission' : role === 'signature' ? 'signature' : application ? 'form-photo' : 'target-size'
  const strictMax = exclusive.test(prefix ?? suffix ?? '')
  return { id, settings: minKB === undefined ? { maxKB, strictMax } : { minKB, maxKB, strictMax } }
}

export function searchTask(query: string) {
  const raw = fold(query)
  return { raw, offer: sizeOffer(raw) }
}

// One insertion, deletion, substitution or adjacent swap. Don't guess short codes.
function typo(a: string, b: string) {
  if (a.length < 4 || b.length < 4 || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  if (a.length > b.length) return a.slice(i + 1) === b.slice(i)
  if (a.length < b.length) return a.slice(i) === b.slice(i + 1)
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2))
}

export function makeToolSearch(catalog: Item[], categories: (tool: Item) => string) {
  const index = catalog.map(tool => {
    const title = tool.title.toLowerCase()
    const names = [title, ...(aliases[tool.id] ?? [])]
    const keywords = `${names.join(' ')} ${tool.id}`
    const text = `${keywords} ${tool.blurb} ${categories(tool)}`.toLowerCase()
    const [titles, descriptions, extra] = directory[tool.title] ?? [[], [], '']
    const groups = categories(tool).replace(/ workflows$/, '')
    const localTitles = titles.map(fold)
    const localNames = fold(`${localTitles.join(' ')} ${extra ?? ''}`)
    const localText = fold(`${descriptions.join(' ')} ${collections[groups]?.join(' ') ?? ''}`)
    return { tool, title, names, keywords, text, terms: keywords.split(/[^a-z]+/), localTitles, localNames, localText }
  })

  function matchesFor(raw: string) {
    if (!raw) return catalog
    // Ordinary results remain available even without accepting an offer.
    const literal = raw.replace(/\b\d+(?:\s*(?:kb\s*)?(?:[-–—]|to|से|થી)\s*\d+)?\s*kb\b/g, 'kb')
      .replace(/\s*(?:-to-|->|→)\s*/g, ' to ')
    const q = taskQuery(literal)

    // Match ordered conversions before a bag of words can suggest the reverse.
    const direction = /\d/.test(raw) ? taskQuery(literal.replace(/ (?:under |below |up to |at most )?kb$/, '')) : q
    const phrase = direction.replace(/^convert /, '').replace(' into ', ' to ')
    const directed = phrase.includes(' to ')
    if (directed) {
      const conversions = index.filter(row => row.names.some(name => name.startsWith(phrase)))
      if (conversions.length) return conversions.map(row => row.tool)
    }

    const words = q.split(' ')
    const original = literal.split(' ')
    const matches = (text: string) => words.every(word => text.includes(word))
    const local = (text: string) => original.every(word => text.includes(word) || text.includes(equivalents.get(word) ?? word))
    const results: { tool: Item; rank: number }[] = []
    for (const { tool, title, keywords, text, localTitles, localNames, localText } of index) {
      const match = matches(text)
      const names = `${keywords} ${localNames}`
      const expanded = `${text} ${localNames} ${localText}`
      const exact = title === raw || tool.id === raw || localTitles.includes(raw)
      if (!exact && !match && !local(expanded) && !matches(expanded)) continue
      const rank = exact ? 6 : matches(title) ? 5 : matches(keywords) ? 4
        : local(localNames) || local(names) || matches(names) ? 3 : match ? 2 : 1
      results.push({ tool, rank })
    }
    if (results.length) return results.sort((a, b) => b.rank - a.rank).map(row => row.tool)

    // Only relax one word, and only against names and aliases, not descriptions.
    const tokens = directed ? phrase.split(' ') : words
    return index.filter(({ names, text, terms }) => {
      const missing = tokens.filter(word => !text.includes(word))
      if (missing.length !== 1) return false
      const word = missing[0]!
      return terms.some(term => typo(word, term) && (!directed || names.includes(phrase.replace(word, term))))
    }).map(row => row.tool)
  }

  return (query: string | ReturnType<typeof searchTask>) => {
    const { raw, offer } = typeof query === 'string' ? searchTask(query) : query
    const results = matchesFor(raw)
    if (!offer || results[0]?.id === offer.id) return results
    const tool = catalog.find(t => t.id === offer.id)
    return tool ? [tool, ...results.filter(t => t !== tool)] : results
  }
}
