<script setup>
import { computed, onUnmounted, ref, watch } from 'vue'

const props = defineProps({
  value: {
    type: [Number, String],
    default: 0,
  },
  formatter: {
    type: Function,
    default: null,
  },
  duration: {
    type: Number,
    default: 520,
  },
})

const currentText = ref(formatValue(props.value))
const previousText = ref(currentText.value)
const nextText = ref(currentText.value)
const flipping = ref(false)
const flipKey = ref(0)
let flipTimer = 0

const displayChars = computed(() => splitChars(currentText.value))
const flipChars = computed(() => {
  const previousChars = splitChars(previousText.value)
  const nextChars = splitChars(nextText.value)
  const length = Math.max(previousChars.length, nextChars.length)

  return Array.from({ length }, (_, index) => ({
    key: `${flipKey.value}-${index}`,
    previous: previousChars[index] ?? '\u00a0',
    next: nextChars[index] ?? '\u00a0',
  }))
})

watch(
  () => formatValue(props.value),
  (formatted) => {
    if (formatted === currentText.value) return
    if (flipTimer) window.clearTimeout(flipTimer)

    previousText.value = currentText.value
    nextText.value = formatted
    flipping.value = true
    flipKey.value += 1

    flipTimer = window.setTimeout(() => {
      currentText.value = formatted
      flipping.value = false
      flipTimer = 0
    }, props.duration)
  },
)

onUnmounted(() => {
  if (flipTimer) window.clearTimeout(flipTimer)
})

function formatValue(value) {
  const number = toFiniteNumber(value)
  if (props.formatter) return props.formatter(number)
  return number.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
}

function splitChars(value) {
  return Array.from(String(value)).map((char) => (char === ' ' ? '\u00a0' : char))
}

function toFiniteNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}
</script>

<template>
  <span class="count-value" :class="{ flipping }" aria-live="polite">
    <template v-if="flipping">
      <span
        v-for="(char, index) in flipChars"
        :key="char.key"
        class="flip-char"
        :style="{ '--flip-delay': `${Math.min(index * 18, 144)}ms`, '--flip-duration': `${duration}ms` }"
      >
        <span class="flip-inner">
          <span class="flip-face flip-front">{{ char.previous }}</span>
          <span class="flip-face flip-back">{{ char.next }}</span>
        </span>
      </span>
    </template>
    <template v-else>
      <span v-for="(char, index) in displayChars" :key="`${char}-${index}`" class="flip-static">{{ char }}</span>
    </template>
  </span>
</template>

<style scoped>
.count-value {
  display: inline-flex;
  align-items: baseline;
  white-space: nowrap;
  color: inherit;
  font: inherit;
  line-height: inherit;
  perspective: 420px;
}

.flip-static,
.flip-char {
  display: inline-block;
  min-width: 0.28em;
  color: inherit;
  font: inherit;
  line-height: inherit;
  text-align: center;
}

.flip-char {
  position: relative;
  height: 1.08em;
  perspective: 420px;
}

.flip-inner {
  position: relative;
  display: grid;
  width: 100%;
  height: 100%;
  transform-style: preserve-3d;
  animation: flip-count var(--flip-duration) cubic-bezier(0.2, 0.74, 0.24, 1) both;
  animation-delay: var(--flip-delay);
}

.flip-face {
  grid-area: 1 / 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 0.28em;
  height: 1.08em;
  color: inherit;
  font: inherit;
  line-height: 1;
  backface-visibility: hidden;
  transform-origin: 50% 50%;
}

.flip-front {
  transform: rotateX(0deg);
}

.flip-back {
  transform: rotateX(180deg);
}

@keyframes flip-count {
  0% {
    transform: rotateX(0deg);
  }

  100% {
    transform: rotateX(-180deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .flip-inner {
    animation: none;
    transform: rotateX(-180deg);
  }
}
</style>
