/**
 * The customer's motion a page starts itself (D345, ui.md §11): what CSS can't know, like where
 * something was. The curve is `--ease-glide`; the Web Animations API can't read a variable, so change
 * them together.
 */
export const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)'

export const lessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Plays `frames` on an element; nothing for someone who asks for less motion. */
export function glide(element: Element | null | undefined, frames: Keyframe[], duration: number): Animation | undefined {
  if (!element || lessMotion()) return
  return element.animate(frames, { duration, easing: GLIDE })
}

/** Someone tapped or typed on this page: what changes before that was only being read from storage. */
export const personActed = () => navigator.userActivation?.hasBeenActive ?? true

/** Small, a little too big, then its size: something that just changed. */
export const popFrames = (options: { from: number, over: number, at: number }): Keyframe[] => [
  { transform: `scale(${options.from})` },
  { transform: `scale(${options.over})`, offset: options.at },
  { transform: 'none' },
]
