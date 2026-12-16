// Type declarations so src/*.test.ts can import the plain-JS precache helpers under strict TypeScript.
export type AssetInfo = { path: string; bytes: number; sha256: string; decodedSha?: string }
export type PrecacheEntry = {
  url: string; bytes: number; sha: string; groups: string[]; engine?: string
  decodedSha?: string; core?: 'relaxedsimd' | 'simd' | 'plain'
}
export type PrecacheList = { version: string; policy: string; entries: PrecacheEntry[]; probes: [string, number[]][] }
export function isPrecachePath(path: string): boolean
export function precacheUrl(path: string): string
export function assetInfo(path: string, data: Uint8Array): AssetInfo
export function precacheList(files: (AssetInfo & { groups?: string[]; engine?: string })[]): PrecacheList
export const PLACEHOLDER: RegExp
export const KILL_SWITCH: string
export function isKillSwitch(source: string): boolean
export function injectPrecache(swSource: string, list: PrecacheList): string
export function readPrecache(swSource: string): PrecacheList | null | undefined
