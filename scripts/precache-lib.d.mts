// Type declarations so src/*.test.ts can import the plain-JS precache helpers under strict TypeScript.
export type PrecacheEntry = { url: string; bytes: number; sha: string; core?: 'relaxedsimd' | 'simd' | 'plain' }
export type PrecacheList = { version: string; entries: PrecacheEntry[] }
export function isPrecachePath(path: string): boolean
export function precacheList(
  files: { path: string; bytes: number; sha256: string }[],
  sha256: (text: string) => string,
): PrecacheList
export const PLACEHOLDER: RegExp
export function injectPrecache(swSource: string, list: PrecacheList): string
export function readPrecache(swSource: string): PrecacheList | null | undefined
