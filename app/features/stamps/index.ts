// Public API of the stamps feature (D346): the card as customers see it. Its settings page is rendered
// by its route file; never export it from here.
export { stampsNavigation } from './navigation'
export { default as StampCard } from './components/StampCard.vue'
export { default as StampCardButton } from './components/StampCardButton.vue'
export { useStampCard } from './composables/useStampCard'
// The orders whose new stamps already dropped in on this device.
export { useShownStamps } from './composables/useShownStamps'
