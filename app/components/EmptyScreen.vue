<script setup lang="ts">
/**
 * A customer's screen with nothing on it (D345): a drawing in the cafe's color, a short title, one
 * line and one button (the default slot). The same everywhere: an empty order, no orders, a search
 * without a match, a menu that isn't ready, an order that isn't there, no internet.
 *
 * The drawing sways around its foot without end: the one decoration that loops (ui.md §11).
 *
 * @example
 * <EmptyScreen picture="bag" title="Your order is empty" text="Your next coffee is waiting.">
 *   <UButton label="See the menu" size="lg" :to="tenantPath('/')" />
 * </EmptyScreen>
 */
defineProps<{
  picture: 'bag' | 'ticket' | 'find' | 'board' | 'off'
  title: string
  text: string
  /** In the card beside the menu. */
  small?: boolean
}>()
</script>

<template>
  <div
    role="status"
    class="flex flex-col items-center justify-center text-center motion-safe:animate-settle"
    :class="small ? 'px-5 py-7' : 'px-6 pt-8 pb-12'"
  >
    <svg
      viewBox="0 0 160 150"
      aria-hidden="true"
      class="mb-4 overflow-visible fill-none stroke-current text-primary"
      :class="small ? 'w-33' : 'w-46'"
      stroke-width="3"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <ellipse
        cx="80"
        cy="78"
        rx="68"
        ry="62"
        class="fill-primary/10 stroke-none"
      />
      <ellipse
        cx="80"
        cy="133"
        rx="36"
        ry="4"
        class="fill-current stroke-none opacity-15"
      />
      <g class="origin-[80px_130px] motion-safe:animate-sway">
        <template v-if="picture === 'bag'">
          <path
            class="fill-(--ui-bg)"
            d="M50 52h60l6 66a6 6 0 0 1-6 6H50a6 6 0 0 1-6-6z"
          />
          <path d="M64 62V46a16 16 0 0 1 32 0v16" />
          <path
            class="opacity-55"
            d="M68 84v1M92 84v1M71 94q9 7 18 0"
          />
        </template>
        <template v-else-if="picture === 'ticket'">
          <path
            class="fill-(--ui-bg)"
            d="M48 30h64v42a8 8 0 0 0 0 16v34l-8-6-8 6-8-6-8 6-8-6-8 6-8-6-8 6V88a8 8 0 0 0 0-16z"
          />
          <path
            class="opacity-55"
            d="M64 48h32M70 60h20"
          />
          <path
            d="M62 80h36"
            stroke-dasharray="4 6"
          />
          <path
            class="opacity-55"
            d="M64 96h20"
          />
        </template>
        <template v-else-if="picture === 'find'">
          <path
            class="fill-(--ui-bg)"
            d="M44 62h56v28a24 24 0 0 1-24 24h-8a24 24 0 0 1-24-24z"
          />
          <path d="M100 70h6a12 12 0 0 1 0 24h-7M40 124h64" />
          <circle
            class="fill-(--ui-bg)"
            cx="104"
            cy="52"
            r="20"
          />
          <path d="m118 67 14 15" />
          <path
            class="opacity-55"
            d="M98 47q6-7 12 0t-6 9M104 63v.5"
          />
        </template>
        <template v-else-if="picture === 'board'">
          <rect
            class="fill-(--ui-bg)"
            x="42"
            y="32"
            width="76"
            height="76"
            rx="8"
          />
          <path d="m58 108-8 18M102 108l8 18" />
          <path
            class="opacity-55"
            d="M58 50h28M58 66h44M58 82h36"
          />
          <path d="M70 32q10-14 20 0" />
        </template>
        <template v-else>
          <path
            class="fill-(--ui-bg)"
            d="M44 66h56v28a24 24 0 0 1-24 24h-8a24 24 0 0 1-24-24z"
          />
          <path d="M100 74h6a12 12 0 0 1 0 24h-7M40 128h64" />
          <path
            class="opacity-55"
            d="M50 46a32 32 0 0 1 44 0M60 56a18 18 0 0 1 24 0M44 34l56 30"
          />
        </template>
      </g>
    </svg>
    <h2 class="text-xl font-semibold wrap-anywhere text-highlighted">
      {{ title }}
    </h2>
    <p class="mt-1.5 max-w-xs text-muted">
      {{ text }}
    </p>
    <div
      v-if="$slots.default"
      class="mt-5"
    >
      <slot />
    </div>
  </div>
</template>
