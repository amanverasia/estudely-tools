// Makes one URL answer from memory instead of the network.
//
// qpdf-wasm fetches its .wasm every time a module instance is created (one per
// job), and the old "fetch once so it is in the HTTP cache" approach does not
// survive a disabled network: Chromium's offline mode refuses cached responses
// too, and a browser may evict the entry at any time. Keeping the bytes in the
// worker's memory makes "assets loaded once, then process offline" (spec
// section 8) true by construction, and never touches the network again.
export interface FetchScope { fetch: typeof fetch; location: { href: string } }

export function serveFromMemory(scope: FetchScope, url: string, bytes: ArrayBuffer, contentType: string): void {
  const target = new URL(url, scope.location.href).href
  const real = scope.fetch.bind(scope)
  scope.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const href = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, scope.location.href).href
    if (href !== target) return real(input, init)
    // A Response copies a buffer it is given, so the stored bytes are never consumed.
    return Promise.resolve(new Response(bytes, { status: 200, headers: { 'Content-Type': contentType } }))
  }) as typeof fetch
}
