import { type Replacement, replaceText } from './text-replace'

declare const self: DedicatedWorkerGlobalScope

self.onmessage = ({ data }: MessageEvent<Replacement>) => self.postMessage(replaceText(data))
