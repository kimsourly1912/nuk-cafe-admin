import { describe, expect, it } from 'vitest'
import { isInAppBrowser } from '~/utils/in-app-browser'

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-A556E Build/AP3A.240905.015; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0.0.0 Mobile Safari/537.36'

describe('a browser built into another app, where Google refuses to sign in (D338)', () => {
  it.each([
    ['Facebook on iPhone', `${IPHONE} Mobile/22F76 [FBAN/FBIOS;FBAV/517.0.0.40.108;FBBV/738519321;FBDV/iPhone14,5]`],
    ['Facebook on Android', `${ANDROID} [FB_IAB/FB4A;FBAV/518.0.0.53.109;]`],
    ['Messenger on iPhone', `${IPHONE} Mobile/22F76 [FBAN/MessengerForiOS;FBAV/512.0.0.31.109]`],
    ['Instagram', `${IPHONE} Mobile/22F76 Instagram 385.0.0.28.83 (iPhone14,5; iOS 18_5)`],
    ['TikTok', `${IPHONE} Mobile/22F76 musical_ly_39.9.0 BytedanceWebview/d8a21c6`],
    ['LINE', `${IPHONE} Mobile/22F76 Safari Line/15.9.0`],
    ['WeChat', `${IPHONE} Mobile/22F76 MicroMessenger/8.0.60`],
    ['Telegram on Android', 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36 Telegram-Android/11.13.1 (Samsung SM-A556E; Android 15; SDK 35; AVERAGE)'],
    ['any Android WebView', ANDROID],
  ])('%s', (_, userAgent) => {
    expect(isInAppBrowser(userAgent)).toBe(true)
  })

  it.each([
    ['Safari', `${IPHONE} Version/18.5 Mobile/15E148 Safari/604.1`],
    ['Chrome on iPhone', `${IPHONE} CriOS/138.0.7204.53 Mobile/15E148 Safari/604.1`],
    ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36'],
    ['Samsung Internet', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36'],
    ['Chrome on a computer', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36'],
    ['an iPhone view that names no app', `${IPHONE} Mobile/22F76`],
    ['nothing', ''],
  ])('not %s', (_, userAgent) => {
    expect(isInAppBrowser(userAgent)).toBe(false)
  })
})
