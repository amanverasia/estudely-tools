// The package's own .d.ts is incomplete (no FS.writeFile); this is the
// subset of the Emscripten module we actually use.
export interface QpdfModule {
  callMain(args: string[]): number
  FS: {
    writeFile(path: string, data: Uint8Array): void
    readFile(path: string): Uint8Array
    unlink(path: string): void
  }
}
export type QpdfFactory = (hooks: { printErr: (line: string) => void }) => Promise<QpdfModule>

// qpdf-wasm 0.3.0 ignores the Emscripten `print`/`printErr`/`wasmBinary`
// options: its build binds console.log/console.error once, synchronously, at
// the start of each factory call. To capture qpdf's messages we swap those two
// console methods only for that synchronous window, then restore them before
// awaiting. Callers pass `locateFile` (browser) instead of `wasmBinary`.
export function instantiateQpdf(
  create: (opts: object) => Promise<QpdfModule>,
  opts: object,
  printErr: (line: string) => void,
): Promise<QpdfModule> {
  const { log, error } = console
  console.log = () => {}
  console.error = (...a: unknown[]) => printErr(a.map(String).join(' '))
  try {
    return create({ ...opts, noInitialRun: true })
  } finally {
    console.log = log
    console.error = error
  }
}
