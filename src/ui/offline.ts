import { h } from '../dom'
import { collections } from '../i18n/directory'
import { formatBytes } from '../lib/bytes'
import {
  COLLECTIONS, enableOffline, type Engine, estimate, FULL, LANGUAGES, type OfflineState,
  offlineSizes, offlineState, PARTS, type Part, removeOffline, sameSelection, type SizeRow, watchUpdates,
} from '../offline'
import { parseRoute } from '../router'
import { categories, family, inCategory, itemById } from '../tools/catalog'
import './offline.css'

// The picker has live, interpolated sizes and selected names. Change language
// in place (including while downloading), never rebuild a focused control.
function words(lang: string) {
  const t = (en: string, hi: string, gu: string) => lang === 'hi' ? hi : lang === 'gu' ? gu : en
  const labels: Record<Part, string> = {
    ...categories,
    eng: t('English', 'अंग्रेज़ी', 'અંગ્રેજી'),
    hin: t('Hindi', 'हिन्दी', 'હિન્દી'),
    guj: t('Gujarati', 'गुजराती', 'ગુજરાતી'),
    matte: t('Background removal model', 'पृष्ठभूमि हटाने का मॉडल', 'પૃષ્ઠભૂમિ દૂર કરવાનું મૉડેલ'),
  }
  for (const part of COLLECTIONS) {
    const pair = collections[labels[part]]
    if (pair) labels[part] = t(labels[part], ...pair)
  }
  return {
    labels,
    unsupported: t('This browser can’t keep an offline copy of the app.', 'यह ब्राउज़र ऑफ़लाइन प्रति नहीं रख सकता।', 'આ બ્રાઉઝર ઑફલાઇન નકલ રાખી શકતું નથી.'),
    off: t('Not available offline. Save the full app or choose collections. Only app files are kept, never your documents.',
      'ऑफ़लाइन उपलब्ध नहीं है। पूरा ऐप या चुने हुए समूह सहेजें। सिर्फ़ ऐप की फ़ाइलें रखी जाती हैं, आपके दस्तावेज़ नहीं।',
      'ઑફલાઇન ઉપલબ્ધ નથી. આખી ઍપ અથવા પસંદ કરેલા સમૂહો સાચવો. ફક્ત ઍપની ફાઇલો જ સચવાય છે, તમારા દસ્તાવેજો નહીં.'),
    downloading: (p: number | null) => t('Saving the offline copy', 'ऑफ़लाइन प्रति सहेज रहे हैं', 'ઑફલાઇન નકલ સાચવી રહ્યા છીએ') + (p === null ? '…' : `: ${p}%`),
    ready: t('Available offline. This browser keeps the selected app files, never your documents.',
      'ऑफ़लाइन उपलब्ध है। ब्राउज़र सिर्फ़ ऐप की चुनी हुई फ़ाइलें रखता है, आपके दस्तावेज़ नहीं।',
      'ઑફલાઇન ઉપલબ્ધ છે. બ્રાઉઝર ફક્ત ઍપની પસંદ કરેલી ફાઇલો રાખે છે, તમારા દસ્તાવેજો નહીં.'),
    error: t('The offline copy couldn’t be saved. Check your connection and free space, then try again.',
      'ऑफ़लाइन प्रति नहीं सहेजी जा सकी। कनेक्शन और खाली जगह जाँचकर फिर कोशिश करें।',
      'ઑફલાઇન નકલ સચવાઈ નથી. કનેક્શન અને ખાલી જગ્યા તપાસીને ફરી પ્રયાસ કરો.'),
    interrupted: t('Changes weren’t saved. Your previous offline copy is still available. Check your connection and free space, then try again.',
      'बदलाव नहीं सहेजे गए। पिछली ऑफ़लाइन प्रति उपलब्ध है। कनेक्शन और खाली जगह जाँचकर फिर कोशिश करें।',
      'ફેરફારો સચવાયા નથી. અગાઉની ઑફલાઇન નકલ ઉપલબ્ધ છે. કનેક્શન અને ખાલી જગ્યા તપાસીને ફરી પ્રયાસ કરો.'),
    cleanupPending: t('Your saved selection is available offline. Some unused app files couldn’t be removed. Retry cleanup to free space.',
      'आपका सहेजा हुआ चयन ऑफ़लाइन उपलब्ध है। ऐप की कुछ अनावश्यक फ़ाइलें नहीं हट सकीं। जगह खाली करने के लिए फिर सफ़ाई करें।',
      'તમારી સાચવેલી પસંદગી ઑફલાઇન ઉપલબ્ધ છે. ઍપની કેટલીક બિનજરૂરી ફાઇલો દૂર થઈ નથી. જગ્યા ખાલી કરવા ફરી સફાઈ કરો.'),
    updateInstalling: t('Available offline. A newer version is being saved in the background. The current copy keeps working.',
      'ऑफ़लाइन उपलब्ध है। नया संस्करण सहेजा जा रहा है। मौजूदा प्रति चलती रहेगी।',
      'ઑફલાઇન ઉપલબ્ધ છે. નવું સંસ્કરણ સચવાઈ રહ્યું છે. હાલની નકલ કામ કરતી રહેશે.'),
    updateWaiting: t('Available offline. Close all tabs of this app and reopen it to use the saved update or change your selection.',
      'ऑफ़लाइन उपलब्ध है। नया संस्करण इस्तेमाल करने या चयन बदलने के लिए ऐप के सभी टैब बंद करके फिर खोलें।',
      'ઑફલાઇન ઉપલબ્ધ છે. નવું સંસ્કરણ વાપરવા અથવા પસંદગી બદલવા ઍપના બધા ટૅબ બંધ કરીને ફરી ખોલો.'),
    updateFailed: t('Available offline. The update couldn’t be saved. The older copy keeps working. Your browser will retry when you open the app online.',
      'ऑफ़लाइन उपलब्ध है। अपडेट नहीं सहेजा गया। पुरानी प्रति काम करती रहेगी। ऑनलाइन खोलने पर ब्राउज़र फिर कोशिश करेगा।',
      'ઑફલાઇન ઉપલબ્ધ છે. અપડેટ સચવાયું નથી. જૂની નકલ કામ કરતી રહેશે. ઑનલાઇન ખોલશો ત્યારે બ્રાઉઝર ફરી પ્રયાસ કરશે.'),
    missing: t('Some or all saved files are gone. Browsers can remove them when space runs low. Check your selection and save again, or remove the copy.',
      'कुछ या सभी सहेजी गई फ़ाइलें नहीं हैं। जगह कम होने पर ब्राउज़र इन्हें हटा सकता है। चयन जाँचकर फिर सहेजें या प्रति हटाएँ।',
      'કેટલીક કે બધી સાચવેલી ફાઇલો જતી રહી છે. જગ્યા ઓછી હોય ત્યારે બ્રાઉઝર તેને કાઢી શકે છે. પસંદગી તપાસીને ફરી સાચવો અથવા નકલ કાઢો.'),
    missingInstalling: t('Some or all saved files are gone. Wait for the update to finish, then close all tabs of this app and reopen it online. Check your selection and save again if needed.',
      'कुछ या सभी सहेजी गई फ़ाइलें नहीं हैं। अपडेट पूरा होने पर ऐप के सभी टैब बंद करके ऑनलाइन फिर खोलें। चयन जाँचें और ज़रूरत हो तो फिर सहेजें।',
      'કેટલીક કે બધી સાચવેલી ફાઇલો જતી રહી છે. અપડેટ પૂરું થાય ત્યારે ઍપના બધા ટૅબ બંધ કરીને ફરી ઑનલાઇન ખોલો. પસંદગી તપાસો અને જરૂર હોય તો ફરી સાચવો.'),
    missingWaiting: t('Some or all saved files are gone. Close all tabs of this app and reopen it online to finish the update. Check your selection and save again if needed.',
      'कुछ या सभी सहेजी गई फ़ाइलें नहीं हैं। अपडेट पूरा करने के लिए ऐप के सभी टैब बंद करके ऑनलाइन फिर खोलें। चयन जाँचें और ज़रूरत हो तो फिर सहेजें।',
      'કેટલીક કે બધી સાચવેલી ફાઇલો જતી રહી છે. અપડેટ પૂરું કરવા ઍપના બધા ટૅબ બંધ કરીને ફરી ઑનલાઇન ખોલો. પસંદગી તપાસો અને જરૂર હોય તો ફરી સાચવો.'),
    removed: t('Offline copy removed.', 'ऑफ़लाइन प्रति हटा दी गई।', 'ઑફલાઇન નકલ કાઢી નાખી છે.'),
    removeFailed: t('Couldn’t remove the offline copy. Please try again.', 'ऑफ़लाइन प्रति नहीं हटी। फिर कोशिश करें।', 'ઑફલાઇન નકલ નીકળી નથી. ફરી પ્રયાસ કરો.'),
    unavailable: t('This tool isn’t saved offline. Reconnect and add', 'यह टूल ऑफ़लाइन नहीं है। ऑनलाइन होकर जोड़ें', 'આ ટૂલ ઑફલાઇન નથી. ફરી જોડાઈને ઉમેરો'),
    needOcr: t('an OCR language', 'एक OCR भाषा', 'એક OCR ભાષા'),
    ocrReady: t('Offline OCR', 'ऑफ़लाइन OCR', 'ઑફલાઇન OCR'),
    none: t('None', 'कोई नहीं', 'કોઈ નહીં'),
    make: t('Make available offline', 'ऑफ़लाइन उपलब्ध कराएँ', 'ઑફલાઇન ઉપલબ્ધ કરો'),
    again: t('Save the offline copy again', 'ऑफ़लाइन प्रति फिर सहेजें', 'ઑફલાઇન નકલ ફરી સાચવો'),
    change: t('Save changes', 'बदलाव सहेजें', 'ફેરફારો સાચવો'),
    retryCleanup: t('Retry cleanup', 'फिर सफ़ाई करें', 'ફરી સફાઈ કરો'),
    remove: t('Remove offline copy', 'ऑफ़लाइन प्रति हटाएँ', 'ઑફલાઇન નકલ કાઢો'),
    manage: t('Choose collections and languages', 'समूह और भाषाएँ चुनें', 'સમૂહો અને ભાષાઓ પસંદ કરો'),
    progress: t('Offline copy progress', 'ऑफ़लाइन प्रति की प्रगति', 'ઑફલાઇન નકલની પ્રગતિ'),
    full: t('Full app', 'पूरा ऐप', 'આખી ઍપ'),
    clear: t('Clear selection', 'चयन हटाएँ', 'પસંદગી દૂર કરો'),
    sets: t('Collections', 'समूह', 'સમૂહો'),
    languages: t('OCR languages', 'OCR की भाषाएँ', 'OCR ભાષાઓ'),
    recognition: t('Choose a language for offline text recognition. Each run uses one language and can make mistakes.',
      'ऑफ़लाइन पाठ पहचानने के लिए भाषा चुनें। एक बार में एक भाषा पढ़ी जाती है। गलतियाँ हो सकती हैं।',
      'ઑફલાઇન લખાણ ઓળખવા ભાષા પસંદ કરો. એક સમયે એક જ ભાષા વપરાય છે. ભૂલો થઈ શકે છે.'),
    extra: t('Optional model', 'वैकल्पिक मॉडल', 'વૈકલ્પિક મૉડેલ'),
    separate: t('Requires Images & audio. Always separate from the full app.', 'चित्र और ऑडियो चाहिए। पूरे ऐप से हमेशा अलग है।', 'ચિત્રો અને ઑડિયો જરૂરી છે. આખી ઍપથી હંમેશાં અલગ છે.'),
    included: t('Shared files and engines (✓ included)', 'साझी फ़ाइलें और इंजन (✓ शामिल)', 'સહિયારી ફાઇલો અને એન્જિન (✓ સામેલ)'),
    shared: t('Shared app files', 'साझी ऐप फ़ाइलें', 'સહિયારી ઍપ ફાઇલો'),
    writer: t('PDF writer', 'PDF बनाने का इंजन', 'PDF બનાવવાનું એન્જિન'),
    renderer: t('PDF viewer', 'PDF दिखाने का इंजन', 'PDF દર્શાવવાનું એન્જિન'),
    qpdf: t('PDF compression and security', 'PDF संपीड़न और सुरक्षा', 'PDF સંકોચન અને સુરક્ષા'),
    ocr: t('OCR engine', 'OCR इंजन', 'OCR એન્જિન'),
    saved: t('Ready', 'तैयार', 'તૈયાર'),
    notSaved: t('Not saved', 'नहीं सहेजा', 'સાચવ્યું નથી'),
    incomplete: t('Incomplete', 'अधूरा', 'અધૂરું'),
    total: t('Selected', 'चुना हुआ', 'પસંદ કરેલું'),
    add: t('To download', 'डाउनलोड करना है', 'ડાઉનલોડ કરવાનું'),
    free: t('To remove', 'हटाना है', 'કાઢવાનું'),
    empty: t('Choose at least one collection.', 'कम से कम एक समूह चुनें।', 'ઓછામાં ઓછો એક સમૂહ પસંદ કરો.'),
    noSizes: t('Sizes unavailable. Reconnect and reload to check sizes.', 'आकार देखने के लिए ऑनलाइन होकर पेज फिर खोलें।', 'કદ જોવા માટે ફરી જોડાઈને પેજ ફરી ખોલો.'),
    checking: t('Checking file sizes…', 'फ़ाइलों का आकार जाँच रहे हैं…', 'ફાઇલોનું કદ તપાસી રહ્યા છીએ…'),
    help: t('Estimates before compression. Each row shows its size without engines, then the change to the total if you toggle it. Shared files count once.',
      'संपीड़न से पहले के अनुमान हैं। हर पंक्ति में इंजन के बिना आकार और चयन बदलने पर कुल में अंतर है। साझी फ़ाइलें एक बार ही गिनी जाती हैं।',
      'સંકોચન પહેલાંના અંદાજ છે. દરેક પંક્તિમાં એન્જિન વગરનું કદ અને પસંદગી બદલતાં કુલમાં ફરક બતાવ્યો છે. સહિયારી ફાઇલો એક જ વાર ગણાય છે.'),
  }
}
export const OFFLINE_TEXT = words('en')
type Words = typeof OFFLINE_TEXT
const engines: Engine[] = ['writer', 'renderer', 'qpdf', 'ocr']

function picker(changed: (selection: Part[]) => void) {
  const full = h('button', { type: 'button' })
  const clear = h('button', { type: 'button' })
  full.addEventListener('click', () => changed([...FULL]))
  clear.addEventListener('click', () => changed([]))
  const fields = PARTS.map(part => {
    const id = `offline-${part}`
    const box = h('input', { type: 'checkbox', 'data-part': part, autocomplete: 'off', 'aria-describedby': `${id}-status ${id}-size` })
    const label = h('span')
    const status = h('span', { id: `${id}-status`, class: 'offline-check' })
    const bytes = h('span', { id: `${id}-size`, class: 'offline-bytes' })
    const el = h('label', { class: 'offline-choice' }, box, label, status, bytes)
    box.addEventListener('change', () => {
      const next = fields.filter(field => field.box.checked).map(field => field.part)
      if (!next.includes('images') && next.includes('matte')) {
        if (part === 'matte') next.push('images')
        else next.splice(next.indexOf('matte'), 1)
      }
      changed(next)
    })
    return { part, el, box, label, bytes, status }
  })
  const group = (parts: readonly Part[]) => {
    const title = h('legend')
    const hint = h('p', { class: 'offline-hint' })
    const el = h('fieldset', {}, title, hint, ...fields.filter(f => parts.includes(f.part)).map(f => f.el))
    return { el, hint, title }
  }
  const sets = group(COLLECTIONS), langs = group(LANGUAGES), extra = group(['matte'])
  const includes = h('div', { class: 'offline-includes' })
  const summary = h('p', { class: 'offline-total', 'aria-live': 'polite', 'aria-atomic': 'true' })
  const el = h('div', { class: 'offline-picker', hidden: true },
    h('div', { class: 'offline-actions' }, full, clear), sets.el, langs.el, extra.el, includes, summary)
  function render(w: Words, rows: SizeRow[], selected: Part[], saved: Part[], disabled: boolean, pending: boolean) {
    const size = estimate(rows, selected)
    const all = estimate(rows, FULL)
    const complete = FULL.every(p => selected.includes(p)) && !selected.includes('matte')
    full.textContent = w.full + (rows.length ? ` · ${formatBytes(all.total)}` : '')
    full.setAttribute('aria-pressed', String(complete))
    clear.textContent = w.clear
    full.disabled = disabled
    clear.disabled = disabled || !selected.length
    sets.title.textContent = w.sets; sets.hint.textContent = w.help
    langs.title.textContent = w.languages; langs.hint.textContent = w.recognition
    extra.title.textContent = w.extra; extra.hint.textContent = w.separate
    extra.el.hidden = !rows.some(row => row.groups.includes('matte'))
    for (const { part, box, label, status, bytes } of fields) {
      box.checked = selected.includes(part)
      box.disabled = disabled
      box.setAttribute('aria-label', w.labels[part])
      label.textContent = w.labels[part]
      const alone = estimate(rows, [part])
      status.textContent = !saved.length ? '' : !saved.includes(part) ? w.notSaved : alone.download ? w.incomplete : w.saved
      const next = new Set(selected)
      if (box.checked) {
        next.delete(part)
        if (part === 'images') next.delete('matte')
      } else {
        next.add(part)
        if (part === 'matte') next.add('images')
      }
      const diff = estimate(rows, [...next]).total - size.total
      const own = rows.reduce((n, row) => !row.engine && row.groups.includes(part) ? n + row.bytes : n, 0)
      bytes.textContent = rows.length
        ? `${formatBytes(own)} · ${diff < 0 ? '−' : '+'}${formatBytes(Math.abs(diff))}` : ''
    }
    includes.hidden = !rows.length
    includes.replaceChildren(h('strong', {}, w.included),
      h('span', {}, `${w.shared}: ${formatBytes(size.shared)} ✓`),
      ...engines.map(engine => h('span', { 'data-included': String(!!size.engines[engine]) },
        `${w[engine]}: ${formatBytes(all.engines[engine])}${size.engines[engine] ? ' ✓' : ''}`)))
    const valid = COLLECTIONS.some(p => selected.includes(p))
    summary.textContent = !valid ? w.empty : pending ? w.checking : !rows.length ? w.noSizes :
      `${w.total}: ${formatBytes(size.total)} · ${w.add}: ${formatBytes(size.download)} · ${w.free}: ${formatBytes(size.remove)}`
    summary.dataset.bytes = String(size.total)
    summary.dataset.download = String(size.download)
  }
  return { el, render }
}

function toolStatus(w: Words, id: string | undefined, parts: Part[]) {
  const item = id && itemById(id)
  if (!item) return ''
  const languages = LANGUAGES.filter(lang => parts.includes(lang))
  const need = !COLLECTIONS.some(c => parts.includes(c) && inCategory(item, c)) ? w.labels[family(item)]
    : id === 'background' && !parts.includes('matte') ? w.labels.matte
      : (id === 'ocr' || id === 'image-to-text') && !languages.length ? w.needOcr : ''
  if (need) return `${w.unavailable}: ${need}.`
  if (['ocr', 'image-to-text', 'chains', 'workflows'].includes(item.id))
    return `${w.ocrReady}: ${languages.map(p => w.labels[p]).join(', ') || w.none}.`
  return ''
}

let initialSizes: Promise<SizeRow[]> | undefined

// Compact, one-click full copy on About and tool pages. Only #/offline
// exposes the editable picker, so it cannot interfere with a tool's form.
export function offlineControl(): { el: HTMLElement; dispose(): void } {
  const route = parseRoute(location.hash)
  const tool = route.name === 'utility' ? route.meta.id : route.name === 'tool' ? route.id : undefined
  let disposed = false, busy = false, edited = false, removed = false, removeFailed = false
  let generation = 0
  let checking = false
  let state: OfflineState | undefined
  let selected: Part[] = [...FULL]
  let savedParts: Part[] = []
  let rows: SizeRow[] = []
  let w = words(document.documentElement.lang)
  const text = h('p', { class: 'offline-status', role: 'status', 'aria-live': 'polite', 'data-state': 'idle' })
  const bar = h('progress', { max: 100, hidden: true })
  const make = h('button', { type: 'button', hidden: true })
  const remove = h('button', { type: 'button', hidden: true })
  const manage = h('a', { href: '#/offline', hidden: true })
  const total = h('span', { class: 'offline-bytes' })
  const panel = route.name === 'offline' ? picker(next => { selected = next; edited = true; render() }) : undefined
  const el = h('div', { class: 'offline', translate: 'no' }, text, bar, panel?.el,
    h('div', { class: 'offline-actions' }, make, remove, panel ? null : total, panel ? null : manage))

  function render() {
    const s = state
    if (disposed || !s) return
    const saved = s.kind === 'ready' || s.kind === 'missing' ? s : undefined
    const locked = busy || s.kind === 'downloading' || saved?.update === 'waiting' || saved?.update === 'installing'
    const unavailable = s.kind === 'unsupported'
    const update = saved?.update
    const changed = !sameSelection(savedParts, selected)
    const cleanup = s.kind === 'ready' && s.cleanupPending && !changed
    make.textContent = cleanup ? w.retryCleanup : s.kind === 'missing' ? w.again : s.kind === 'ready' ? w.change : w.make
    make.hidden = unavailable || s.kind === 'downloading' || (s.kind === 'ready' && !panel && !cleanup)
    make.disabled = unavailable || locked || !COLLECTIONS.some(p => selected.includes(p)) || (s.kind === 'ready' && !changed && !cleanup && !s.interrupted)
    remove.textContent = w.remove
    remove.hidden = !saved && s.kind !== 'downloading' && !(s.kind === 'off' && s.orphaned)
    remove.disabled = busy || s.kind === 'downloading'
    manage.textContent = w.manage
    manage.hidden = unavailable
    total.textContent = !savedParts.length && rows.length && !make.hidden ? `${w.full} · ${formatBytes(estimate(rows, FULL).total)}` : ''
    bar.hidden = s.kind !== 'downloading'
    bar.setAttribute('aria-label', w.progress)
    el.dataset.offline = s.kind
    if (update) el.dataset.update = update
    else delete el.dataset.update
    const error = removeFailed || s.kind === 'error' || s.kind === 'missing' || saved?.interrupted || saved?.cleanupPending || update === 'failed'
    text.dataset.state = error ? 'error' : s.kind === 'ready' ? 'done' : s.kind === 'downloading' ? 'busy' : 'idle'
    let msg: string
    if (s.kind === 'downloading') {
      if (s.percent === null) bar.removeAttribute('value')
      else bar.value = s.percent
      // Keep announcements to 10% steps.
      msg = w.downloading(s.percent === null ? null : Math.floor(s.percent / 10) * 10)
    } else {
      const hint = s.kind === 'ready' ? toolStatus(w, tool, s.parts) : ''
      const needs = hint.startsWith(w.unavailable)
      if (removeFailed) msg = w.removeFailed
      else if (removed && s.kind === 'off') msg = w.removed
      else if (s.kind === 'missing') msg = update === 'waiting' ? w.missingWaiting : update === 'installing' ? w.missingInstalling : w.missing
      else if (update === 'waiting') msg = w.updateWaiting
      else if (update === 'installing') msg = w.updateInstalling
      else if (saved?.interrupted) msg = w.interrupted
      else if (saved?.cleanupPending) msg = w.cleanupPending
      else if (update === 'failed') msg = w.updateFailed
      else msg = needs ? '' : w[s.kind]
      if (hint) msg = `${msg} ${hint}`.trim()
      if (needs) text.dataset.state = 'error'
    }
    if (text.textContent !== msg) text.textContent = msg
    if (panel) {
      panel.el.hidden = unavailable
      if (!unavailable) panel.render(w, rows, selected, savedParts, locked, checking && !rows.length)
    }
  }

  function show(s: OfflineState) {
    if (disposed) return
    if (state?.kind === 'downloading' && s.kind === 'downloading' && s.percent !== null) {
      state = s
      bar.value = s.percent
      const msg = w.downloading(Math.floor(s.percent / 10) * 10)
      if (text.textContent !== msg) text.textContent = msg
      return
    }
    state = s
    if (s.kind === 'unsupported') updates?.dispose()
    if (s.kind === 'ready' || s.kind === 'missing') {
      if (s.rows) rows = s.rows
      savedParts = s.parts ?? []
      // Never preselect collections in the picker after losing the record.
      // Compact pages still offer their explicit full-app shortcut.
      if (!edited) selected = savedParts.length || panel ? [...savedParts] : [...FULL]
    } else if (s.kind === 'off') {
      savedParts = []
      rows = rows.map(row => ({ ...row, saved: false }))
      if (!edited) selected = [...FULL]
    }
    if (s.kind === 'off' && !rows.length && (panel || route.name === 'about' || tool)) {
      checking = true
      initialSizes ??= offlineSizes().catch(() => { initialSizes = undefined; return [] })
      void initialSizes.then(sizes => {
        checking = false
        if (!disposed && state?.kind === 'off') { rows = sizes; render() }
      })
    }
    render()
  }

  make.addEventListener('click', async () => {
    if (busy || make.disabled) return
    generation++
    busy = true; removed = false; removeFailed = false
    const intent = state?.kind === 'ready' && state.cleanupPending && sameSelection(savedParts, selected) ? 'cleanup'
      : state?.kind === 'ready' || state?.kind === 'missing' ? 'edit' : 'create'
    const result = await enableOffline(s => { if (s.kind === 'downloading') show(s) }, selected, intent, updates?.observe)
    busy = false
    if (result.kind === 'ready' && (intent === 'cleanup' || sameSelection(selected, result.parts))) edited = false
    show(result)
  })
  remove.addEventListener('click', async () => {
    if (busy) return
    generation++
    busy = true; render()
    try {
      await removeOffline()
      updates?.observe()
      edited = false; removed = true; removeFailed = false
      state = { kind: 'off' }
    } catch { removeFailed = true }
    busy = false
    if (state) show(state)
  })
  const refresh = () => {
    if (busy || disposed) return
    const mine = ++generation
    const current = () => !busy && !disposed && generation === mine
    void offlineState(reg => { if (current()) updates?.observe(reg) }).then(s => { if (current()) show(s) })
  }
  const observer = new MutationObserver(() => { w = words(document.documentElement.lang); render() })
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  const updates = watchUpdates(refresh)
  if (updates) refresh()
  else show({ kind: 'unsupported' })
  return { el, dispose() { disposed = true; updates?.dispose(); observer.disconnect() } }
}
