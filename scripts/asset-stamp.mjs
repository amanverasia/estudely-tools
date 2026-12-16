// Lets the asset copy scripts skip their work when nothing they copy from has changed.
// The stamp lives under node_modules/.cache (never under public/, which ships).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const dir = fileURLToPath(new URL('../node_modules/.cache/esdy-assets/', import.meta.url))
const file = name => join(dir, `${name}.stamp`)

/** True when the stamp for `name` equals `value` and `output` still exists. */
export function upToDate(name, value, output) {
  return existsSync(output) && existsSync(file(name)) && readFileSync(file(name), 'utf8') === value
}

export function writeStamp(name, value) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(file(name), value)
}
