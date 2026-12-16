import type { Route } from '../router'

// Whether the page holds work that leaving would discard (selected files, results, a run
// in progress). The tool page registers a probe while it is mounted; main.ts asks it before
// an in-app link is followed and when the tab is closed or reloaded. Nothing is stored.
// Ordinary navigation can carry Home's selection with it. Branching from
// the workspace replaces that selection, so include drafts for that check.
type Probe = (replaceIntake: boolean, destination?: Route) => boolean
let probe: Probe = () => false

export function setDirtyProbe(fn: Probe | null): void { probe = fn ?? (() => false) }
export const isDirty = (replaceIntake = false, destination?: Route): boolean => probe(replaceIntake, destination)
export const LEAVE_MESSAGE = 'Leave this page? Your files and results stay only in this tab, so leaving clears them.'
