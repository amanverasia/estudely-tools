import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Two Playwright runs at once wipe each other's test-results/ and fail with ENOENT errors that look
// like app bugs. The first run holds this lock; a second one stops with a clear message.
const LOCK = join(tmpdir(), 'tools-esdy-e2e.lock')

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM' }
}

export default function setup() {
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, 'utf8'))
    if (pid && pid !== process.pid && alive(pid)) throw new Error(`Another Playwright run (pid ${pid}) is using this project. Wait for it, or stop it, and run again.`)
  }
  writeFileSync(LOCK, String(process.pid))
  return () => { try { if (readFileSync(LOCK, 'utf8') === String(process.pid)) rmSync(LOCK) } catch { /* already gone */ } }
}
