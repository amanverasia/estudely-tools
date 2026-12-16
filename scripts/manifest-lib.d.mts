// Type declarations so src/*.test.ts can import the plain-JS checker under strict TypeScript.
import type { AssetInfo } from './precache-lib.mjs'

export const MAX_FILES: number
export const MAX_BYTES: number
export const REMOTE_FETCH: RegExp
export const ALLOWED_HOSTS: Set<string>
export function unknownHosts(text: string): string[]
export function checkFiles(
  files: { path: string; bytes: number }[],
  readText: (path: string) => string,
): string[]
export const KILL_SWITCH: string
export function checkServiceWorker(swSource: string | null, files: AssetInfo[]): string[]
