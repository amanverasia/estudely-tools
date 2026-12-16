import { h } from '../../dom'
import { type Pipeline, runPipeline, type Step } from '../../job/pipeline'
import type { SizeRequest } from '../../lib/handoff'
import { PAPER } from '../../lib/submission'
import { sourceFields, targetField } from '../../ui/pipeline-fields'
import { sizeOptions } from '../../ui/size-request'
import type { ToolCtx, ToolDef } from '../types'

type SubmissionForm = Pick<ToolCtx, 'files' | 'signal'> & { sizeRequest?: SizeRequest }
const def: ToolDef<Pipeline, SubmissionForm> = {
  form({ files, sizeRequest }) {
    const sources = sourceFields(files)
    sources.el.hidden = !files.length
    const fit = h('input', { type: 'checkbox' })
    const target = targetField(true)
    const preset = () => target.el.querySelector<HTMLInputElement>('input[type=radio]:checked')!
    const defaultKB = Number(preset().value)
    const custom = target.el.querySelector<HTMLInputElement>('input[type=number]')!
    const { el, strict } = sizeOptions(request => {
      if (!request) custom.value = custom.defaultValue
      target.setKB(request?.maxKB ?? defaultKB)
      return preset().value === 'custom' ? custom : preset()
    }, sizeRequest)
    return {
      el: h('div', {}, sources.el,
        h('div', { class: 'field' },
          h('label', { class: 'choice' }, fit, 'Fit all pages to A4'),
          h('span', { class: 'hint' }, 'Centre each page on portrait A4 without stretching it. This may leave blank margins.')),
        target.el, el,
        h('p', { class: 'hint' }, 'Compression runs only if needed. Check the result for readability and any other requirements of the receiving site.')),
      updateFiles(inputs) {
        sources.el.hidden = !inputs.length
        return sources.updateFiles(inputs)
      },
      read() {
        const steps: Step[] = []
        if (fit.checked) steps.push({ kind: 'resize', options: { width: PAPER.a4[0], height: PAPER.a4[1], mode: 'fit' } })
        // The compressor and final check both take an inclusive byte ceiling.
        const bytes = target.read()! - Number(strict.checked)
        steps.push({ kind: 'compress', options: { quality: 0.7, maxDpi: 150, target: bytes } })
        return { sources: sources.read(), steps }
      },
    }
  },
  run: (ctx, plan) => runPipeline(ctx, plan, 'submission'),
}
export default def
