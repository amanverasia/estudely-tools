import type { InputFile } from '../job/task'
import type { OpsClient } from '../job/ops-client'
export type ToolId =
  | 'merge' | 'split' | 'extract' | 'delete' | 'reorder' | 'rotate' | 'images-to-pdf' | 'pdf-to-images'
  | 'ocr' | 'watermark' | 'page-numbers' | 'compress' | 'protect' | 'unlock' | 'organise' | 'crop'
  | 'resize' | 'n-up' | 'booklet' | 'interleave' | 'split-bookmarks' | 'blank-pages' | 'pdf-to-text'
  | 'inspect' | 'metadata' | 'extract-images' | 'attachments' | 'flatten' | 'fill-forms' | 'editor'
  | 'image-watermark' | 'compare' | 'deskew' | 'photo-scan' | 'submission' | 'workflows' | 'reader'
  | 'search' | 'duplicates' | 'split-size' | 'split-spreads' | 'contact-sheet' | 'bookmarks' | 'tables' | 'repair'
export interface ToolMeta {
  id: ToolId
  title: string
  blurb: string
  group: 'Organise' | 'Convert' | 'Edit' | 'Secure'
  accept: 'pdf' | 'image' | 'mixed'
  multiple: boolean
  minFiles: number
  maxFiles?: number
  warm: ('pdf' | 'qpdf')[]
  needsPageCount: boolean
  batch: boolean // several PDFs may be chosen; the tool then runs once per file
}
// bytes may be a Blob so large outputs (PDF -> images) need not sit in the JS heap.
export interface OutSpec { name: string; type: string; bytes: Uint8Array | Blob; protected?: boolean }
export interface ToolCtx { files: InputFile[]; ops: OpsClient; signal: AbortSignal; /* aborted when the person asks to stop early and keep what is done (only for tools with canFinishEarly) */ finish?: AbortSignal; progress(done: number, total: number, label?: string): void; /* non-blocking note shown with the results */ warn(message: string): void; /* extra content shown with the results, e.g. the recognised words; document text goes in the DOM only */ detail?(el: HTMLElement): void }
export interface ToolForm<O> {
  el: HTMLElement
  read(pageCount?: number): O /* throws ValidationError */
  /** Keep workspace edits when more sources are added. False requests a fresh form. */
  updateFiles?(files: InputFile[]): boolean
}
// The form context also carries `signal`: it is aborted when the form is
// rebuilt or the page is left, so page grids can stop rendering and free
// their thumbnails (deviation from the plan's Pick<ToolCtx, 'files'>).
// keepForm: the form does not depend on the file set, so reorder/add/remove keep the user's choices.
// canFinishEarly: the tool can return a partial result when `ctx.finish` aborts; the page then offers "Stop and keep what's done".
// dispose: called when the person leaves the tool, to stop anything the tool left running.
export interface ToolDef<O = unknown, FormCtx = Pick<ToolCtx, 'files' | 'signal'>> {
  keepForm?: boolean
  canFinishEarly?: boolean
  dispose?(): void
  form(ctx: FormCtx): ToolForm<O>
  run(ctx: ToolCtx, opts: O): Promise<OutSpec[]>
}
// Forms that inspect the document before Run use the same cancellable worker as the run.
export type WorkerFormTool<O = unknown> = ToolDef<O, Pick<ToolCtx, 'files' | 'signal' | 'ops'>>
