import { readFileSync, readdirSync } from 'node:fs'

// Peak memory of the browser, sampled from /proc (Linux only): the sum of
// proportional set size (Pss; RSS if smaps_rollup is unreadable) over every
// descendant of this test worker. It covers the browser, renderer, GPU and
// utility processes, so it includes workers, wasm and Blobs, unlike
// performance.memory (JS heap only). A sampled peak is a lower bound.
function tree(root: number): number[] {
  const kids = new Map<number, number[]>()
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue
    try {
      const stat = readFileSync(`/proc/${d}/stat`, 'utf8')
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
      const list = kids.get(ppid) ?? []
      list.push(Number(d)); kids.set(ppid, list)
    } catch { /* process exited */ }
  }
  const out: number[] = []
  const walk = (p: number) => { for (const c of kids.get(p) ?? []) { out.push(c); walk(c) } }
  walk(root)
  return out
}

function kib(pid: number): number {
  try {
    const m = /^Pss:\s+(\d+) kB/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))
    if (m) return Number(m[1])
  } catch { /* fall through */ }
  try { return Number(readFileSync(`/proc/${pid}/statm`, 'utf8').split(' ')[1]) * 4 } catch { return 0 }
}

export function sampleMemory(intervalMs = 150) {
  // Keep the workload runnable on macOS and Windows. A missing /proc
  // measurement is unknown, not a measured zero.
  if (process.platform !== 'linux') return { stop: () => null }
  let peak = 0
  const sample = () => { let t = 0; for (const p of tree(process.pid)) t += kib(p); if (t > peak) peak = t }
  sample()
  const timer = setInterval(sample, intervalMs)
  return { stop: () => { clearInterval(timer); sample(); return Math.round(peak / 1024) } } // MiB
}
