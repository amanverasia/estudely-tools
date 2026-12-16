import type { SafetyReport } from '../lib/pdf-safety'
import { abortable } from '../lib/abortable'
import { carryRules } from '../lib/handoff'
import { uniqueNames } from '../lib/names'
export interface InputFile { id: string; name: string; size: number; type: string; bytes: Uint8Array; pageCount?: number; safety?: SafetyReport }
// Outputs keep only a Blob (browser-managed) and its size, never a second copy as bytes.
export interface OutputFile { name: string; type: string; size: number; blob: Blob; url: string; protected?: boolean }

let seq = 0

// Task holds one tool run's data in memory only. Nothing here is persisted;
// clear() drops every reference and revokes every object URL it created.
export class Task {
  inputs: InputFile[] = []
  outputs: OutputFile[] = []
  // Bumped by clear(); an addFiles that started earlier discards its result.
  generation = 0

  async addFiles(files: File[], signal?: AbortSignal, progress?: (index: number) => void): Promise<InputFile[]> {
    const gen = this.generation
    const added: InputFile[] = []
    for (const [i, f] of files.entries()) {
      progress?.(i)
      const bytes = new Uint8Array(await (signal ? abortable(f.arrayBuffer(), signal) : f.arrayBuffer()))
      if (gen !== this.generation || signal?.aborted) return []
      added.push(carryRules(f, { id: `f${++seq}`, name: f.name, size: f.size, type: f.type, bytes }))
    }
    if (gen !== this.generation) return []
    this.inputs.push(...added)
    return added
  }

  remove(id: string) { this.inputs = this.inputs.filter(f => f.id !== id) }

  move(id: string, to: number) {
    const i = this.inputs.findIndex(f => f.id === id)
    if (i < 0) return
    const [f] = this.inputs.splice(i, 1)
    this.inputs.splice(Math.max(0, Math.min(to, this.inputs.length)), 0, f!)
  }

  setOutputs(out: { name: string; type: string; bytes: Uint8Array | Blob; protected?: boolean }[]): OutputFile[] {
    this.clearOutputs()
    const names = uniqueNames(out.map(o => o.name))
    this.outputs = out.map((o, i) => {
      const blob = o.bytes instanceof Blob && o.bytes.type === o.type ? o.bytes : new Blob([o.bytes as BlobPart], { type: o.type })
      return { name: names[i]!, type: o.type, size: blob.size, blob, url: URL.createObjectURL(blob), protected: o.protected }
    })
    return this.outputs
  }

  clearOutputs() {
    for (const o of this.outputs) URL.revokeObjectURL(o.url)
    this.outputs = []
  }

  clear() { this.generation++; this.clearOutputs(); this.inputs = [] }
}
