import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { injectPrecache, isKillSwitch } from '../scripts/precache-lib.mjs'
import { CACHE_PREFIX, CHANNEL, enableOffline, FULL, type OfflineState, type Part, removeOffline } from './offline'

// Run the real worker against synthetic versioned assets, including the
// service-worker-only fetch and Cache.put failures page routing cannot fake.
const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
const origin = 'https://tools.test'
const meta = '/sw-precache.json'
const model = '/models/matte.json'
const main = '/assets/index-main.js'
const style = '/assets/index-shell.css'
const theme = '/theme-init.js'
const english = '/ocr/lang/eng.traineddata.gz'
const shell = (version: string) => `<!doctype html><html><head><title>${version}</title>
<script src="${theme}"></script><script type="module" crossorigin src="${main}"></script>
<link rel="stylesheet" crossorigin href="${style}"></head><body><div id="app"></div></body></html>`
const url = (path: string) => origin + path
const pathOf = (key: string | Request) => typeof key === 'string' ? key : new URL(key.url).pathname
const sha = (body: string | Uint8Array) => createHash('sha256').update(body).digest('hex').slice(0, 16)
const groups = new Map<string, Part[]>([
  ['/', []], [main, []], [style, []], [theme, []], ['/text.js', ['text']], ['/qr.js', ['qr']], ['/shared.js', ['text', 'qr']],
  ['/images.js', ['images']], [model, ['matte']], ['/ocr/core.js', ['eng', 'hin', 'guj']],
  [english, ['eng']], ['/ocr/hin', ['hin']], ['/ocr/guj', ['guj']],
])

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { release, wait }
}

// One origin-wide FIFO per name, shared by the page and all worker versions.
// These tests never need parallel readers, so serialize shared reads too.
function lockManager() {
  const queues = new Map<string, Promise<unknown>>()
  return {
    request<T>(name: string, ...args: [() => Promise<T>] | [object, () => Promise<T>]) {
      const action = args.length === 1 ? args[0] : args[1]
      const next = (queues.get(name) ?? Promise.resolve()).then(action)
      queues.set(name, next.catch(() => {}))
      return next
    },
  }
}

function browser() {
  const locks = lockManager()
  const storage = new Map<string, Map<string, Response>>()
  const downloads: string[] = []
  const failed = new Set<string>()
  const corrupt = new Set<string>()
  const failPut = new Set<string>()
  const failDelete = new Set<string>()
  const caches = {
    keys: async () => [...storage.keys()],
    has: async (name: string) => storage.has(name),
    delete: async (name: string) => storage.delete(name),
    match: async (path: string, { cacheName }: { cacheName: string }) => storage.get(cacheName)?.get(path)?.clone(),
    open: async (name: string) => {
      const data = storage.get(name) ?? new Map<string, Response>()
      storage.set(name, data)
      return {
        match: async (path: string) => data.get(path)?.clone(),
        keys: async () => [...data.keys()].map(path => new Request(url(path))),
        delete: async (key: string | Request) => {
          if (failDelete.has(pathOf(key))) throw new Error('delete failed')
          return data.delete(pathOf(key))
        },
        put: async (key: string | Request, body: Response) => {
          if (failPut.has(pathOf(key))) throw new Error('quota')
          data.set(pathOf(key), body)
        },
      }
    },
  }
  function worker(version: string, replacing = false, { html = shell(version), language = 'English v1', policy = sha('headers') } = {}) {
    const name = CACHE_PREFIX + version
    const compressed = Uint8Array.from(gzipSync(language))
    const body = (path: string) => path === '/' ? html : path === english ? compressed : path
    const entries = [...groups].map(([path, groups]) => ({
      url: path, groups, bytes: body(path).length, sha: sha(body(path)), decodedSha: path === english ? sha(language) : undefined,
    }))
    const list = { version, policy, entries, probes: [] }
    const responses = new Map<string, { body: string; headers?: Record<string, string> }>()
    const handlers = new Map<string, (event: object) => void>()
    const registration = { active: replacing, waiting: false, installing: false }
    runInNewContext(injectPrecache(source, list), {
      self: { addEventListener: handlers.set.bind(handlers), navigator: { locks }, location: { origin }, registration, clients: { claim: async () => {} } },
      caches, crypto, URL, Request, Response, AbortSignal,
      // Skip the network retry delays, but keep the real port timeout.
      setTimeout: (callback: () => void, ms: number) => ms < 10_000 ? callback() : setTimeout(callback, ms),
      clearTimeout,
      BroadcastChannel: class { postMessage() {} close() {} },
      fetch: async (key: string | Request) => {
        const path = pathOf(key)
        downloads.push(path)
        if (failed.has(path)) throw new Error('offline')
        const override = responses.get(path)
        const response = new Response(corrupt.has(path) ? 'partial' : override?.body ?? body(path), { headers: override?.headers })
        return Object.defineProperties(response, { url: { value: url(path) }, type: { value: 'basic' } })
      },
    })
    async function send<T>(type: string, data?: object, channel?: MessagePort) {
      let pending: Promise<unknown> | undefined, result!: T
      const port = {
        onmessage: null as ((e: object) => void) | null,
        postMessage(m: T & { type?: string }) {
          if (m.type === 'confirm') port.onmessage?.({ data: { type: 'confirmed' } })
          else result = m
        },
      }
      handlers.get(type)!({ data, ports: [channel ?? port], waitUntil: (p: Promise<unknown>) => { pending = p } })
      await pending
      return result
    }
    return {
      name, registration, responses,
      keys: () => [...storage.get(name)?.keys() ?? []].sort(),
      install: () => send('install'),
      activate: async () => { await send('activate'); registration.active = true },
      inspect: () => send<OfflineState>('message', { type: 'inspect' }),
      save: (parts: readonly string[]) => send<{ type: string }>('message', { type: 'save', parts }),
      message: (data: object, port: MessagePort) => send('message', data, port),
      response: (path: string, options?: RequestInit) => {
        let response: Promise<Response> | undefined
        handlers.get('fetch')!({ request: new Request(new URL(path, origin), options), respondWith: (p: Promise<Response>) => { response = p } })
        return response
      },
    }
  }
  return { storage, caches, downloads, failed, corrupt, failPut, failDelete, worker, locks }
}

type Browser = ReturnType<typeof browser>

// Exercise the page API and the real worker together over MessageChannel.
// The old worker remains active in controlled tabs even after unregister.
function connect(b: Browser, sw: ReturnType<Browser['worker']>) {
  let registered = sw.registration.active
  const posted = gate()
  const worker = {
    state: 'activated', scriptURL: url('/sw.js'), addEventListener() {}, removeEventListener() {},
    postMessage(data: { type: string }, [port]: [MessagePort]) {
      void sw.message(data, port)
      if (data.type === 'save') posted.release()
    },
  }
  const registration = {
    active: worker, scope: url('/'),
    unregister: vi.fn(async () => { registered = false; return true }),
  }
  const serviceWorker = {
    getRegistration: vi.fn(async () => registered ? registration : undefined),
    getRegistrations: vi.fn(async () => registered ? [registration] : []),
    register: vi.fn(async () => {
      await sw.install(); await sw.activate()
      registered = true
      return registration
    }),
  }
  vi.stubGlobal('navigator', { locks: b.locks, serviceWorker })
  vi.stubGlobal('location', { origin })
  vi.stubGlobal('caches', b.caches)
  vi.stubGlobal('BroadcastChannel', class { postMessage() {} close() {} })
  return { serviceWorker, registration, posted }
}

describe.skipIf(isKillSwitch(source))('offline actions across tabs', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('orders a queued edit after removal without re-registering or using the old worker', async () => {
    const b = browser(), sw = b.worker('aaaaaaaaaaaaaaaa')
    await sw.install(); await sw.activate(); await sw.save(['images', 'matte'])
    const { serviceWorker } = connect(b, sw)
    const started = gate(), resume = gate()
    const original = b.caches.delete
    vi.spyOn(b.caches, 'delete').mockImplementationOnce(async name => {
      started.release()
      await resume.wait
      return original(name)
    })
    const removing = removeOffline()
    await started.wait
    const queued = enableOffline(() => {}, ['qr'], 'edit')
    await Promise.resolve()
    expect(serviceWorker.getRegistration).not.toHaveBeenCalled()
    resume.release()
    await removing
    expect(await queued).toEqual({ kind: 'off' })
    expect(serviceWorker.register).not.toHaveBeenCalled()
    expect(b.storage.size).toBe(0)
  })

  it('lets first installation and a save finish before a second tab unregisters and clears the copy', async () => {
    const b = browser(), sw = b.worker('aaaaaaaaaaaaaaaa')
    const { serviceWorker, registration, posted } = connect(b, sw)
    const saving = enableOffline(() => {}, ['images', 'matte'])
    await posted.wait
    const removing = removeOffline()
    await Promise.resolve()
    expect(serviceWorker.getRegistrations).not.toHaveBeenCalled()
    expect(await saving).toMatchObject({ kind: 'ready', parts: ['images', 'matte'] })
    await removing
    expect(registration.unregister).toHaveBeenCalledOnce()
    expect(b.storage.size).toBe(0)
  })

  it('rejects a message stranded behind removal even if the old worker still controls a page', async () => {
    const b = browser(), sw = b.worker('aaaaaaaaaaaaaaaa')
    await sw.install(); await sw.activate(); await sw.save(['qr'])
    const { registration, posted } = connect(b, sw)
    const open = vi.spyOn(b.caches, 'open')
    b.downloads.length = 0
    // Simulate a lost page lock: removal already holds the worker lock
    // when an old tab's message arrives. Leave registration.active intact.
    const removing = b.locks.request(CHANNEL, async () => {
      await posted.wait
      await registration.unregister()
      await b.caches.delete(sw.name)
    })
    const saving = enableOffline(() => {}, ['images', 'matte'], 'edit')
    await removing
    expect(await saving).toEqual({ kind: 'off' })
    expect(open).not.toHaveBeenCalled()
    expect(b.downloads).toEqual([])
    expect(b.storage.size).toBe(0)
  })

  it('distinguishes a failed commit from failed cleanup and retries it without downloading again', async () => {
    const b = browser(), sw = b.worker('aaaaaaaaaaaaaaaa')
    await sw.install(); await sw.activate(); await sw.save(['images', 'matte'])
    connect(b, sw)
    const change = () => enableOffline(() => {}, ['qr'], 'edit')
    b.failPut.add(meta)
    expect(await change()).toMatchObject({ kind: 'ready', parts: ['images', 'matte'], interrupted: true })
    expect(sw.keys()).not.toContain('/qr.js')
    expect(await (await sw.response(model))!.text()).toBe(model)

    b.failPut.clear()
    b.failDelete.add(model)
    const committed = await change()
    expect(committed).toMatchObject({ kind: 'ready', parts: ['qr'], cleanupPending: true })
    expect(committed).not.toHaveProperty('interrupted')
    expect(sw.keys()).toContain(model)
    b.failed.add(model)
    b.failed.add('/qr.js')
    await expect(sw.response(model)).rejects.toThrow('offline')
    expect(await (await sw.response('/qr.js'))!.text()).toBe('/qr.js')
    expect(await b.worker('aaaaaaaaaaaaaaaa', true).inspect()).toMatchObject({ kind: 'ready', parts: ['qr'], cleanupPending: true })

    b.downloads.length = 0
    b.failDelete.clear()
    b.failPut.add(meta) // freeing space must work without another metadata write
    const retry = () => enableOffline(() => {}, ['qr'], 'cleanup')
    expect(await retry()).toMatchObject({ kind: 'ready', parts: ['qr'], cleanupPending: false })
    expect(sw.keys()).not.toContain(model)
    expect(b.downloads).toEqual([])

    b.failPut.clear()
    await sw.save(['text']) // another tab changed the selection before a stale retry
    b.downloads.length = 0
    expect(await retry()).toMatchObject({ kind: 'ready', parts: ['text'] })
    expect(b.downloads).toEqual([])
  })
})

describe.skipIf(isKillSwitch(source))('selective service worker', () => {
  it('only accepts closed group IDs and never adds the model implicitly or through ordinary fetches', async () => {
    const b = browser(), sw = b.worker('aaaaaaaaaaaaaaaa')
    await sw.install(); await sw.activate()
    for (const parts of [[], ['qr', 'ESDY-LEAK-7f3a9c'], ['text', '/other.js'], ['matte'], ['ocr'], ['qr', 'qr']]) {
      expect(await sw.save(parts)).toEqual({ type: 'error' })
    }
    expect(b.downloads).toEqual([])
    expect(b.storage.size).toBe(0)
    expect(await sw.save(FULL)).toEqual({ type: 'saved' })
    expect(b.downloads).not.toContain(model)
    expect(sw.keys()).not.toContain(model)
    expect(sw.response('/other.js')).toBeUndefined()
    expect(sw.response('https://elsewhere.test/text.js')).toBeUndefined()
    expect(sw.response('/text.js', { method: 'POST' })).toBeUndefined()
    expect(sw.response('/text.js', { headers: { Range: 'bytes=0-1' } })).toBeUndefined()
    b.downloads.length = 0
    await sw.response(model)
    expect(b.downloads).toEqual([model])
    expect(sw.keys()).not.toContain(model)
    await sw.save([...FULL, 'matte'])
    expect(sw.keys()).toContain(model)
    await sw.save(['text'])
    expect(sw.keys()).toEqual(['/', main, style, '/shared.js', meta, '/text.js', theme])
    await b.caches.delete(sw.name)
    await sw.response('/text.js')
    expect(await sw.inspect()).toMatchObject({ kind: 'missing' })
    expect(b.storage.size).toBe(0)
  })

  it('keeps the commit through network, corrupt-body and quota failures, and repairs only missing files', async () => {
    const b = browser(), sw = b.worker('aaaaaaaaaaaaaaaa')
    await sw.install(); await sw.activate()
    b.failed.add('/qr.js')
    expect(await sw.save(['qr'])).toEqual({ type: 'error' })
    expect(b.storage.size).toBe(0)
    await sw.save(['text'])
    const before = sw.keys()
    for (const failures of [b.failed, b.corrupt, b.failPut]) {
      failures.add(failures === b.failPut ? meta : '/qr.js')
      expect(await sw.save(['qr', 'images'])).toEqual({ type: 'error' })
      expect(sw.keys()).toEqual(before)
      expect(await sw.inspect()).toMatchObject({ kind: 'ready', parts: ['text'] })
      failures.clear()
    }
    const cache = await b.caches.open(sw.name)
    await cache.put('/qr.js', new Response('/qr.js')) // power loss before writing META
    expect(await sw.inspect()).toMatchObject({ kind: 'ready', parts: ['text'], cleanupPending: true })
    b.downloads.length = 0
    await sw.response('/qr.js')
    expect(b.downloads).toEqual(['/qr.js']) // uncommitted files are not served
    await cache.delete('/shared.js')
    expect(await sw.inspect()).toMatchObject({ kind: 'missing', parts: ['text'] })
    b.downloads.length = 0
    await sw.save(['text'])
    expect(b.downloads).toEqual(['/shared.js'])
    expect(sw.keys()).toEqual(before)
    expect(await sw.inspect()).toMatchObject({ kind: 'ready', cleanupPending: false })
  })

  it('carries a selection across a failed, resumed and then activated upgrade, including shared dependencies', async () => {
    const b = browser(), old = b.worker('aaaaaaaaaaaaaaaa')
    await old.install(); await old.activate()
    await old.save(['images', 'matte', 'hin'])
    b.downloads.length = 0
    b.failed.add('/')
    const next = b.worker('bbbbbbbbbbbbbbbb', true)
    await expect(next.install()).rejects.toThrow()
    expect(await old.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'hin', 'matte'] })
    expect(next.keys()).not.toContain(meta)
    b.failed.clear()
    await next.install()
    expect(b.downloads.every(path => path === '/')).toBe(true)
    expect(await next.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'hin', 'matte'] })
    expect(next.keys()).toEqual(old.keys())
    expect(b.storage.has(old.name)).toBe(true)
    old.registration.waiting = true
    expect(await old.save(['qr'])).toEqual({ type: 'error' })
    await next.activate()
    expect([...b.storage.keys()]).toEqual([next.name])
  })

  it.each([
    ['truncated before the mount', shell('new').split('<div')[0]!],
    ['a mount only in a comment', shell('new').replace('<div id="app"></div>', '<!-- <div id="app"></div> -->')],
    ['a different stylesheet', shell('new').replace(style, '/assets/index-old.css')],
    ['a missing stylesheet', shell('new').replace(/<link[^>]*>/, '')],
    ['a different module preload', shell('new').replace('</head>', '<link rel="modulepreload" href="/assets/old.js"></head>')],
    ['the main path only in a comment', shell('new').replace(main, '/assets/old.js') + `<!-- ${main} -->`],
  ])('rejects HTML with %s and accepts a retry decorated by the host', async (_, body) => {
    const b = browser(), old = b.worker('aaaaaaaaaaaaaaaa')
    await old.install(); await old.activate(); await old.save(['qr'])
    const next = b.worker('bbbbbbbbbbbbbbbb', true, { html: shell('new') })
    next.responses.set('/', { body })
    await expect(next.install()).rejects.toThrow()
    expect(await old.inspect()).toMatchObject({ kind: 'ready', parts: ['qr'] })
    expect(next.keys()).not.toContain(meta)
    const decorated = shell('new').replace('</body>', '<script defer src="/cdn-cgi/metrics.js"></script></body>')
    next.responses.set('/', { body: decorated })
    await next.install()
    expect(await next.inspect()).toMatchObject({ kind: 'ready', parts: ['qr'] })
    expect(await (await b.caches.match('/', { cacheName: next.name }))!.text()).toBe(decorated)
    await next.activate()
    expect([...b.storage.keys()]).toEqual([next.name])
  })

  it('checks compressed and host-decoded language bytes before replacing a usable copy', async () => {
    const b = browser(), old = b.worker('aaaaaaaaaaaaaaaa')
    await old.install(); await old.activate(); await old.save(['images', 'eng'])
    expect(await old.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'eng'] })
    const language = 'The new synthetic English language data'
    const next = b.worker('bbbbbbbbbbbbbbbb', true, { language })
    const headers = { 'Content-Encoding': 'gzip' }
    next.responses.set(english, { body: 'x'.repeat(24), headers })
    await expect(next.install()).rejects.toThrow()
    expect(next.keys()).not.toContain(english)
    expect(next.keys()).not.toContain(meta)
    expect(await old.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'eng'] })
    next.responses.set(english, { body: language, headers })
    await next.install()
    expect(await next.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'eng'] })
    b.failed.add(english)
    expect(await (await next.response(english))!.text()).toBe(language)
  })

  it.each([false, true])('refreshes unchanged responses when header policy changes (other files changed: %s)', async mixed => {
    const b = browser(), html = shell('stable')
    const old = b.worker('aaaaaaaaaaaaaaaa', false, { html })
    old.responses.set('/', { body: html, headers: { 'Cache-Control': 'old' } })
    await old.install(); await old.activate(); await old.save(['qr', 'eng'])
    b.downloads.length = 0
    const same = b.worker('bbbbbbbbbbbbbbbb', true, { html })
    await same.install(); await same.activate()
    expect(b.downloads).toEqual([])
    expect((await b.caches.match('/', { cacheName: same.name }))!.headers.get('Cache-Control')).toBe('old')
    const next = b.worker('cccccccccccccccc', true, { html, policy: sha('new headers'), language: mixed ? 'English v2' : 'English v1' })
    next.responses.set('/', { body: html, headers: { 'Cache-Control': 'new' } })
    await next.install()
    expect(b.downloads).toContain('/')
    expect(b.downloads).not.toContain('/_headers')
    expect((await b.caches.match('/', { cacheName: next.name }))!.headers.get('Cache-Control')).toBe('new')
    expect((await b.caches.match('/', { cacheName: same.name }))!.headers.get('Cache-Control')).toBe('old')
  })

  it('keeps only the active and latest waiting copies, including across a later failed update', async () => {
    const b = browser(), active = b.worker('aaaaaaaaaaaaaaaa')
    await active.install(); await active.activate(); await active.save(['images', 'matte'])
    await b.caches.open('unrelated')
    let waiting = active
    for (const version of ['bbbbbbbbbbbbbbbb', 'cccccccccccccccc', 'dddddddddddddddd', 'eeeeeeeeeeeeeeee']) {
      waiting = b.worker(version, true)
      await waiting.install()
      expect([...b.storage.keys()]).toEqual([active.name, 'unrelated', waiting.name])
      for (const copy of [active, waiting]) expect(await copy.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'matte'] })
    }
    b.failPut.add(meta)
    const broken = b.worker('ffffffffffffffff', true)
    await expect(broken.install()).rejects.toThrow()
    expect([...b.storage.keys()]).toEqual([active.name, 'unrelated', waiting.name, broken.name])
    expect(broken.keys()).not.toContain(meta)
    for (const copy of [active, waiting]) expect(await copy.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'matte'] })
    await waiting.activate()
    expect([...b.storage.keys()]).toEqual(['unrelated', waiting.name])
  })

  it.each(['record', 'asset'])('reports a missing %s throughout an update and never guesses a lost selection', async lost => {
    const b = browser(), active = b.worker('aaaaaaaaaaaaaaaa')
    await active.install(); await active.activate(); await active.save(['qr'])
    const cache = await b.caches.open(active.name)
    await cache.delete(lost === 'record' ? meta : '/qr.js')
    b.downloads.length = 0
    const next = b.worker('bbbbbbbbbbbbbbbb', true)
    await next.install()
    expect(await active.inspect()).toMatchObject({ kind: 'missing', parts: lost === 'record' ? [] : ['qr'] })
    const expected = lost === 'record' ? { kind: 'missing', parts: [] } : { kind: 'ready', parts: ['qr'] }
    expect(await next.inspect()).toMatchObject(expected)
    if (lost === 'record') expect(b.downloads).toEqual([])
    else expect(b.downloads).toContain('/qr.js')
    await next.activate()
    expect(await next.inspect()).toMatchObject(expected)
  })

  it('bounds failed upgrades to one stage, then removes every staged model when the selection shrinks', async () => {
    const b = browser(), old = b.worker('aaaaaaaaaaaaaaaa')
    await old.install(); await old.activate(); await old.save(['images', 'matte'])
    await b.caches.open('unrelated')
    b.failPut.add(meta) // every file, including the optional model, was staged
    for (const version of ['bbbbbbbbbbbbbbbb', 'cccccccccccccccc', 'dddddddddddddddd']) {
      const next = b.worker(version, true)
      await expect(next.install()).rejects.toThrow()
      expect([...b.storage.keys()]).toEqual([old.name, 'unrelated', next.name])
      expect(next.keys()).toContain(model)
      expect(next.keys()).not.toContain(meta)
      expect(await old.inspect()).toMatchObject({ kind: 'ready', parts: ['images', 'matte'] })
    }
    // Leftovers from earlier implementations must also be cleaned up.
    const stale = await b.caches.open(CACHE_PREFIX + 'eeeeeeeeeeeeeeee')
    await stale.put(model, new Response('staged model'))
    b.failPut.clear()
    expect(await old.save(['images'])).toEqual({ type: 'saved' })
    expect([...b.storage.keys()]).toEqual([old.name, 'unrelated'])
    expect(old.keys()).not.toContain(model)
    b.downloads.length = 0
    b.failPut.add(meta)
    const retry = b.worker('dddddddddddddddd', true)
    await expect(retry.install()).rejects.toThrow()
    expect(retry.keys()).not.toContain(model)
    expect(b.downloads).not.toContain(model)
  })

  it('prunes an obsolete model on a same-version retry even if the retry fails and the original tab closed mid-cleanup', async () => {
    const b = browser(), old = b.worker('aaaaaaaaaaaaaaaa')
    await old.install(); await old.activate(); await old.save(['images'])
    const retry = b.worker('bbbbbbbbbbbbbbbb', true)
    const stage = await b.caches.open(retry.name)
    await stage.put(model, new Response('old selection'))
    b.failed.add('/')
    await expect(retry.install()).rejects.toThrow()
    expect(retry.keys()).not.toContain(model)
    expect(retry.keys()).not.toContain(meta)
    expect(await old.inspect()).toMatchObject({ kind: 'ready', parts: ['images'] })
    await b.caches.delete(old.name)
    await retry.install()
    expect(b.storage.size).toBe(0)
  })

  it('does not serve stale extras or infer consent from a damaged record, and allows an explicit repair', async () => {
    const b = browser(), version = '1111111111111111'
    const first = b.worker(version)
    await first.install(); await first.activate()
    await first.save(['images', 'matte'])
    const cache = await b.caches.open(first.name)
    const record = await (await cache.match(meta))!.json()
    await cache.put(meta, new Response(JSON.stringify({ ...record, parts: ['images'] })))
    const resumed = b.worker(version, true)
    b.downloads.length = 0
    await resumed.response(model)
    expect(b.downloads).toEqual([model])
    expect(await resumed.inspect()).toMatchObject({ kind: 'ready', parts: ['images'], cleanupPending: true })
    await cache.put(meta, new Response('{'))
    expect(await resumed.inspect()).toMatchObject({ kind: 'missing', parts: [] })
    b.downloads.length = 0
    expect(await resumed.save(['qr'])).toEqual({ type: 'saved' })
    expect(b.downloads.sort()).toEqual(['/qr.js', '/shared.js'])
    expect(resumed.keys()).toEqual(['/', main, style, '/qr.js', '/shared.js', meta, theme])
    expect(await resumed.inspect()).toMatchObject({ kind: 'ready', parts: ['qr'], cleanupPending: false })
  })

  it('migrates legacy full copies without new models and does not silently expand an evicted selection', async () => {
    const b = browser()
    const legacy = '1111111111111111'
    const cache = await b.caches.open(CACHE_PREFIX + legacy)
    await cache.put(meta, new Response(JSON.stringify({ version: legacy, entries: [{ url: '/' }] })))
    const sw = b.worker('2222222222222222', true)
    await sw.install(); await sw.activate()
    expect(await sw.inspect()).toMatchObject({ kind: 'ready', parts: FULL })
    expect(sw.keys()).not.toContain(model)
    await b.caches.delete(sw.name)
    b.downloads.length = 0
    const next = b.worker('3333333333333333', true)
    await next.install(); await next.activate()
    expect(b.downloads).toEqual([])
    expect(await next.inspect()).toMatchObject({ kind: 'missing', parts: [] })
  })
})
