import type { Plugin } from 'vite'
export const CDN_PREFIX: string
export const DEAD_PATH: string
export function stripCdn(code: string, expected: number, label: string): string
export function tesseractNoCdn(): Plugin
