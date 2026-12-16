import { h } from '../../dom'
import { formatBytes } from '../../lib/bytes'
import { formatDocumentReport, LOCKED_REPORT, reportSections } from '../../lib/document-report'
import { outName } from '../../lib/names'
import type { ToolDef } from '../types'

const def: ToolDef<Record<string, never>> = {
  form() {
    return {
      el: h('p', { class: 'hint' }, 'Reads page sizes, fonts, permissions, form fields, attachments and document information. Nothing is changed; the findings are shown here and saved as a text report.'),
      read: () => ({}),
    }
  },
  async run({ files, ops, signal, progress, warn, detail }) {
    const f = files[0]!
    progress(0, 0, 'Inspecting the PDF…')
    const report = await ops.run('inspectDocument', [f.bytes], signal)
    if (report.encrypted) warn(LOCKED_REPORT)
    const sections = reportSections(report)
    sections[0]!.lines.push(`File size: ${formatBytes(f.size)}`)
    detail?.(h('div', { class: 'inspect-report' }, ...sections.map(({ title, lines }) =>
      h('section', { class: 'inspect-section' }, h('h3', {}, title), h('ul', {}, ...lines.map(line => h('li', {}, line)))))))
    const txt = formatDocumentReport(report, f.name, sections)
    return [{ name: outName(f.name, 'report', 'txt'), type: 'text/plain;charset=utf-8', bytes: new TextEncoder().encode(txt) }]
  },
}
export default def
