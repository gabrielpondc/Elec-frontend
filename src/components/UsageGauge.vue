<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { GaugeChart } from 'echarts/charts'
import { CanvasRenderer } from 'echarts/renderers'
import CountValue from './CountValue.vue'

echarts.use([GaugeChart, CanvasRenderer])

const props = defineProps({
  balanceValue: {
    type: Number,
    default: 0,
  },
  cycleMaxValue: {
    type: Number,
    default: 0,
  },
  usedValue: {
    type: Number,
    default: 0,
  },
  pendingValue: {
    type: Number,
    default: 0,
  },
  todayKwh: {
    type: Number,
    default: 0,
  },
  availableKwh: {
    type: Number,
    default: 0,
  },
  resetLabel: {
    type: String,
    default: '',
  },
  updatedAt: {
    type: String,
    default: '',
  },
  moneyFormatter: {
    type: Function,
    required: true,
  },
  kwhFormatter: {
    type: Function,
    required: true,
  },
})

const visualBalance = computed(() => Math.max(0, props.balanceValue - props.pendingValue))
const safeCycleMax = computed(() => Math.max(props.cycleMaxValue, props.balanceValue, 1))
const remainingRatio = computed(() => Math.min(1, Math.max(0, visualBalance.value / safeCycleMax.value)))
const usedValueSafe = computed(() => Math.min(safeCycleMax.value, Math.max(props.usedValue, safeCycleMax.value - visualBalance.value, 0)))
const percentValue = computed(() => remainingRatio.value * 100)
const unitPriceEstimate = computed(() => {
  if (props.availableKwh > 0 && props.balanceValue > 0) return props.balanceValue / props.availableKwh
  if (props.todayKwh > 0 && props.pendingValue > 0) return props.pendingValue / props.todayKwh
  return 0
})
const visualAvailableKwh = computed(() => {
  if (!unitPriceEstimate.value) return props.availableKwh
  return Math.max(0, visualBalance.value / unitPriceEstimate.value)
})
const safeKwhMax = computed(() => {
  if (!unitPriceEstimate.value) return Math.max(props.availableKwh, 1)
  return Math.max(visualAvailableKwh.value, safeCycleMax.value / unitPriceEstimate.value, 1)
})
const gaugeTone = computed(() => {
  if (remainingRatio.value <= 0.15) return 'danger'
  if (remainingRatio.value <= 0.4) return 'warning'
  return 'good'
})
const gaugeAccent = computed(() => {
  if (gaugeTone.value === 'danger') return '#ef2cc1'
  if (gaugeTone.value === 'warning') return '#fc4c02'
  return '#000000'
})

const chartEl = ref(null)
let chart = null
let resizeObserver = null

onMounted(async () => {
  await nextTick()
  renderGauge()

  if (chartEl.value && 'ResizeObserver' in window) {
    resizeObserver = new ResizeObserver(() => chart?.resize())
    resizeObserver.observe(chartEl.value)
  }

  window.addEventListener('resize', resizeGauge)
})

onUnmounted(() => {
  window.removeEventListener('resize', resizeGauge)
  resizeObserver?.disconnect()
  chart?.dispose()
  chart = null
})

watch([percentValue, gaugeTone, safeCycleMax, visualBalance, safeKwhMax, visualAvailableKwh], renderGauge)

function formatPercent(value) {
  return `${Math.round(value)}%`
}

function resizeGauge() {
  chart?.resize()
}

function renderGauge() {
  if (!chartEl.value) return
  if (!chart) {
    chart = echarts.init(chartEl.value, null, { renderer: 'canvas' })
  }

  chart.setOption({
    animation: true,
    animationDuration: 880,
    animationDurationUpdate: 880,
    animationEasingUpdate: 'cubicOut',
    series: [
      {
        type: 'gauge',
        min: 0,
        max: Number(safeKwhMax.value.toFixed(2)),
        startAngle: 205,
        endAngle: -25,
        center: ['50%', '62%'],
        radius: '84%',
        splitNumber: 5,
        axisLine: {
          lineStyle: {
            width: 5,
            color: [
              [0.28, '#fc4c02'],
              [0.58, '#ef2cc1'],
              [0.82, '#bdbbff'],
              [1, '#c8f6f9'],
            ],
          },
        },
        axisTick: {
          distance: 5,
          splitNumber: 4,
          length: 5,
          lineStyle: {
            color: 'auto',
            width: 1,
          },
        },
        splitLine: {
          distance: 5,
          length: 11,
          lineStyle: {
            color: 'auto',
            width: 1.5,
          },
        },
        axisLabel: {
          distance: 19,
          color: '#7d7d80',
          fontSize: 10,
          fontWeight: 500,
          formatter: formatKwhTick,
        },
        pointer: {
          show: true,
          icon: 'path://M-3 -3 L0 -58 L3 -3 L0 3 Z',
          length: '56%',
          width: 8,
          offsetCenter: [0, '7%'],
          itemStyle: {
            color: gaugeAccent.value,
          },
        },
        anchor: {
          show: true,
          showAbove: true,
          size: 11,
          itemStyle: {
            color: gaugeAccent.value,
            borderColor: '#ffffff',
            borderWidth: 3,
          },
        },
        detail: {
          show: false,
        },
        title: {
          show: false,
        },
        data: [
          {
            value: Number(visualAvailableKwh.value.toFixed(2)),
          },
        ],
      },
      {
        type: 'gauge',
        min: 0,
        max: Number(safeCycleMax.value.toFixed(2)),
        startAngle: 205,
        endAngle: -25,
        center: ['50%', '62%'],
        radius: '62%',
        splitNumber: 4,
        axisLine: {
          lineStyle: {
            width: 1,
            color: [[1, 'rgba(10, 10, 10, 0.1)']],
          },
        },
        axisTick: {
          distance: 1,
          splitNumber: 2,
          length: 4,
          lineStyle: {
            color: 'rgba(10, 10, 10, 0.22)',
            width: 1,
          },
        },
        splitLine: {
          distance: 1,
          length: 8,
          lineStyle: {
            color: 'rgba(10, 10, 10, 0.3)',
            width: 1,
          },
        },
        axisLabel: {
          distance: -22,
          color: '#3a3a3c',
          fontSize: 10,
          fontWeight: 500,
          formatter: formatMoneyTick,
        },
        pointer: {
          show: false,
        },
        anchor: {
          show: false,
        },
        title: {
          show: false,
        },
        detail: {
          show: false,
        },
        data: [
          {
            value: visualBalance.value,
          },
        ],
      },
    ],
  })
}

function formatMoneyTick(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  const max = safeCycleMax.value
  if (isEdgeTick(number, max)) return ''
  if (Math.abs(number - max / 2) < Math.max(0.5, max * 0.02)) return `¥${Math.round(max / 2)}`
  return ''
}

function formatKwhTick(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  if (isEdgeTick(number, safeKwhMax.value)) return ''
  return `${trimNumber(number, 0)}度`
}

function isEdgeTick(value, max) {
  const tolerance = Math.max(0.5, max * 0.02)
  return Math.abs(value) < tolerance || Math.abs(value - max) < tolerance
}

function formatAvailableKwh(value) {
  return `${trimNumber(value, 1)} 度`
}

function trimNumber(value, digits = 1) {
  return Number(value || 0).toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  })
}
</script>

<template>
  <section class="usage-gauge" :class="gaugeTone" aria-label="电表计费仪表盘">
    <div class="gauge-shell">
      <div class="gauge-head">
        <div>
          <span>充值周期</span>
          <strong>{{ resetLabel || '等待充值记录' }}</strong>
        </div>
        <em><CountValue :value="percentValue" :formatter="formatPercent" /></em>
      </div>

      <div ref="chartEl" class="gauge-chart" role="img" aria-label="可用电量与余额仪表盘"></div>

      <div class="gauge-readout">
        <span>预计余额</span>
        <strong><CountValue :value="visualBalance" :formatter="moneyFormatter" /></strong>
        <small>
          可用 <CountValue :value="visualAvailableKwh" :formatter="formatAvailableKwh" />
        </small>
      </div>

      <div class="gauge-range">
        <span>空</span>
        <span>满</span>
      </div>
    </div>

    <div class="gauge-stats">
      <div>
        <span>本轮已用</span>
        <strong><CountValue :value="usedValueSafe" :formatter="moneyFormatter" /></strong>
      </div>
      <div>
        <span>满表余额</span>
        <strong><CountValue :value="safeCycleMax" :formatter="moneyFormatter" /></strong>
      </div>
      <div>
        <span>今日电量</span>
        <strong><CountValue :value="todayKwh" :formatter="kwhFormatter" /></strong>
      </div>
      <div>
        <span>预计可用</span>
        <strong><CountValue :value="visualAvailableKwh" :formatter="kwhFormatter" /></strong>
      </div>
    </div>
  </section>
</template>

<style scoped>
.usage-gauge {
  display: grid;
  gap: 14px;
  --gauge-accent: var(--primary);
  --gauge-soft: rgba(200, 246, 249, 0.46);
}

.usage-gauge.warning {
  --gauge-accent: var(--accent-orange);
  --gauge-soft: rgba(252, 76, 2, 0.14);
}

.usage-gauge.danger {
  --gauge-accent: var(--accent-magenta);
  --gauge-soft: rgba(239, 44, 193, 0.14);
}

.gauge-shell {
  position: relative;
  display: grid;
  min-height: 296px;
  padding: 16px 18px 18px;
  overflow: hidden;
  border: 1px solid var(--hairline);
  border-radius: 4px;
  background:
    radial-gradient(circle at 50% 66%, var(--gauge-soft), transparent 30%),
    var(--canvas);
}

.gauge-head {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.gauge-head div {
  display: grid;
  gap: 3px;
}

.gauge-head span,
.gauge-head strong,
.gauge-head em {
  line-height: 1.35;
}

.gauge-head span {
  color: var(--steel);
  font-family: var(--mono-font);
  font-size: 12px;
  letter-spacing: 0.05px;
  text-transform: uppercase;
}

.gauge-head strong {
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}

.gauge-head em {
  min-width: 48px;
  padding: 3px 8px;
  border-radius: 4px;
  color: var(--gauge-accent);
  background: var(--gauge-soft);
  font-style: normal;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
}

.gauge-chart {
  position: relative;
  z-index: 1;
  justify-self: center;
  width: min(100%, 360px);
  height: 236px;
  margin-top: 0;
}

.gauge-readout {
  position: absolute;
  top: auto;
  bottom: 16px;
  left: 50%;
  z-index: 2;
  display: grid;
  width: min(178px, calc(100% - 56px));
  padding: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  transform: translateX(-50%);
  text-align: center;
  pointer-events: none;
}

.gauge-readout span,
.gauge-readout small,
.gauge-range {
  color: var(--steel);
  font-size: 10px;
  line-height: 1.4;
}

.gauge-readout strong {
  color: var(--ink);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.12;
}

.gauge-readout small {
  margin-top: 4px;
  white-space: nowrap;
}

.gauge-readout small {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}

.gauge-head em .count-value,
.gauge-readout small .count-value {
  color: inherit;
  font: inherit;
  line-height: inherit;
}

.gauge-range {
  position: absolute;
  right: 32px;
  bottom: 20px;
  left: 32px;
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
}

.gauge-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.gauge-stats div {
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--hairline);
  border-radius: 4px;
  background: var(--canvas);
}

.gauge-stats span,
.gauge-stats strong {
  display: block;
}

.gauge-stats span {
  color: var(--steel);
  font-size: 12px;
  line-height: 1.4;
}

.gauge-stats strong {
  margin-top: 6px;
  color: var(--ink);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.2;
}

.gauge-stats strong .count-value {
  color: inherit;
  font: inherit;
  line-height: inherit;
}

@media (max-width: 560px) {
  .gauge-readout small {
    white-space: normal;
  }

  .gauge-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  .gauge-chart,
  .gauge-chart * {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
</style>
