// What `speed.mjs` runs inside the page. Each function is sent as text: it can use nothing outside itself.

/** Before the page's own code: watches paints, shifts and long tasks, and when its content and first tap are ready. */
export function installProbe({ ready, target, storage }) {
  if (window.top !== window) return
  for (const [key, value] of Object.entries(storage)) localStorage.setItem(key, value)
  const isVisible = element => element.getClientRects().length > 0
  window.visibleElement = (selector, text, root) => [...(root === undefined ? document : root ?? document.createElement('i')).querySelectorAll(selector)].find(element => isVisible(element) && !element.disabled && text.test(element.getAttribute('aria-label') ?? element.textContent.trim()))
  window.visibleButton = (text, root) => window.visibleElement('button', text, root)
  const read = source => (0, eval)(`(${source})`)
  const [isReady, findTarget] = [read(ready), read(target)]

  const speed = window.__speed = { shifts: [], tasks: [], frames: [] }
  const observe = (type, take) => new PerformanceObserver(list => list.getEntries().forEach(take)).observe({ type, buffered: true })
  observe('paint', entry => entry.name === 'first-contentful-paint' && (speed.fcp = entry.startTime))
  observe('largest-contentful-paint', (entry) => {
    speed.lcp = entry.startTime
    speed.lcpFile = entry.url ? new URL(entry.url, location.href).pathname : undefined
    speed.lcpElement = entry.url ? `image ${new URL(entry.url, location.href).pathname.split('/').pop().slice(0, 12)}…` : `"${(entry.element?.textContent ?? '').trim().slice(0, 40)}"`
  })
  observe('layout-shift', entry => !entry.hadRecentInput && speed.shifts.push({ at: entry.startTime, value: entry.value }))
  observe('longtask', entry => speed.tasks.push({ start: entry.startTime, duration: entry.duration }))
  observe('long-animation-frame', entry => speed.frames.push(...entry.scripts.map(script => ({ start: script.startTime, duration: script.duration, file: script.sourceURL.split('?')[0], fn: script.sourceFunctionName, invoker: script.invoker.replace(/https?:\/\/[^/]+/, ''), layout: script.forcedStyleAndLayoutDuration }))))

  // Each photo the screen shows (`/media/…`): when its file was there, and when it was fully seen (the fade included).
  speed.photos = []
  const onScreen = (element) => {
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth
  }
  const fileOf = image => new URL(image.currentSrc || image.src, location.href).pathname
  document.addEventListener('load', ({ target }) => {
    if (target.tagName !== 'IMG' || !fileOf(target).startsWith('/media/')) return
    const photo = { file: fileOf(target), at: performance.now(), visible: onScreen(target), dialog: Boolean(target.closest('[role=dialog]')) }
    speed.photos.push(photo)
    if (!photo.visible) return
    const look = () => {
      if (target.isConnected && Number(getComputedStyle(target).opacity) < 0.99) return requestAnimationFrame(look)
      photo.seen = performance.now()
    }
    requestAnimationFrame(look)
  }, true)

  /** Every item on the screen shows its photo, not a blank or a blurred one, and the page has stopped moving. */
  let lastScroll = 0
  addEventListener('scroll', () => lastScroll = performance.now(), { passive: true })
  speed.screenShown = () => {
    if (performance.now() - lastScroll < 200) return false
    const photos = [...document.querySelectorAll('article img:not([aria-hidden])')].filter(onScreen)
    return photos.length > 0 && photos.every(image => image.complete && fileOf(image).startsWith('/media/') && getComputedStyle(image).opacity === '1')
  }

  // Vue keeps an element's listeners under a symbol named `_vei`: set when it hydrates or mounts it.
  const works = element => Object.getOwnPropertySymbols(element).some(symbol => symbol.description === '_vei' && element[symbol]?.onClick)
  const watch = setInterval(() => {
    if (!document.body) return
    if (speed.readyAt === undefined && isReady()) speed.readyAt = performance.now()
    const element = findTarget()
    if (element && works(element)) speed.targetAt = performance.now()
    if (speed.readyAt !== undefined && speed.targetAt !== undefined) clearInterval(watch)
  }, 10)

  /** Nothing loaded and no long task for a second. */
  speed.quiet = () => {
    if (document.readyState !== 'complete' || speed.readyAt === undefined) return false
    const last = Math.max(speed.readyAt, ...performance.getEntriesByType('resource').map(entry => entry.responseEnd || performance.now()), ...speed.tasks.map(task => task.start + task.duration))
    return performance.now() - last > 1000
  }
  const blocking = tasks => tasks.reduce((total, task) => total + Math.max(0, task.duration - 50), 0)
  speed.report = () => {
    // Session windows, as Chrome counts CLS: shifts under 1 s apart, at most 5 s together.
    let cls = 0
    let group
    for (const shift of speed.shifts) {
      group = group && shift.at - group.last < 1000 && shift.at - group.first < 5000 ? { ...group, last: shift.at, value: group.value + shift.value } : { first: shift.at, last: shift.at, value: shift.value }
      cls = Math.max(cls, group.value)
    }
    // Photos on the first screen, and those loaded though nobody sees them yet.
    const shown = new Set([...document.images].filter(image => fileOf(image).startsWith('/media/') && onScreen(image)).map(fileOf))
    const files = performance.getEntriesByType('resource').map(entry => ({ file: new URL(entry.name).pathname, start: entry.startTime, firstByte: entry.responseStart, end: entry.responseEnd, bytes: entry.encodedBodySize, sent: entry.transferSize }))
    const photoFiles = files.filter(entry => entry.file.startsWith('/media/'))
    const size = list => list.reduce((total, entry) => total + entry.bytes, 0) / 1024
    const largest = files.find(entry => entry.file === speed.lcpFile)
    // What shared the slow line with the largest photo, by kind.
    const beside = {}
    for (const entry of largest ? files : []) {
      if (entry === largest || !entry.sent || entry.end <= largest.start || entry.start >= largest.end) continue
      const kind = entry.file.startsWith('/media/') ? 'photos' : /\.js$/.test(entry.file) ? 'scripts' : 'other'
      beside[kind] = { files: (beside[kind]?.files ?? 0) + 1, kb: (beside[kind]?.kb ?? 0) + entry.bytes / 1024 }
    }
    const seen = speed.photos.filter(photo => photo.seen)
    const photos = {
      loaded: Math.min(...seen.map(photo => photo.at)), first: Math.min(...seen.map(photo => photo.seen)), all: Math.max(...seen.map(photo => photo.seen)),
      visible: photoFiles.filter(entry => shown.has(entry.file)).length, visibleKb: size(photoFiles.filter(entry => shown.has(entry.file))),
      hidden: photoFiles.filter(entry => !shown.has(entry.file)).length, hiddenKb: size(photoFiles.filter(entry => !shown.has(entry.file))),
    }
    return { photos: seen.length ? photos : undefined, largest: largest && { ...largest, beside }, fcp: speed.fcp, lcp: speed.lcp, lcpElement: speed.lcpElement, readyAt: speed.readyAt, targetAt: speed.targetAt, cls, tbt: blocking(speed.tasks.filter(task => task.start + task.duration > speed.fcp)), longTasks: speed.tasks, scripts: [...speed.frames].sort((a, b) => b.duration - a.duration) }
  }

  /** The share of the stylesheets whose selectors match nothing on the page (Chrome's own coverage counts a whole `@layer` as used). */
  speed.unusedCss = () => {
    let size = 0
    let unused = 0
    const read = (rules) => {
      for (const rule of rules) {
        if (rule.selectorText === undefined) {
          if (rule.cssRules) read(rule.cssRules)
          continue
        }
        size += rule.cssText.length
        const base = rule.selectorText.replace(/::?(?:before|after|placeholder|marker|selection|backdrop|file-selector-button|hover|focus|focus-visible|focus-within|active|disabled|checked|-[a-z-]+)(?![\w-])/g, '')
        try {
          if (!document.querySelector(base.replace(/(^|[\s,>+~(])(?=[,)\s>+~]|$)/g, '$1*'))) unused += rule.cssText.length
        }
        catch {
          // A selector this can't simplify counts as used.
        }
      }
    }
    for (const sheet of document.styleSheets) read(sheet.cssRules)
    return size ? unused / size : 0
  }

  /** Readies one tap: where to touch, and from then on every frame until `done` holds and is painted. */
  speed.arm = (targetSource, doneSource) => {
    const element = read(targetSource)()
    if (!element) return null
    element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    let box = element.getBoundingClientRect()
    // Clear of the sticky header and the order bar.
    if (!element.closest('[role=dialog], header, [role=toolbar]') && (box.top < 180 || box.bottom > innerHeight - 90)) {
      element.scrollIntoView({ block: 'center', behavior: 'instant' })
      box = element.getBoundingClientRect()
    }
    const done = read(doneSource)
    const before = { scroll: scrollY, element }
    speed.tapped = undefined
    speed.photos = []
    let start
    addEventListener('pointerdown', event => start = event.timeStamp, { once: true, capture: true })
    const check = () => {
      if (start === undefined || !done(before)) return requestAnimationFrame(check)
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        const end = performance.now()
        // The long-task observer reports a moment later.
        setTimeout(() => speed.tapped = { took: end - start, start, at: end, blocked: blocking(speed.tasks.filter(task => task.start + task.duration > start && task.start < end)) }, 60)
      }
      channel.port2.postMessage(null)
    }
    requestAnimationFrame(check)
    return { x: box.x + Math.min(box.width / 2, 60), y: box.y + box.height / 2 }
  }
}

/** Photo-like pictures (soft shapes and grain, so they compress like photos) in the photo editor's sizes. */
export async function drawPhotos(count) {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const draw = async (paint, width, height, quality = 0.82) => {
    const canvas = new OffscreenCanvas(width, height)
    canvas.getContext('2d').drawImage(paint, 0, 0, width, height)
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality })).arrayBuffer())
    return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
  }
  const photos = []
  for (let n = 0; n < count; n++) {
    const paint = new OffscreenCanvas(1200, 900)
    const context = paint.getContext('2d')
    context.fillStyle = `hsl(${random() * 60} 40% 70%)`
    context.fillRect(0, 0, 1200, 900)
    for (let shape = 0; shape < 260; shape++) {
      context.fillStyle = `hsl(${random() * 70} ${30 + random() * 50}% ${15 + random() * 70}% / ${0.2 + random() * 0.5})`
      context.beginPath()
      context.ellipse(random() * 1200, random() * 900, 8 + random() * 130, 8 + random() * 100, random() * 3, 0, 7)
      context.fill()
    }
    const grain = context.getImageData(0, 0, 1200, 900)
    for (let at = 0; at < grain.data.length; at += 4) {
      const noise = (random() - 0.5) * 14
      for (let channel = 0; channel < 3; channel++) grain.data[at + channel] += noise
    }
    context.putImageData(grain, 0, 0)
    photos.push({ source: await draw(paint, 1200, 900), card: await draw(paint, 480, 480), detail: await draw(paint, 1200, 900), detailSmall: await draw(paint, 600, 450), placeholder: `data:image/webp;base64,${await draw(paint, 16, 12, 0.5)}` })
  }
  return photos
}
