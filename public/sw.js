// StrataForge Business Suite — Service Worker
const CACHE_NAME = 'strataforge-v1'
const OFFLINE_URL = '/offline.html'

// Static assets to pre-cache
const PRECACHE_URLS = [
  '/',
  '/dashboard',
  '/offline.html',
]

// Install: pre-cache essential assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_URLS).catch(() => {
        // Silently fail if some URLs can't be cached
        console.log('Some precache URLs failed to cache')
      })
    })
  )
  self.skipWaiting()
})

// Activate: clean up old caches
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      )
    })
  )
  self.clients.claim()
})

// Fetch: network-first for API, cache-first for static assets
self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)

  // Skip non-GET requests
  if (request.method !== 'GET') return

  // Skip API calls (always network)
  if (url.pathname.startsWith('/api/')) return

  // Skip auth routes
  if (url.pathname.startsWith('/auth/')) return

  // For navigation requests: network-first with offline fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => {
        return caches.match(OFFLINE_URL) || new Response('Offline', { status: 503 })
      })
    )
    return
  }

  // For static assets: stale-while-revalidate
  if (url.pathname.match(/\.(js|css|png|jpg|jpeg|svg|ico|woff2?)$/)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const fetchPromise = fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone()
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone))
          }
          return response
        }).catch(() => cached)

        return cached || fetchPromise
      })
    )
  }
})

// ── Push notifications ─────────────────────────────────────────────────────

// Returns true if any open window client is currently focused on a URL
// containing `?chat=<channelId>` (or `&chat=…`). Used to suppress chat pushes
// when the user already has that channel open.
async function isChannelFocused(channelId) {
  if (!channelId) return false
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  for (const c of clients) {
    if (!c.focused) continue
    try {
      const u = new URL(c.url)
      if (u.searchParams.get('chat') === channelId) return true
    } catch (_) {
      // ignore malformed URLs
    }
  }
  return false
}

self.addEventListener('push', (event) => {
  if (!event.data) return

  let payload
  try {
    payload = event.data.json()
  } catch (_) {
    payload = { title: 'StrataForge', body: event.data.text() }
  }

  event.waitUntil((async () => {
    // Skip the notification if the user already has the relevant chat channel
    // open and focused. Task pushes are always shown.
    if (payload.type === 'chat' && await isChannelFocused(payload.channelId)) {
      return
    }

    const title = payload.title || 'StrataForge'
    const options = {
      body: payload.body || '',
      icon: payload.icon || '/icon-192.png',
      badge: payload.badge || '/icon-192.png',
      tag: payload.tag,
      renotify: !!payload.tag,
      data: { url: payload.url || '/dashboard' },
    }

    await self.registration.showNotification(title, options)
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const targetUrl = (event.notification.data && event.notification.data.url) || '/dashboard'

  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // If a tab is already open at our origin, focus it and navigate.
    for (const c of clients) {
      try {
        const u = new URL(c.url)
        const t = new URL(targetUrl, self.location.origin)
        if (u.origin === t.origin) {
          await c.focus()
          if (c.navigate && u.pathname + u.search !== t.pathname + t.search) {
            return c.navigate(t.href)
          }
          return
        }
      } catch (_) {}
    }
    if (self.clients.openWindow) {
      return self.clients.openWindow(targetUrl)
    }
  })())
})
