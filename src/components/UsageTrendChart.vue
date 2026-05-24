<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import * as echarts from 'echarts/core'
import { BarChart } from 'echarts/charts'
import { GraphicComponent, GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([BarChart, GraphicComponent, GridComponent, TooltipComponent, CanvasRenderer])

const CHART_GRID = {
  top: 36,
  right: 34,
  bottom: 44,
  left: 34,
}

const props = defineProps({
  rows: {
    type: Array,
    default: () => [],
  },
  formatter: {
    type: Function,
    required: true,
  },
  metric: {
    type: String,
    default: 'energy',
  },
})

const chartEl = ref(null)
let chart = null
let resizeObserver = null

const xInterval = computed(() => {
  const count = props.rows.length
  if (count <= 14) return 0
  if (count <= 24) return 1
  return 3
})
const unitLabel = computed(() => (props.metric === 'cost' ? '单位：元' : '单位：度'))
const dayBoundary = computed(() => {
  const index = props.rows.findIndex((row) => row.dayBoundaryLabel)
  if (index <= 0) return null
  return {
    index,
    label: props.rows[index].dayBoundaryLabel,
  }
})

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

watch(() => [props.rows, props.metric], renderChart, { deep: true })

function resizeChart() {
  chart?.resize()
  renderChart()
}

function formatLabelValue(value) {
  const number = Number(value) || 0
  if (!number) return ''
  if (props.metric === 'cost') return number.toFixed(2)
  return number.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })
}

function renderChart() {
  if (!chartEl.value) return
  if (!chart) {
    chart = echarts.init(chartEl.value, null, { renderer: 'canvas' })
  }

  const boundaryLine = getBoundaryLineGraphic()

  chart.setOption({
    animation: true,
    animationDuration: 760,
    animationDurationUpdate: 760,
    animationEasingUpdate: 'cubicOut',
    grid: {
      top: CHART_GRID.top,
      right: CHART_GRID.right,
      bottom: CHART_GRID.bottom,
      left: CHART_GRID.left,
      containLabel: false,
    },
    graphic: boundaryLine ? [boundaryLine] : [],
    tooltip: {
      trigger: 'axis',
      axisPointer: {
        type: 'shadow',
        shadowStyle: {
          color: 'rgba(189, 187, 255, 0.18)',
        },
      },
      backgroundColor: '#ffffff',
      borderColor: '#e5e5e5',
      borderWidth: 1,
      padding: [8, 10],
      textStyle: {
        color: '#0a0a0a',
        fontSize: 12,
      },
      formatter: (items) => {
        const item = items?.[0]
        if (!item) return ''
        const row = props.rows[item.dataIndex]
        const label = row?.rangeLabel || row?.label || item.name
        return `${label}<br/>${props.metric === 'cost' ? '费用' : '电量'}：${props.formatter(item.value)}`
      },
    },
    xAxis: {
      type: 'category',
      data: props.rows.map((row) => row.label),
      axisTick: {
        show: false,
      },
      axisLine: {
        lineStyle: {
          color: '#e5e5e5',
        },
      },
      axisLabel: {
        interval: xInterval.value,
        color: '#5a5a5c',
        fontFamily: '"Geist Mono", "SF Mono", Menlo, Consolas, monospace',
        fontSize: 11,
        margin: 14,
      },
    },
    yAxis: {
      type: 'value',
      show: false,
      min: 0,
      splitLine: {
        show: false,
      },
    },
    series: [
      {
        type: 'bar',
        data: props.rows.map((row) => Number(row.value) || 0),
        barMaxWidth: 22,
        barMinHeight: 4,
        itemStyle: {
          color: '#000000',
          borderRadius: [3, 3, 3, 3],
        },
        emphasis: {
          itemStyle: {
            color: '#313641',
          },
        },
        label: {
          show: true,
          position: 'top',
          distance: 6,
          color: '#0a0a0a',
          fontFamily: '"Geist Mono", "SF Mono", Menlo, Consolas, monospace',
          fontSize: 11,
          formatter: (item) => formatLabelValue(item.value),
        },
      },
    ],
  }, { replaceMerge: ['graphic'] })
}

function getBoundaryLineGraphic() {
  if (!dayBoundary.value || !chartEl.value || !props.rows.length) return null

  const { width, height } = chartEl.value.getBoundingClientRect()
  const plotWidth = Math.max(0, width - CHART_GRID.left - CHART_GRID.right)
  const plotHeight = Math.max(0, height - CHART_GRID.top - CHART_GRID.bottom)
  const x = CHART_GRID.left + (plotWidth * dayBoundary.value.index) / props.rows.length
  const y = CHART_GRID.top

  return {
    id: 'day-boundary',
    type: 'line',
    silent: true,
    z: 20,
    shape: {
      x1: x,
      y1: y,
      x2: x,
      y2: y + plotHeight,
    },
    style: {
      stroke: '#000000',
      lineDash: [6, 6],
      lineWidth: 1.5,
    },
  }
}
</script>

<template>
  <div class="trend-chart-wrap">
    <div class="trend-unit">{{ unitLabel }}</div>
    <div ref="chartEl" class="trend-chart" role="img" aria-label="用电趋势柱状图"></div>
  </div>
</template>

<style scoped>
.trend-chart-wrap {
  position: relative;
  width: 100%;
  min-width: 760px;
}

.trend-unit {
  position: absolute;
  top: 12px;
  left: 16px;
  z-index: 1;
  color: #959494;
  font-family: "PP Neue Montreal Mono", "Geist Mono", "SF Mono", Menlo, Consolas, monospace;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
}

.trend-chart {
  width: 100%;
  height: 288px;
}
</style>
