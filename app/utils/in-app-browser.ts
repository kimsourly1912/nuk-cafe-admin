/**
 * The browsers built into other apps, where Google refuses to sign in ("disallowed_useragent"):
 * Facebook and Messenger, Instagram, TikTok, LINE, WeChat, Snapchat, LinkedIn, Pinterest, X, Telegram
 * on Android, and every Android WebView, which says `; wv)`. Anything else counts as a browser:
 * Google says so itself if it isn't.
 */
const IN_APP_BROWSERS = /\bFB(?:AN|AV|_IAB|IOS)\b|\bMessenger|\bInstagram\b|\bTikTok|\bmusical_ly|\bBytedanceWebview|\bLine\/|\bMicroMessenger\/|\bSnapchat\b|\bLinkedInApp\b|\bPinterest\/|\bTwitter for\b|\bTelegram-Android\/|; wv\)/

export const isInAppBrowser = (userAgent: string) => IN_APP_BROWSERS.test(userAgent)
