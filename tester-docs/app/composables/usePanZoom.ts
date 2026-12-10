/**
 * Pan and zoom for a drawing in a box (D303): the diagram modal. The content is moved with a CSS
 * transform; nothing is redrawn. Wheel and pinch zoom around the pointer, a drag moves, and the
 * buttons and keys (+, −, 0) zoom around the middle.
 */

export interface PanZoomOptions {
  /** The box the drawing moves in. */
  viewport: Ref<HTMLElement | null>
  /** The drawing's natural size, to fit it in the box. */
  contentSize: () => { width: number, height: number } | null
  minScale?: number
  maxScale?: number
}

export interface PanZoom {
  transform: ComputedRef<string>
  scale: Ref<number>
  fit: () => void
  zoomBy: (factor: number) => void
  onWheel: (event: WheelEvent) => void
  onPointerDown: (event: PointerEvent) => void
  onPointerMove: (event: PointerEvent) => void
  onPointerUp: (event: PointerEvent) => void
  onKeydown: (event: KeyboardEvent) => void
}

export function usePanZoom(options: PanZoomOptions): PanZoom {
  const { viewport, contentSize } = options
  const minScale = options.minScale ?? 0.2
  const maxScale = options.maxScale ?? 6
  const scale = ref(1)
  const x = ref(0)
  const y = ref(0)
  const pointers = new Map<number, { x: number, y: number }>()
  let pinchDistance = 0

  const clampScale = (value: number) => Math.min(maxScale, Math.max(minScale, value))

  /** Zooms by `factor`, keeping the point at (`atX`, `atY`) in the box where it is. */
  function zoomAround(factor: number, atX: number, atY: number) {
    const next = clampScale(scale.value * factor)
    const applied = next / scale.value
    x.value = atX - (atX - x.value) * applied
    y.value = atY - (atY - y.value) * applied
    scale.value = next
  }

  function boxPoint(clientX: number, clientY: number) {
    const rect = viewport.value?.getBoundingClientRect()
    return rect ? { x: clientX - rect.left, y: clientY - rect.top } : { x: 0, y: 0 }
  }

  function fit() {
    const box = viewport.value
    const size = contentSize()
    if (!box || !size || !size.width || !size.height) return
    const margin = 24
    scale.value = clampScale(Math.min((box.clientWidth - margin * 2) / size.width, (box.clientHeight - margin * 2) / size.height))
    x.value = (box.clientWidth - size.width * scale.value) / 2
    y.value = (box.clientHeight - size.height * scale.value) / 2
  }

  function zoomBy(factor: number) {
    const box = viewport.value
    if (box) zoomAround(factor, box.clientWidth / 2, box.clientHeight / 2)
  }

  function onWheel(event: WheelEvent) {
    event.preventDefault()
    const at = boxPoint(event.clientX, event.clientY)
    zoomAround(event.deltaY < 0 ? 1.15 : 1 / 1.15, at.x, at.y)
  }

  /**
   * The box takes the pointer only once it moves past DRAG_START: a press that doesn't move stays a
   * click on what is under it (a step's box in the flow map), since a captured pointer's click goes
   * to the box instead.
   */
  const DRAG_START = 4
  const dragging = new Set<number>()

  function onPointerDown(event: PointerEvent) {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    pinchDistance = 0
  }

  function onPointerMove(event: PointerEvent) {
    const previous = pointers.get(event.pointerId)
    if (!previous) return
    if (!dragging.has(event.pointerId)) {
      if (Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < DRAG_START) return
      dragging.add(event.pointerId);
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    }
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pointers.size === 1) {
      x.value += event.clientX - previous.x
      y.value += event.clientY - previous.y
      return
    }
    const [a, b] = [...pointers.values()]
    if (!a || !b) return
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    if (pinchDistance) {
      const middle = boxPoint((a.x + b.x) / 2, (a.y + b.y) / 2)
      zoomAround(distance / pinchDistance, middle.x, middle.y)
    }
    pinchDistance = distance
  }

  function onPointerUp(event: PointerEvent) {
    pointers.delete(event.pointerId)
    dragging.delete(event.pointerId)
    pinchDistance = 0
  }

  function onKeydown(event: KeyboardEvent) {
    const step = 40
    const moves: Record<string, () => void> = {
      '+': () => zoomBy(1.25),
      '=': () => zoomBy(1.25),
      '-': () => zoomBy(1 / 1.25),
      '0': fit,
      'ArrowLeft': () => { x.value += step },
      'ArrowRight': () => { x.value -= step },
      'ArrowUp': () => { y.value += step },
      'ArrowDown': () => { y.value -= step },
    }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    move()
  }

  const transform = computed(() => `translate(${x.value}px, ${y.value}px) scale(${scale.value})`)

  return { transform, scale, fit, zoomBy, onWheel, onPointerDown, onPointerMove, onPointerUp, onKeydown }
}
