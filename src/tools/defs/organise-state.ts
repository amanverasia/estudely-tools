// Pure workspace edits for the Organise pages tool: lists of items in, new
// lists (and undo history) out, so the edits can be tested without a DOM.
// An item is one page of the output; `page: null` is a blank page. The form
// in organise.ts owns the ids (via the nextId it passes) and the rendering.

export interface WorkspaceItem {
  readonly id: number
  readonly source: number            // which selected PDF the page comes from
  readonly page: number | null       // 0-based page in that PDF, or null for a blank
  readonly rotation: number          // extra turn in degrees (0, 90, 180 or 270)
  readonly width?: number            // blank pages only, in points
  readonly height?: number           // blank pages only, in points
}

const norm = (r: number) => ((r % 360) + 360) % 360

/** Turns each chosen page by `delta` degrees more (clockwise when positive). */
export function rotateItems(items: WorkspaceItem[], ids: Set<number>, delta: number): WorkspaceItem[] {
  return items.map(it => (ids.has(it.id) ? { ...it, rotation: norm(it.rotation + delta) } : it))
}

/** Copies each chosen page, the copy landing right behind its original. */
export function duplicateItems(items: WorkspaceItem[], ids: Set<number>, nextId: () => number): WorkspaceItem[] {
  const out: WorkspaceItem[] = []
  for (const it of items) {
    out.push(it)
    if (ids.has(it.id)) out.push({ ...it, id: nextId() })
  }
  return out
}

/** Drops the chosen pages. */
export function deleteItems(items: WorkspaceItem[], ids: Set<number>): WorkspaceItem[] {
  return items.filter(it => !ids.has(it.id))
}

/**
 * Reverses the order. With no choice (or an empty one) the whole workspace
 * reverses; with a choice, only the chosen pages swap places among the
 * slots they already occupy, so the rest of the order is undisturbed.
 */
export function reverseItems(items: WorkspaceItem[], ids?: Set<number>): WorkspaceItem[] {
  if (!ids?.size) return [...items].reverse()
  const chosen = items.filter(it => ids.has(it.id))
  return items.map(it => (ids.has(it.id) ? chosen.pop()! : it))
}

/** Moves the chosen pages as one block: one step earlier/later, or to the start/end. */
export function moveItems(items: WorkspaceItem[], ids: Set<number>, where: 'earlier' | 'later' | 'start' | 'end'): WorkspaceItem[] {
  if (!ids.size) return items
  if (where === 'start' || where === 'end') {
    const block = items.filter(it => ids.has(it.id))
    const rest = items.filter(it => !ids.has(it.id))
    return where === 'start' ? [...block, ...rest] : [...rest, ...block]
  }
  const out = [...items]
  if (where === 'later') {
    for (let i = out.length - 2; i >= 0; i--) {
      if (ids.has(out[i]!.id) && !ids.has(out[i + 1]!.id)) { const t = out[i]!; out[i] = out[i + 1]!; out[i + 1] = t }
    }
  } else {
    for (let i = 1; i < out.length; i++) {
      if (ids.has(out[i]!.id) && !ids.has(out[i - 1]!.id)) { const t = out[i]!; out[i] = out[i - 1]!; out[i - 1] = t }
    }
  }
  return out
}

/** Moves one page to a new position (drag and drop). */
export function moveItemTo(items: WorkspaceItem[], id: number, toIndex: number): WorkspaceItem[] {
  const from = items.findIndex(it => it.id === id)
  if (from < 0) return items
  const out = [...items]
  const [it] = out.splice(from, 1)
  out.splice(Math.max(0, Math.min(toIndex, out.length)), 0, it!)
  return out
}

/** Inserts items at a position (clamped to the ends). */
export function insertItems(items: WorkspaceItem[], at: number, news: WorkspaceItem[]): WorkspaceItem[] {
  const pos = Math.max(0, Math.min(at, items.length))
  return [...items.slice(0, pos), ...news, ...items.slice(pos)]
}

/** Blank pages of the given size, ready to insert. */
export function blankItems(count: number, width: number, height: number, source: number, nextId: () => number): WorkspaceItem[] {
  return Array.from({ length: count }, () => ({ id: nextId(), source, page: null, rotation: 0, width, height }))
}

export interface WorkspaceSnapshot {
  items: WorkspaceItem[]
  selected: number[]
  active?: number | null
  anchor?: number | null
}

/** Undo/redo stacks over snapshots. commit() is called with the state before a change. */
export class WorkspaceHistory {
  private past: WorkspaceSnapshot[] = []
  private future: WorkspaceSnapshot[] = []
  constructor(private cap = 100) {}

  private snap(s: WorkspaceSnapshot): WorkspaceSnapshot {
    // Edits always replace changed items. Share immutable page records across history.
    return { ...s, items: [...s.items], selected: [...s.selected] }
  }

  commit(before: WorkspaceSnapshot) {
    this.past.push(this.snap(before))
    if (this.past.length > this.cap) this.past.shift()
    this.future = []
  }

  undo(current: WorkspaceSnapshot): WorkspaceSnapshot | null {
    const prev = this.past.pop()
    if (!prev) return null
    this.future.push(this.snap(current))
    return prev
  }

  redo(current: WorkspaceSnapshot): WorkspaceSnapshot | null {
    const next = this.future.pop()
    if (!next) return null
    this.past.push(this.snap(current))
    return next
  }

  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
}
