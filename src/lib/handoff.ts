export interface SizeRequest { minKB?: number; maxKB: number; strictMax: boolean }
export interface SizeOffer { id: 'target-size' | 'form-photo' | 'signature' | 'submission'; settings: SizeRequest }

// One tab, one navigation. Only a reviewed offer carries typed limits; the
// query itself never leaves the finder. A different destination drops both
// the limits and the files chosen for them.
let pending: { files: File[]; draft?: string; offer?: SizeOffer } = { files: [] }

export function setPending(files: File[], draft?: string, offer?: SizeOffer): void {
  pending = { files: files.slice(), draft, offer }
}
export function takeIntake(id?: string): { files: File[]; draft?: string; sizeRequest?: SizeRequest } {
  const { files, draft, offer } = pending
  clearPending()
  if (offer && offer.id !== id) return { files: [] }
  return { files, draft, sizeRequest: offer?.settings }
}
export function takePending(): File[] { return takeIntake().files }
export function clearPending(): void { pending = { files: [] } }

// The palette outlives each page. Ask the mounted page for its current ordered
// selection only at the explicit action, never while someone is typing.
let selection: (() => File[]) | undefined
export function offerSelection(read: () => File[], signal?: AbortSignal) {
  selection = read
  const release = () => { if (selection === read) selection = undefined }
  signal?.addEventListener('abort', release, { once: true })
  return release
}
export function selectedForOffer() { return selection?.() ?? [] }

// A new File, PDF input buffer or workspace slice can still be the same
// document. Carry restrictions by identity, never by name or content hash.
// Values contain no files or user data and cannot keep the source alive.
export interface HandoffRules {
  privateCode?: boolean
  binaryText?: boolean
  jsonRecords?: boolean
  part?: { group: symbol; index: number; total: number }
}
const rules = new WeakMap<object, HandoffRules>()
export const handoffRules = (file: object) => rules.get(file)
export function carryRules<T extends object>(from: object, to: T) {
  const value = rules.get(from)
  if (value) rules.set(to, value)
  return to
}
export function setHandoffRules(file: object, value: HandoffRules) { rules.set(file, value) }
