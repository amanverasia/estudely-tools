// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FULL, type Part, removeOffline, type SizeRow } from '../offline'
import { offlineControl as control, OFFLINE_TEXT } from './offline'

type Listener = (ev: unknown) => void

function events() {
  const listeners = new Map<string, Set<Listener>>()
  return {
    addEventListener(type: string, fn: Listener) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener(type: string, fn: Listener) { listeners.get(type)?.delete(fn) },
    count: (type: string) => listeners.get(type)?.size ?? 0,
    emit(type: string) { for (const fn of listeners.get(type) ?? []) fn({}) },
  }
}

const rows: SizeRow[] = [
  { groups: [], bytes: 20 }, { groups: ['qr', 'data'], bytes: 8 }, { groups: ['qr'], bytes: 3 },
  { groups: ['images'], bytes: 30 }, { groups: ['matte'], bytes: 4 }, { groups: ['eng', 'hin', 'guj'], bytes: 50, engine: 'ocr' },
  { groups: ['eng'], bytes: 15 }, { groups: ['hin'], bytes: 10 }, { groups: ['guj'], bytes: 12 },
]

function fakeBrowser(opts: { registered?: boolean; waiting?: boolean; extraCache?: boolean; evicted?: boolean; missing?: Part; parts?: Part[] } = {}) {
  const cacheNames = new Set<string>(opts.registered && !opts.evicted ? ['pdf-esdy-offline-abc', ...(opts.extraCache ? ['pdf-esdy-offline-def'] : [])] : [])
  type Registration = Record<string, unknown> & ReturnType<typeof events>
  let reg: Registration | null = null
  const channels = new Set<{ onmessage: Listener | null }>()
  let selected: Part[] = opts.parts ?? [...FULL]
  let saving: { port: MessagePort; parts: Part[] } | undefined
  let missing = opts.missing
  let fail = false, failCleanup = false, cleanupPending = false
  function save(ok: boolean) {
    if (ok) {
      cacheNames.add('pdf-esdy-offline-abc')
      selected = saving!.parts
      missing = undefined
      cleanupPending = failCleanup
      failCleanup = false
    }
    saving!.port.postMessage({ type: ok ? 'saved' : 'error', cleanupPending })
    saving = undefined
  }
  function postMessage(m: { type: string; parts: Part[]; cleanupOnly: boolean }, [port]: [MessagePort]) {
    if (m.type === 'save') {
      saving = { port, parts: m.cleanupOnly ? selected : m.parts }
      if (opts.registered) save(m.cleanupOnly || !fail)
    } else if (m.type === 'inspect') {
      const recorded = cacheNames.has('pdf-esdy-offline-abc')
      port.postMessage({ kind: recorded && !missing ? 'ready' : 'missing', parts: recorded ? selected : [], cleanupPending,
        rows: rows.map(row => ({ ...row, saved: recorded && (!missing || !row.groups.includes(missing))
          && (!row.groups.length || row.groups.some(p => selected.includes(p))) })) })
    }
  }
  const sent: unknown[] = []
  const other = { scope: `${location.origin}/other/`, active: { scriptURL: `${location.origin}/other/sw.js` }, unregister: vi.fn(async () => true) }
  const makeReg = (state: string) => {
    const sw = { ...events(), state, postMessage, scriptURL: `${location.origin}/sw.js` }
    const r: Registration = {
      ...events(),
      installing: state === 'installing' ? sw : null, waiting: null, active: state === 'activated' ? sw : null,
      scope: `${location.origin}/`, unregister: vi.fn(async () => { reg = null; return true }),
    }
    return { r, finish(ok: boolean) {
      if (ok) { sw.state = 'activated'; r.active = sw; r.installing = null } else sw.state = 'redundant'
      sw.emit('statechange')
    } }
  }
  if (opts.registered) reg = makeReg('activated').r
  if (reg && opts.waiting) reg.waiting = { state: 'installed', addEventListener: () => {}, removeEventListener: () => {} }
  let pending: ReturnType<typeof makeReg> | null = null
  const register = vi.fn(async () => { pending = makeReg('installing'); reg = pending.r; return pending.r })
  const serviceWorker = { ...events(), register, getRegistration: vi.fn(async () => reg ?? undefined), getRegistrations: async () => (reg ? [reg, other] : [other]) }
  vi.stubGlobal('navigator', { serviceWorker })
  vi.stubGlobal('caches', { keys: async () => [...cacheNames], delete: vi.fn(async (n: string) => cacheNames.delete(n)) })
  vi.stubGlobal('BroadcastChannel', class {
    onmessage: Listener | null = null
    constructor() { channels.add(this) }
    postMessage(m: unknown) { sent.push(m) }
    close() { channels.delete(this) }
  })
  vi.stubGlobal('MessageChannel', class {
    port1 = { onmessage: null as Listener | null, close() {} }
    port2 = { postMessage: (data: unknown) => this.port1.onmessage?.({ data }) }
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rows, probes: [] }))))
  vi.stubGlobal('isSecureContext', true)
  return {
    register, serviceWorker, cacheNames, sent, other, channels, reg: () => reg,
    failSave() { fail = true },
    failCleanup() { failCleanup = true },
    save, selected: () => selected,
    progress(percent: number) { saving!.port.postMessage({ type: 'progress', percent }) },
    broadcast(data: unknown) { for (const c of channels) c.onmessage?.({ data }) },
    finish(ok: boolean) { pending!.finish(ok) },
    update(notify = true) {
      const current = reg!
      const worker = { ...events(), state: 'installing', scriptURL: `${location.origin}/sw.js`, postMessage }
      current.installing = worker
      if (notify) current.emit('updatefound')
      return {
        worker,
        wait() {
          current.installing = null
          current.waiting = worker
          worker.state = 'installed'
          worker.emit('statechange')
        },
        activate() {
          current.waiting = null
          current.active = worker
          worker.state = 'activated'
          serviceWorker.emit('controllerchange')
        },
      }
    },
  }
}

const settle = () => new Promise(r => setTimeout(r, 0))
const btn = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].find(b => b.textContent === name)!
const part = (el: HTMLElement, id: Part) => el.querySelector<HTMLInputElement>(`[data-part="${id}"]`)!
const controls: ReturnType<typeof control>[] = []
function offlineControl() {
  const c = control()
  controls.push(c)
  document.body.append(c.el)
  return c
}

afterEach(() => {
  for (const c of controls.splice(0)) c.dispose()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
  document.documentElement.lang = 'en'
})

describe('offline control: lost or shared copies', () => {
  it('a registration whose saved files are gone offers to save again, and to remove', async () => {
    fakeBrowser({ registered: true, evicted: true })
    const c = offlineControl()
    await settle()
    expect(c.el.querySelector('[role=status]')!.textContent).toBe(OFFLINE_TEXT.missing)
    expect(btn(c.el, 'Save the offline copy again').hidden).toBe(false)
    expect(btn(c.el, 'Remove offline copy').hidden).toBe(false)
  })
  it('saving again asks the existing worker to rebuild the copy', async () => {
    const b = fakeBrowser({ registered: true, evicted: true })
    const c = offlineControl()
    await settle()
    btn(c.el, 'Save the offline copy again').click()
    await settle()
    expect(b.register).not.toHaveBeenCalled()
    expect(c.el.dataset.offline).toBe('ready')
  })
  it('a failed re-save keeps the registration and offers to try again', async () => {
    const b = fakeBrowser({ registered: true, evicted: true })
    b.failSave()
    const c = offlineControl()
    await settle()
    btn(c.el, 'Save the offline copy again').click()
    await settle()
    expect(c.el.dataset.offline).toBe('missing')
    expect(b.reg()).not.toBeNull()
  })
  it.each(['record', 'asset', 'neither'])('reports actual availability during an update when missing: %s', async lost => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser({ registered: true, parts: ['qr'], evicted: lost === 'record', missing: lost === 'asset' ? 'qr' : undefined })
    const { el } = offlineControl()
    await settle()
    const status = el.querySelector('.offline-status')!
    const update = b.update()
    await settle()
    expect(status.textContent).toBe(lost === 'neither' ? OFFLINE_TEXT.updateInstalling : OFFLINE_TEXT.missingInstalling)
    expect(part(el, 'qr').disabled).toBe(true)
    expect(part(el, 'qr').checked).toBe(lost !== 'record')
    expect(part(el, 'text').checked).toBe(false)
    if (lost === 'asset') expect(el.querySelector('#offline-qr-status')!.textContent).toBe('Incomplete')
    update.wait()
    await settle()
    expect(status.textContent).toBe(lost === 'neither' ? OFFLINE_TEXT.updateWaiting : OFFLINE_TEXT.missingWaiting)
    expect(part(el, 'qr').disabled).toBe(true)
    if (lost !== 'neither') expect(btn(el, OFFLINE_TEXT.again).disabled).toBe(true)
    update.activate()
    await settle()
    expect(status.textContent).toBe(lost === 'neither' ? OFFLINE_TEXT.ready : OFFLINE_TEXT.missing)
    expect(part(el, 'qr').disabled).toBe(false)
    if (lost === 'record') {
      expect(el.querySelectorAll('input:checked')).toHaveLength(0)
      expect(btn(el, OFFLINE_TEXT.again).disabled).toBe(true)
      part(el, 'qr').click()
    }
    if (lost !== 'neither') {
      expect(btn(el, OFFLINE_TEXT.again).disabled).toBe(false)
      btn(el, OFFLINE_TEXT.again).click()
      await settle()
      expect(status.textContent).toBe(OFFLINE_TEXT.ready)
      expect(b.selected()).toEqual(['qr'])
    }
  })
  it('Remove unregisters only this app’s worker and tells the other tabs', async () => {
    const b = fakeBrowser({ registered: true })
    const c = offlineControl()
    await settle()
    btn(c.el, 'Remove offline copy').click()
    await settle()
    expect(b.reg()).toBeNull()
    expect(b.other.unregister).not.toHaveBeenCalled()
    expect(b.sent).toContainEqual({ type: 'removed' })
    expect(c.el.dataset.offline).toBe('off')
  })
  it('re-reads the state when another tab removes the copy', async () => {
    const b = fakeBrowser({ registered: true })
    const c = offlineControl()
    await settle()
    expect(c.el.dataset.offline).toBe('ready')
    b.cacheNames.clear()
    b.broadcast({ type: 'removed' })
    await settle()
    expect(c.el.dataset.offline).toBe('missing')
  })
  it('never treats a stale Save changes click as permission to register again', async () => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser({ registered: true, parts: ['qr'] })
    const { el } = offlineControl()
    await settle()
    part(el, 'text').click()
    await removeOffline() // other tab, before its broadcast reaches this view
    btn(el, 'Save changes').click()
    await settle()
    expect(b.register).not.toHaveBeenCalled()
    expect(b.cacheNames.size).toBe(0)
    expect(el.dataset.offline).toBe('off')
    expect(btn(el, 'Make available offline').hidden).toBe(false)
  })
  it('still offers removal after a tab closed between unregistering and clearing the app caches', async () => {
    const b = fakeBrowser()
    b.cacheNames.add('pdf-esdy-offline-abc')
    b.cacheNames.add('unrelated')
    const { el } = offlineControl()
    await settle()
    expect(el.dataset.offline).toBe('off')
    expect(btn(el, 'Remove offline copy').hidden).toBe(false)
    btn(el, 'Remove offline copy').click()
    await settle()
    expect([...b.cacheNames]).toEqual(['unrelated'])
    expect(btn(el, 'Remove offline copy').hidden).toBe(true)
    expect(b.register).not.toHaveBeenCalled()
  })
})

describe('offline control', () => {
  it('only reads state on mount: no registration until the click', async () => {
    const b = fakeBrowser()
    const c = offlineControl()
    await settle()
    expect(b.register).not.toHaveBeenCalled()
    expect(c.el.querySelector('[role=status]')!.textContent).toBe(OFFLINE_TEXT.off)
    expect(btn(c.el, 'Make available offline').hidden).toBe(false)
    expect(btn(c.el, 'Remove offline copy').hidden).toBe(true)
  })

  it('shows progress, then ready, after the click', async () => {
    const b = fakeBrowser()
    const c = offlineControl()
    await settle()
    btn(c.el, 'Make available offline').click()
    await settle()
    expect(b.register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' })
    b.finish(true)
    await settle()
    b.progress(37)
    const status = c.el.querySelector('[role=status]')!
    expect(status.textContent).toBe('Saving the offline copy: 30%')
    expect(c.el.querySelector('progress')!.hidden).toBe(false)
    expect(c.el.querySelector('progress')!.value).toBe(37)
    b.save(true)
    await vi.waitFor(() => expect(status.textContent).toBe(OFFLINE_TEXT.ready))
    expect(btn(c.el, 'Remove offline copy').hidden).toBe(false)
    expect(c.el.querySelector('progress')!.hidden).toBe(true)
  })

  it('reports an error and cleans up when the install fails', async () => {
    const b = fakeBrowser()
    const c = offlineControl()
    await settle()
    btn(c.el, 'Make available offline').click()
    await settle()
    b.finish(false)
    const status = c.el.querySelector('[role=status]')!
    await vi.waitFor(() => expect(status.textContent).toBe(OFFLINE_TEXT.error))
    expect(status.getAttribute('data-state')).toBe('error')
    expect(btn(c.el, 'Make available offline').hidden).toBe(false)
  })

  it('removes the registration and the caches', async () => {
    const b = fakeBrowser({ registered: true })
    const c = offlineControl()
    await vi.waitFor(() => expect(c.el.querySelector('[role=status]')!.textContent).toBe(OFFLINE_TEXT.ready))
    btn(c.el, 'Remove offline copy').click()
    await vi.waitFor(() => expect(c.el.querySelector('[role=status]')!.textContent).toBe(OFFLINE_TEXT.removed))
    expect(b.cacheNames.size).toBe(0)
    expect(btn(c.el, 'Make available offline').hidden).toBe(false)
  })

  it('says when a newer version is saved and waiting for the tabs to close', async () => {
    fakeBrowser({ registered: true, waiting: true })
    const c = offlineControl()
    await vi.waitFor(() => expect(c.el.querySelector('[role=status]')!.textContent).toBe(OFFLINE_TEXT.updateWaiting))
    expect(btn(c.el, 'Remove offline copy').hidden).toBe(false)
  })

  it('follows updates after first opt-in, removal and re-registration in the same picker without losing the draft', async () => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser()
    const { el, dispose } = offlineControl()
    await settle()
    for (const cycle of [1, 2]) {
      btn(el, OFFLINE_TEXT.clear).click()
      part(el, 'qr').click()
      btn(el, OFFLINE_TEXT.make).click()
      await settle()
      b.finish(true)
      await settle()
      b.save(true)
      await settle()
      const reg = b.reg()!
      expect(reg.count('updatefound')).toBe(1)
      part(el, 'text').click()
      expect(btn(el, OFFLINE_TEXT.change).disabled).toBe(false)
      const update = b.update()
      await settle()
      expect(update.worker.count('statechange')).toBe(1)
      expect(el.dataset.update).toBe('installing')
      expect(btn(el, OFFLINE_TEXT.change).disabled).toBe(true)
      update.wait()
      await settle()
      expect(el.querySelector('.offline-status')!.textContent).toBe(OFFLINE_TEXT.updateWaiting)
      expect(btn(el, OFFLINE_TEXT.change).disabled).toBe(true)
      expect(part(el, 'text').checked).toBe(true)
      expect(part(el, 'text').disabled).toBe(true)
      expect(b.selected()).toEqual(['qr'])
      if (cycle === 1) {
        btn(el, OFFLINE_TEXT.remove).click()
        await settle()
        expect(el.dataset.offline).toBe('off')
      } else dispose()
      expect(reg.count('updatefound')).toBe(0)
      expect(update.worker.count('statechange')).toBe(0)
    }
    expect(b.serviceWorker.count('controllerchange')).toBe(0)
    expect(b.channels.size).toBe(0)
  })

  it('reports a waiting update that overtook an edit before the picker received its event', async () => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser({ registered: true, parts: ['qr'] })
    const { el } = offlineControl()
    await settle()
    part(el, 'text').click()
    b.update(false).wait()
    btn(el, OFFLINE_TEXT.change).click()
    await settle()
    expect(el.querySelector('.offline-status')!.textContent).toBe(OFFLINE_TEXT.updateWaiting)
    expect(part(el, 'text').checked).toBe(true)
    expect(btn(el, OFFLINE_TEXT.change).disabled).toBe(true)
    expect(b.selected()).toEqual(['qr'])
  })

  it('says when an update failed (a second, partial copy and no new worker)', async () => {
    fakeBrowser({ registered: true, extraCache: true })
    const c = offlineControl()
    const status = c.el.querySelector('[role=status]')!
    await vi.waitFor(() => expect(status.textContent).toBe(OFFLINE_TEXT.updateFailed))
    expect(status.getAttribute('data-state')).toBe('error')
  })

  it('re-reads the state when the service worker reports a failed update', async () => {
    const b = fakeBrowser({ registered: true })
    const c = offlineControl()
    const status = c.el.querySelector('[role=status]')!
    await vi.waitFor(() => expect(status.textContent).toBe(OFFLINE_TEXT.ready))
    b.cacheNames.add('pdf-esdy-offline-def')
    b.broadcast({ type: 'update-failed' })
    await vi.waitFor(() => expect(status.textContent).toBe(OFFLINE_TEXT.updateFailed))
    c.dispose()
  })

  it('says so when the browser cannot keep a copy', async () => {
    vi.stubGlobal('navigator', {})
    const c = offlineControl()
    await vi.waitFor(() => expect(c.el.querySelector('[role=status]')!.textContent).toBe(OFFLINE_TEXT.unsupported))
    expect(btn(c.el, 'Make available offline').hidden).toBe(true)
  })

  it.each(['caches', 'serviceWorker', 'channel', 'registration lookup', 'cache lookup'])(
    'handles denied %s access without keeping partial observers or opting in', async api => {
      const b = fakeBrowser()
      const denied = new DOMException('Storage denied', 'SecurityError')
      const reject = () => { throw denied }
      if (api === 'caches') Object.defineProperty(globalThis, 'caches', { configurable: true, get: reject })
      if (api === 'serviceWorker') Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: reject })
      if (api === 'channel') vi.stubGlobal('BroadcastChannel', class { constructor() { throw denied } })
      if (api === 'registration lookup') b.serviceWorker.getRegistration.mockRejectedValueOnce(denied)
      if (api === 'cache lookup') vi.spyOn(caches, 'keys').mockRejectedValueOnce(denied)
      const { el } = offlineControl()
      await settle()
      expect(el.querySelector('.offline-status')!.textContent).toBe(OFFLINE_TEXT.unsupported)
      expect(btn(el, OFFLINE_TEXT.make).hidden).toBe(true)
      expect(b.register).not.toHaveBeenCalled()
      expect(b.cacheNames.size).toBe(0)
      expect(b.serviceWorker.count('controllerchange')).toBe(0)
      expect(b.channels.size).toBe(0)
    })
})

describe('offline selections', () => {
  it('counts each shared file and one OCR engine, changes language in place and submits only the selected IDs', async () => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser({ registered: true, parts: ['qr'] })
    const { el } = offlineControl()
    await settle()
    const total = el.querySelector<HTMLElement>('.offline-total')!
    expect(total.dataset.bytes).toBe('31')
    expect(total.dataset.download).toBe('0')
    expect(part(el, 'matte').checked).toBe(false)
    part(el, 'data').click()
    part(el, 'hin').click()
    part(el, 'eng').click()
    expect(total.dataset.bytes).toBe('106')
    expect(total.dataset.download).toBe('75')
    part(el, 'matte').click()
    expect(part(el, 'images').checked).toBe(true)
    expect(total.dataset.bytes).toBe('140')
    part(el, 'images').click()
    expect(part(el, 'matte').checked).toBe(false)
    part(el, 'eng').focus()
    document.documentElement.lang = 'gu'
    await settle()
    expect(el.textContent).toContain('ફેરફારો સાચવો')
    expect(document.activeElement).toBe(part(el, 'eng'))
    document.documentElement.lang = 'hi'
    await settle()
    btn(el, 'बदलाव सहेजें').click()
    await settle()
    expect(b.selected()).toEqual(['qr', 'data', 'eng', 'hin'])
    expect(total.dataset.download).toBe('0')
    expect(b.register).not.toHaveBeenCalled()
  })

  it('estimates before opting in and never sends the optional model as part of Full app', async () => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser()
    const { el } = offlineControl()
    await settle()
    expect(el.querySelector('.offline-total')!.textContent).toMatch(/To download: \d+ B/)
    btn(el, 'Clear selection').click()
    expect(btn(el, 'Make available offline').disabled).toBe(true)
    part(el, 'matte').click()
    expect(part(el, 'images').checked).toBe(true)
    el.querySelector<HTMLButtonElement>('button[aria-pressed]')!.click()
    expect(part(el, 'matte').checked).toBe(false)
    expect(b.register).not.toHaveBeenCalled()
    btn(el, 'Make available offline').click()
    await settle()
    b.finish(true)
    await settle()
    b.save(true)
    await settle()
    expect(b.selected()).toEqual(FULL)
  })

  it('keeps the old selection on a failed change and offers a retry with the draft still checked', async () => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser({ registered: true, parts: ['text'] })
    b.failSave()
    const { el } = offlineControl()
    await settle()
    part(el, 'qr').click()
    btn(el, 'Save changes').click()
    await settle()
    expect(b.selected()).toEqual(['text'])
    expect(part(el, 'qr').checked).toBe(true)
    expect(btn(el, 'Save changes').disabled).toBe(false)
    expect(el.querySelector('.offline-status')!.textContent).toBe(OFFLINE_TEXT.interrupted)
    expect(b.cacheNames.size).toBe(1)
  })

  it('shows the committed selection and lets the visitor retry cleanup after a failed deletion', async () => {
    history.replaceState(null, '', '/#/offline')
    const b = fakeBrowser({ registered: true, parts: ['images', 'matte'] })
    b.failCleanup()
    const { el } = offlineControl()
    await settle()
    btn(el, OFFLINE_TEXT.clear).click()
    part(el, 'qr').click()
    btn(el, OFFLINE_TEXT.change).click()
    await settle()
    const status = el.querySelector('.offline-status')!
    expect(status.textContent).toBe(OFFLINE_TEXT.cleanupPending)
    expect(b.selected()).toEqual(['qr'])
    expect(el.querySelector('#offline-qr-status')!.textContent).toBe('Ready')
    expect(el.querySelector('#offline-matte-status')!.textContent).toBe('Not saved')
    expect(el.querySelector<HTMLElement>('.offline-total')!.dataset.download).toBe('0')
    expect(btn(el, OFFLINE_TEXT.retryCleanup).disabled).toBe(false)
    b.failSave()
    btn(el, OFFLINE_TEXT.retryCleanup).click()
    await settle()
    expect(status.textContent).toBe(OFFLINE_TEXT.ready)
    expect(btn(el, OFFLINE_TEXT.change).disabled).toBe(true)
  })

  it.each([['merge', 'PDF'], ['background', 'Background removal model'], ['image-to-text', 'an OCR language']])(
    'explains what to add for %s when the relevant asset is not saved', async (id, need) => {
      history.replaceState(null, '', `/#/${id}`)
      fakeBrowser({ registered: true, parts: ['images'] })
      const { el } = offlineControl()
      await settle()
      expect(el.querySelector('.offline-status')!.textContent).toContain(`Reconnect and add: ${need}`)
      expect(el.querySelector('a')!.getAttribute('href')).toBe('#/offline')
      expect(el.querySelector('input')).toBeNull()
    })
})
