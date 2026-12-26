// scripts/precache.mjs injects the production build's exact asset list.
// Never cache authentication, API responses, user-generated URLs or QR cards.
const build = /* BUILD */ null
if (build) {
  const prefix = 'church-station-shell-'
  const name = prefix + build.version
  const files = new Set(['/', ...build.assets])

  self.addEventListener('install', (event) => {
    event.waitUntil(
      (async () => {
        const cache = await caches.open(name)
        const requests = [...files].map(
          (url) =>
            new Request(url, {
              credentials: 'omit',
              cache: 'reload',
              redirect: 'error',
            }),
        )
        // The server renders a generic shell. Member data is fetched separately.
        await cache.addAll(requests)
      })(),
    )
  })

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      (async () => {
        for (const key of await caches.keys()) {
          if (key.startsWith(prefix) && key !== name) await caches.delete(key)
        }
        await self.clients.claim()
      })(),
    )
  })

  self.addEventListener('fetch', (event) => {
    const request = event.request
    const url = new URL(request.url)
    if (request.method !== 'GET' || url.origin !== self.location.origin) return
    if (!files.has(url.pathname) || (url.pathname === '/' && request.mode !== 'navigate')) return
    event.respondWith(
      (async () => {
        const cache = await caches.open(name)
        return (await cache.match(url.pathname, { ignoreVary: true })) || fetch(request)
      })(),
    )
  })
}
