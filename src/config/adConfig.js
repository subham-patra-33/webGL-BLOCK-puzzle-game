const rawClient = (import.meta.env.VITE_ADSENSE_CLIENT || '').trim()
const rawTestMode = String(import.meta.env.VITE_ADS_TEST_MODE || '').trim().toLowerCase()

function detectClientFromDom() {
  if (typeof document === 'undefined') return ''
  const script = document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]')
  if (!script) return ''
  try {
    const url = new URL(script.src)
    return (url.searchParams.get('client') || '').trim()
  } catch {
    return ''
  }
}

export function getAdSenseClient() {
  return rawClient || detectClientFromDom()
}

export const AD_CONFIG = {
  // Provider: Google AdSense H5 Games Ads (adBreak / adConfig)
  client: getAdSenseClient(),
  slots: {
    gameOver: (import.meta.env.VITE_ADSENSE_SLOT_GAMEOVER || '').trim(),
    banner: (import.meta.env.VITE_ADSENSE_SLOT_BANNER || '').trim(),
  },
  // Explicit dev/test mode only (never simulates rewards in production)
  testMode: rawTestMode === 'true' || rawTestMode === '1',

  // Interstitial frequency caps
  interstitialEveryNCompletedRuns: 3,
  interstitialCooldownMs: 120_000, // 2 minutes

  // Rewarded continue settings
  rewardContinuesPerRun: 1,
  rewardClearSize: 4, // Clears center 4x4 region to guarantee breathing room

  // Storage keys for frequency capping
  storageKeys: {
    completedRuns: 'blocksmith-ad-completed-runs',
    lastInterstitialAt: 'blocksmith-ad-last-interstitial',
  },
}

export function isValidAdSenseClient(client = AD_CONFIG.client) {
  return /^ca-pub-\d{10,}$/.test(client)
}
