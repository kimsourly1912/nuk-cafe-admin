window.askPhotoWhenNear = (() => {
  const near = new Set()
  let observer, timer
  const ask = () => {
    for (const photo of near) {
      observer.unobserve(photo)
      photo.previousElementSibling?.setAttribute('media', 'all')
    }
    near.clear()
  }
  const watchWithin = (rootMargin) => {
    observer?.disconnect()
    observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) near[isIntersecting ? 'add' : 'delete'](target)
      clearTimeout(timer)
      timer = setTimeout(ask, 150)
    }, { rootMargin })
    for (const photo of document.querySelectorAll('source[data-later]:not([media=all]) + img')) observer.observe(photo)
  }
  watchWithin('0px')
  addEventListener('load', () => watchWithin('1000px'), { once: true })
  return photo => observer.observe(photo)
})()
