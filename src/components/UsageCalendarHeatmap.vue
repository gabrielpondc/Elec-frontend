<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { HeatmapChart } from 'echarts/charts'
import { CalendarComponent, TooltipComponent, VisualMapComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([HeatmapChart, CalendarComponent, TooltipComponent, VisualMapComponent, CanvasRenderer])

const props = defineProps({
  year: {
    type: [Number, String],
    required: true,
  },
  rows: {
    type: Array,
    default: () => [],
  },
  metric: {
    type: String,
    default: 'energy',
  },
  formatter: {
    type: Function,
    required: true,
  },
})

const chartEl = ref(null)
let chart = null
let resizeObserver = null

const CELL_SIZE = 14
const CALENDAR_TOP = 28
const CALENDAR_LEFT = 40
const CALENDAR_RIGHT = 16
const CALENDAR_BOTTOM = 12

const maxValue = computed(() => Math.max(...props.rows.map((row) => Number(row.value) || 0), props.metric === 'cost' ? 0.1 : 1))
const displayStartDate = computed(() => `${props.year}-01-01`)
const displayEndDate = computed(() => props.rows.at(-1)?.date || `${props.year}-12-31`)
const weekColumns = computed(() => {
  const year = Number(props.year)
  if (!Number.isFinite(year)) return 53
  const firstDay = new Date(year, 0, 1)
  const lastDay = parseDate(displayEndDate.value) || new Date(year, 11, 31)
  const daysInYear = Math.round((lastDay - firstDay) / 86400000) + 1
  return Math.ceil((firstDay.getDay() + daysInYear) / 7)
})
const chartStyle = computed(() => ({
  width: `${CALENDAR_LEFT + CALENDAR_RIGHT + weekColumns.value * CELL_SIZE}px`,
  height: `${CALENDAR_TOP + CALENDAR_BOTTOM + 7 * CELL_SIZE}px`,
}))

onMounted(async () => {
  await nextTick()
  renderChart()

  if (chartEl.value && 'ResizeObserver' in window) {
    resizeObserver = new ResizeObserver(() => chart?.resize())
    resizeObserver.observe(chartEl.value)
  }

  window.addEventListener('resize', resizeChart)
})

onUnmounted(() => {
  window.removeEventListener('resize', resizeChart)
  resizeObserver?.disconnect()
  chart?.dispose()
  chart = null
})

watch(() => [props.year, props.rows, props.metric], renderChart, { deep: true })

function resizeChart() {
  chart?.resize()
}

function parseDate(value) {
  const [year, month, day] = String(value || '').split('-').map(Number)
  if (!year || !month || !day) return null
  return new Date(year, month - 1, day)
}

function renderChart() {
  if (!chartEl.value) return
  if (!chart) {
    chart = echarts.init(chartEl.value, null, { renderer: 'canvas' })
  }

  chart.setOption({
    animation: true,
    animationDuration: 700,
    animationDurationUpdate: 700,
    animationEasingUpdate: 'cubicOut',
    tooltip: {
      position: 'top',
      backgroundColor: '#ffffff',
      borderColor: '#e5e5e5',
      borderWidth: 1,
      padding: [8, 10],
      textStyle: {
        color: '#0a0a0a',
        fontSize: 12,
      },
      formatter: (item) => {
        const [date, value] = item.data || []
        return `${date}<br/>${props.metric === 'cost' ? '金额' : '电量'}：${props.formatter(value)}`
      },
    },
    visualMap: {
      show: false,
      min: 0,
      max: maxValue.value,
      inRange: {
        color: ['#f4f4ff', '#dedcff', '#bdbbff', '#ef2cc1'],
      },
    },
    calendar: {
      top: CALENDAR_TOP,
      left: CALENDAR_LEFT,
      right: CALENDAR_RIGHT,
      bottom: CALENDAR_BOTTOM,
      range: [displayStartDate.value, displayEndDate.value],
      cellSize: [CELL_SIZE, CELL_SIZE],
      splitLine: {
        show: true,
        lineStyle: {
          color: '#ffffff',
          width: 2,
        },
      },
      itemStyle: {
        color: '#f4f4ff',
        borderWidth: 1,
        borderColor: '#ebebeb',
      },
      yearLabel: {
        show: false,
      },
      monthLabel: {
        color: '#5a5a5c',
        fontSize: 12,
        nameMap: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
      },
      dayLabel: {
        firstDay: 0,
        color: '#5a5a5c',
        fontSize: 12,
        nameMap: ['日', '一', '二', '三', '四', '五', '六'],
      },
    },
    series: [
      {
        type: 'heatmap',
        coordinateSystem: 'calendar',
        data: props.rows.map((row) => [row.date, Number(row.value) || 0]),
        emphasis: {
          itemStyle: {
            borderColor: '#0a0a0a',
            borderWidth: 1,
          },
        },
      },
    ],
  })
}
</script>

<template>
  <div ref="chartEl" class="calendar-heatmap" :style="chartStyle" role="img" aria-label="年度用电密度"></div>
</template>

<style scoped>
.calendar-heatmap {
  flex: 0 0 auto;
}
</style>
