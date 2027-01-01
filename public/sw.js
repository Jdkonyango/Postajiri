const CACHE_PREFIX = 'tajiri-pos-'
const CACHE_NAME = `${CACHE_PREFIX}shell-v5`
const BASE_PATH = new URL('./', self.location).pathname
const APP_SHELL = [BASE_PATH, `${BASE_PATH}manifest.webmanifest`, `${BASE_PATH}questions.json`, `${BASE_PATH}icons/icon-192.png`, `${BASE_PATH}icons/icon-512.png`]

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const appPage = await fetch(BASE_PATH)
    if (!appPage.ok) throw new Error(`Could not precache app shell: ${appPage.status}`)

    const html = await appPage.clone().text()
    const assets = [...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)]
      .map(([, asset]) => asset)
    const cache = await caches.open(CACHE_NAME)
    await cache.put(BASE_PATH, appPage)
    await cache.addAll([...APP_SHELL.slice(1), ...assets])
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)

  if (
    request.method !== 'GET'
    || url.origin !== self.location.origin
    || url.pathname.startsWith(`${BASE_PATH}api/`)
    || url.pathname === `${BASE_PATH}runtime-config.js`
    || url.pathname === `${BASE_PATH}sw.js`
  ) {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then(async response => {
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME)
          await cache.put(BASE_PATH, response.clone())
        }
        return response
      }).catch(() => caches.match(BASE_PATH)),
    )
    return
  }

  if (url.pathname === `${BASE_PATH}questions.json`) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(async () => {
        const cached = await caches.match(request)
        if (cached) return cached
        throw new Error('Onboarding questions are unavailable offline')
      }),
    )
    return
  }

  event.respondWith((async () => {
    const cached = await caches.match(request)
    if (cached) return cached

    const response = await fetch(request)
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME)
      await cache.put(request, response.clone())
    }
    return response
  })())
})
