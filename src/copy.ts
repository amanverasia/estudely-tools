import { formatBytes } from './lib/bytes'

export const PRIVACY_LINE = 'Processing happens on your device. Your files are not uploaded.'
export const SELECT_LABEL = 'Select files'
export const LARGE_FILE_WARN_BYTES = 100 * 1024 * 1024
export const LARGE_FILE_WARN = (bytes: number) => `These files add up to ${formatBytes(bytes)}. Processing happens in your browser’s memory and may be slow or fail on a phone or a small laptop. Try fewer files or pages at a time.`
