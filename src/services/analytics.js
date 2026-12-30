const GTM_ID = (import.meta.env.VITE_GTM_ID || '').trim()
const GA4_ID = (import.meta.env.VITE_GA4_ID || '').trim()

let initialized = false

export function initAnalytics() {
  if (initialized || typeof window === 'undefined' || typeof document === 'undefined') return
  initialized = true

  window.dataLayer = window.dataLayer || []

  if (GTM_ID && /^GTM-[A-Z0-9]+$/i.test(GTM_ID)) {
    window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' })
    const script = document.createElement('script')
    script.async = true
    script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(GTM_ID)}`
    document.head.appendChild(script)
  }

  if (GA4_ID && /^G-[A-Z0-9]+$/i.test(GA4_ID)) {
    const gtagScript = document.createElement('script')
    gtagScript.async = true
    gtagScript.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA4_ID)}`
    document.head.appendChild(gtagScript)

    window.gtag = window.gtag || function () { window.dataLayer.push(arguments) }
    window.gtag('js', new Date())
    window.gtag('config', GA4_ID, { send_page_view: true })
  }
}

export function trackEvent(eventName, eventData = {}) {
  if (typeof window === 'undefined') return
  window.dataLayer = window.dataLayer || []
  window.dataLayer.push({
    event: eventName,
    game_name: 'block_puzzle',
    ...eventData,
  })
}
