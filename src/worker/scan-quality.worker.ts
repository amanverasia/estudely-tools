import { assessScan } from '../lib/scan-quality'
import type { RgbaImage } from '../lib/scan-pixels'

declare const self: DedicatedWorkerGlobalScope

// A disposable worker: stopping advice must never cancel an export or an
// in-flight corner adjustment in the tools' shared operations worker.
self.onmessage = ({ data }: MessageEvent<RgbaImage[]>) => self.postMessage(data.map(assessScan))
