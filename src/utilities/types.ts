import type { OpsClient } from '../job/ops-client'
import type { SizeRequest } from '../lib/handoff'
import type { Utility } from '../tools/catalog'
import type { OutSpec } from '../tools/types'

export interface Run {
  files: File[]
  text: string
  signal: AbortSignal
  /** Interactive details can outlive the run, until results are replaced. */
  resultSignal?: AbortSignal
  ops: OpsClient
  progress(message: string, done?: number, total?: number): void
  note(message: string): void
  detail(el: HTMLElement): void
}

export interface Editor {
  id: Utility['id']
  options: HTMLElement
  text: HTMLTextAreaElement
  signal: AbortSignal
  /** Initial size limits explicitly chosen in search. Clear starts with defaults. */
  sizeRequest?: SizeRequest
  changed(): void
  /** Explicit capture uses the same selection lifecycle as the file picker. */
  acceptFiles?(files: File[]): void
}

export interface Operation {
  run(ctx: Run): Promise<OutSpec[]>
  selection?(files: File[]): void
  /** Return a safe, actionable message for an invalid combination of options. */
  validate?(): string | undefined
}
export type Setup = (editor: Editor) => Operation

export function textOutput(text: string, name = 'result.txt', type = 'text/plain'): OutSpec {
  return { name, type, bytes: new Blob([text], { type }) }
}
