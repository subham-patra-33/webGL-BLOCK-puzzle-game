import { AD_CONFIG, getAdSenseClient, isValidAdSenseClient } from '../config/adConfig.js'
import { trackEvent } from './analytics.js'

export const AD_SLOTS = AD_CONFIG.slots

let scriptLoaded = false
let adsInitialized = false
let activeAd = false
let audioHooks = { onBeforeAd: null, onAfterAd: null }

export function registerAudioHooks({ onBeforeAd, onAfterAd } = {}) {
  audioHooks = {
    onBeforeAd: typeof onBeforeAd === 'function' ? onBeforeAd : null,
    onAfterAd: typeof onAfterAd === 'function' ? onAfterAd : null,
  }
}

function readNumber(key, fallback = 0) {
  try {
    const val = Number(localStorage.getItem(key))
    return Number.isFinite(val) ? val : fallback
  } catch {
    return fallback
  }
}

function writeNumber(key, val) {
  try {
    localStorage.setItem(key, String(val))
  } catch {
    // Ignore storage errors
  }
}

export function isAdsConfigured() {
  return isValidAdSenseClient(getAdSenseClient())
}

function hasAdSenseScriptTag() {
  if (typeof document === 'undefined') return false
  return Boolean(document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]'))
}

export function initAdSense() {
  if (scriptLoaded || typeof document === 'undefined' || !isAdsConfigured()) return
  scriptLoaded = true

  // Avoid duplicate script injection when index.html already loads adsbygoogle.js
  if (hasAdSenseScriptTag()) {
    trackEvent('ad_loaded', { provider: 'adsense_h5' })
    return
  }

  const script = document.createElement('script')
  script.async = true
  script.crossOrigin = 'anonymous'
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(getAdSenseClient())}`
  if (AD_CONFIG.testMode) {
    script.setAttribute('data-adbreak-test', 'on')
  }
  script.addEventListener('load', () => {
    trackEvent('ad_loaded', { provider: 'adsense_h5' })
  })
  script.addEventListener('error', () => {
    trackEvent('ad_failed', { ad_type: 'sdk', reason: 'script_blocked_or_network' })
  })
  document.head.appendChild(script)
}

/**
 * Initialize Google AdSense H5 Games Ads (`adConfig` / `adBreak`).
 * Safe to call multiple times (idempotent).
 */
export function initializeAds() {
  if (adsInitialized || typeof window === 'undefined') return
  adsInitialized = true

  const hadScriptInHtml = hasAdSenseScriptTag()
  window.adsbygoogle = window.adsbygoogle || []
  window.adBreak = window.adBreak || function (o) { window.adsbygoogle.push(o) }
  window.adConfig = window.adConfig || function (o) { window.adsbygoogle.push(o) }

  if (!isAdsConfigured()) {
    return
  }

  initAdSense()

  // Avoid duplicate adConfig call if index.html already initialized it
  if (hadScriptInHtml) {
    return
  }

  try {
    window.adConfig({
      preloadAdBreaks: 'on',
      sound: 'on',
    })
  } catch {
    // Fail silently if blocked or unavailable
  }
}

export function isAdAvailable(type = 'reward') {
  if (typeof window === 'undefined') return false
  if (!isAdsConfigured()) return false
  if (activeAd) return false
  return typeof window.adBreak === 'function' && (type === 'reward' || type === 'next')
}

export function handleAdCompleted(type, meta = {}) {
  activeAd = false
  trackEvent('ad_completed', {
    ad_type: type,
    ...meta,
  })
}

export function handleAdFailed(type, reason = 'unavailable') {
  activeAd = false
  trackEvent('ad_failed', {
    ad_type: type,
    reason,
  })
}

export function recordCompletedSession() {
  const runs = readNumber(AD_CONFIG.storageKeys.completedRuns, 0) + 1
  writeNumber(AD_CONFIG.storageKeys.completedRuns, runs)
  return runs
}

export function shouldShowInterstitial() {
  if (!isAdAvailable('next')) return false
  const runs = readNumber(AD_CONFIG.storageKeys.completedRuns, 0)
  if (runs <= 0 || runs % AD_CONFIG.interstitialEveryNCompletedRuns !== 0) {
    return false
  }
  const lastAt = readNumber(AD_CONFIG.storageKeys.lastInterstitialAt, 0)
  if (Date.now() - lastAt < AD_CONFIG.interstitialCooldownMs) {
    return false
  }
  return true
}

/**
 * Show an optional rewarded ad via Google H5 Games Ads (`type: 'reward'`).
 * Never grants reward on skip, failure, or missing configuration.
 */
export function showRewardedAd({ onRewarded, onClosed, onUnavailable } = {}) {
  initializeAds()

  if (!isAdAvailable('reward')) {
    handleAdFailed('reward', isAdsConfigured() ? 'ad_busy_or_unavailable' : 'unconfigured')
    onUnavailable?.(isAdsConfigured() ? 'unavailable' : 'unconfigured')
    return false
  }

  activeAd = true
  let rewardGranted = false
  let finished = false
  let audioPaused = false

  const pauseAudio = () => {
    if (audioPaused) return
    audioPaused = true
    audioHooks.onBeforeAd?.()
  }

  const restoreAudio = () => {
    if (!audioPaused) return
    audioPaused = false
    audioHooks.onAfterAd?.()
  }

  trackEvent('ad_requested', { ad_type: 'reward' })

  const finalize = () => {
    if (finished) return
    finished = true
    activeAd = false
    restoreAudio()
    onClosed?.(rewardGranted)
  }

  try {
    window.adBreak({
      type: 'reward',
      name: 'continue-game',
      beforeAd: () => {
        pauseAudio()
        trackEvent('ad_started', { ad_type: 'reward' })
      },
      afterAd: () => {
        restoreAudio()
      },
      beforeReward: (showAdFn) => {
        showAdFn()
      },
      adViewed: () => {
        rewardGranted = true
        handleAdCompleted('reward', { reward: 'continue_game' })
        trackEvent('reward_claimed', { reward: 'continue_game' })
        onRewarded?.()
      },
      adDismissed: () => {
        handleAdFailed('reward', 'dismissed')
      },
      adBreakDone: (placementInfo) => {
        const status = placementInfo?.breakStatus || 'unknown'
        if (!rewardGranted && status !== 'dismissed') {
          handleAdFailed('reward', status)
          onUnavailable?.(status)
        }
        finalize()
      },
    })
    return true
  } catch {
    handleAdFailed('reward', 'exception')
    onUnavailable?.('exception')
    finalize()
    return false
  }
}

/**
 * Show an interstitial ad at a natural break between runs (`type: 'next'`).
 * Never interrupts active gameplay and respects frequency caps.
 */
export function showInterstitialAd({ onClosed, onUnavailable } = {}) {
  initializeAds()

  if (!shouldShowInterstitial()) {
    onClosed?.(false)
    return false
  }

  activeAd = true
  let finished = false
  let audioPaused = false

  const pauseAudio = () => {
    if (audioPaused) return
    audioPaused = true
    audioHooks.onBeforeAd?.()
  }

  const restoreAudio = () => {
    if (!audioPaused) return
    audioPaused = false
    audioHooks.onAfterAd?.()
  }

  trackEvent('ad_requested', { ad_type: 'interstitial' })

  const finalize = (shown) => {
    if (finished) return
    finished = true
    activeAd = false
    restoreAudio()
    onClosed?.(shown)
  }

  try {
    window.adBreak({
      type: 'next',
      name: 'between-rounds',
      beforeAd: () => {
        pauseAudio()
        trackEvent('ad_started', { ad_type: 'interstitial' })
        trackEvent('interstitial_shown', { placement: 'between_rounds' })
        writeNumber(AD_CONFIG.storageKeys.lastInterstitialAt, Date.now())
      },
      afterAd: () => {
        restoreAudio()
      },
      adBreakDone: (placementInfo) => {
        const status = placementInfo?.breakStatus || 'unknown'
        if (status === 'viewed') {
          handleAdCompleted('interstitial', { break_status: status })
          finalize(true)
        } else {
          handleAdFailed('interstitial', status)
          onUnavailable?.(status)
          finalize(false)
        }
      },
    })
    return true
  } catch {
    handleAdFailed('interstitial', 'exception')
    onUnavailable?.('exception')
    finalize(false)
    return false
  }
}

export function mountAdSlot(containerEl, slotId) {
  if (!containerEl) return
  if (!isAdsConfigured() || !slotId) {
    containerEl.classList.add('hidden')
    containerEl.innerHTML = ''
    return
  }

  initAdSense()
  containerEl.classList.remove('hidden')

  if (containerEl.dataset.mountedSlot === slotId) return
  containerEl.dataset.mountedSlot = slotId
  containerEl.innerHTML = `
    <span class="ad-label">Advertisement</span>
    <ins class="adsbygoogle"
      style="display:block"
      data-ad-client="${getAdSenseClient()}"
      data-ad-slot="${slotId}"
      data-ad-format="auto"
      data-full-width-responsive="true"></ins>
  `

  try {
    ;(window.adsbygoogle = window.adsbygoogle || []).push({})
  } catch {
    // AdSense script not ready or blocked by browser extension; fail silently
  }
}
