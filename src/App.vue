<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import {
  AlertTriangle,
  BadgeCheck,
  BatteryCharging,
  CircleGauge,
  CreditCard,
  PlugZap,
  ReceiptText,
  RefreshCcw,
  TrendingUp,
  WalletCards,
} from '@lucide/vue'
import CountValue from './components/CountValue.vue'
import UsageCalendarHeatmap from './components/UsageCalendarHeatmap.vue'
import ParticleGlobe from './components/ParticleGlobe.vue'
import UsageGauge from './components/UsageGauge.vue'
import UsageTrendChart from './components/UsageTrendChart.vue'

const APP_BASE_PATH = normalizeAppBasePath(import.meta.env.BASE_URL || '/')
const API_BASE = import.meta.env.VITE_API_BASE ?? (import.meta.env.DEV ? '' : APP_BASE_PATH.replace(/\/$/, ''))
const SESSION_KEY = 'blt-electricity-session'
const PAYMENT_HOME_URL = appPath('/official-payment.html#/pages/order/pay')
const DETAIL_LOOKBACK_DAYS = 2
const DETAIL_LAG_HOURS = 4
const SETTLEMENT_HOUR = 8
const AUTO_LOGIN = {
  identity: 1,
  username: '',
  password: '',
}

const defaultDetailDate = getChinaDate()
const initialMonth = defaultDetailDate.slice(0, 7)
const initialYear = defaultDetailDate.slice(0, 4)

const session = ref(null)
const accountInfo = ref(null)
const usageStats = ref(null)
const latestRecords = ref([])
const transactions = ref([])
const detailRows = ref([])
const consumptionRecords = ref([])
const heatmapRecords = ref([])
const booting = ref(true)
const rangeType = ref(1)
const chartMetric = ref('energy')
const selectedDate = ref(defaultDetailDate)
const selectedMonth = ref(initialMonth)
const selectedYear = ref(initialYear)
const transactionMonth = ref(initialMonth)
const consumptionMonth = ref(initialMonth)
const currentClock = ref(formatClock(new Date()))
const errorMessage = ref('')
const isAutoDetailWindow = ref(true)
let liveRefreshTimer = null
let clockTimer = null
let loginPromise = null
let authRecoveryPromise = null

const loading = reactive({
  login: false,
  overview: false,
  detail: false,
  transactions: false,
  consumption: false,
  heatmap: false,
  live: false,
})

onMounted(async () => {
  startClock()

  try {
    localStorage.removeItem(SESSION_KEY)
    await login({ startPolling: false })
  } finally {
    booting.value = false
    if (session.value?.token) startLiveRefresh()
  }
})

onUnmounted(() => {
  stopLiveRefresh()
  stopClock()
})

const isBusy = computed(() => loading.overview || loading.detail || loading.transactions || loading.consumption)

const user = computed(() => session.value?.user ?? null)

const balanceValue = computed(() => toNumber(accountInfo.value?.balance))
const costValue = computed(() => toNumber(accountInfo.value?.cost))
const totalElectricity = computed(() => toNumber(usageStats.value?.totalElectricity))
const todayElectricity = computed(() => toNumber(usageStats.value?.todayElectricity))
const monthElectricity = computed(() => toNumber(usageStats.value?.monthElectricity))

const electricityPrice = computed(() => {
  if (unitPrice.value) return unitPrice.value
  if (!totalElectricity.value || !costValue.value) return null
  return costValue.value / totalElectricity.value
})

const unitPrice = computed(() => {
  const recordWithPrice = consumptionRecords.value.find((record) => getRecordPrice(record))
  return getRecordPrice(recordWithPrice)
})

const estimatedRemainingKwh = computed(() => {
  if (!electricityPrice.value || !balanceValue.value) return null
  return balanceValue.value / electricityPrice.value
})

const latestRecharge = computed(() => {
  const candidates = [
    ...transactions.value
      .filter((record) => record.payStatus === 1)
      .map((record) => ({
        amount: toNumber(record.amount),
        time: record.createTime,
        dateKey: String(record.createTime || '').slice(0, 10),
        precision: 2,
        timestamp: toTimestamp(record.createTime),
      })),
    ...latestRecords.value
      .filter((record) => record.type === 2)
      .map((record) => ({
        amount: toNumber(record.amount),
        time: record.createTime,
        dateKey: String(record.createTime || '').slice(0, 10),
        precision: String(record.createTime || '').length > 10 ? 2 : 1,
        timestamp: toTimestamp(String(record.createTime || '').length <= 10 ? `${record.createTime} 23:59:59` : record.createTime),
      })),
  ].filter((record) => record.amount > 0 && record.timestamp > 0)

  return candidates.sort((a, b) => {
    const dateOrder = String(b.dateKey).localeCompare(String(a.dateKey))
    if (dateOrder) return dateOrder
    if (b.precision !== a.precision) return b.precision - a.precision
    return b.timestamp - a.timestamp
  })[0] ?? null
})

const cycleConsumptionRecords = computed(() => {
  if (!latestRecharge.value) return consumptionRecords.value
  return consumptionRecords.value.filter((record) => toTimestamp(record.createTime) > latestRecharge.value.timestamp)
})

const cycleSettledCost = computed(() => cycleConsumptionRecords.value.reduce((total, row) => total + toNumber(row.consumeSum), 0))
const rechargeCycleMaxBalance = computed(() => {
  const balanceAfterRecharge = balanceValue.value + cycleSettledCost.value
  return Math.max(balanceValue.value, balanceAfterRecharge, latestRecharge.value?.amount || 0)
})
const rechargeCycleUsedBalance = computed(() => Math.max(0, rechargeCycleMaxBalance.value - balanceValue.value))
const rechargeBeforeBalance = computed(() => Math.max(0, rechargeCycleMaxBalance.value - (latestRecharge.value?.amount || 0)))
const rechargeCycleLabel = computed(() => {
  if (!latestRecharge.value?.time) return '当前周期'
  return `${formatShortDate(latestRecharge.value.time)} 充值后`
})
const rechargeCycleDetail = computed(() => {
  if (!latestRecharge.value?.amount) return '充值后余额作为满表'
  return `原余额 ${formatMoney(rechargeBeforeBalance.value)} + 充值 ${formatMoney(latestRecharge.value.amount)}`
})

const averageDailyCost = computed(() => {
  const recentCosts = sortedConsumptionRecords.value.map((record) => toNumber(record.consumeSum)).filter((cost) => cost > 0).slice(0, 7)
  if (recentCosts.length) return recentCosts.reduce((total, cost) => total + cost, 0) / recentCosts.length
  return estimatedTodayCost.value
})

const estimatedRemainDays = computed(() => {
  if (!averageDailyCost.value) return 0
  return Math.max(0, balanceValue.value / averageDailyCost.value)
})

const balanceState = computed(() => {
  if (!accountInfo.value) return { label: '等待数据', tone: 'neutral', icon: CircleGauge }
  if (balanceValue.value < 30) return { label: '余额偏低', tone: 'warning', icon: AlertTriangle }
  return { label: '余额正常', tone: 'good', icon: BadgeCheck }
})

const metricCards = computed(() => [
  {
    title: '本轮已用',
    value: rechargeCycleUsedBalance.value,
    formatter: formatMoney,
    detail: rechargeCycleLabel.value,
    icon: ReceiptText,
    tone: 'amber',
  },
  {
    title: '满表余额',
    value: rechargeCycleMaxBalance.value,
    formatter: formatMoney,
    detail: rechargeCycleDetail.value,
    icon: CircleGauge,
    tone: 'mint',
  },
  {
    title: '预计天数',
    value: estimatedRemainDays.value,
    formatter: formatDays,
    detail: averageDailyCost.value ? `按日均 ${formatMoney(averageDailyCost.value)}` : '等待扣费数据',
    icon: WalletCards,
    tone: 'green',
  },
  {
    title: '本月用电',
    value: monthElectricity.value,
    formatter: formatKwh,
    detail: latestSettledCost.value ? `最新扣费 ${formatMoney(latestSettledCost.value)}` : '等待扣费数据',
    icon: TrendingUp,
    tone: 'blue',
  },
])

const detailTotal = computed(() => sumRows(detailRows.value))
const detailAverage = computed(() => (detailRows.value.length ? detailTotal.value / detailRows.value.length : 0))
const monthSettledCost = computed(() => consumptionRecords.value.reduce((total, row) => total + toNumber(row.consumeSum), 0))
const monthSettledDosage = computed(() => consumptionRecords.value.reduce((total, row) => total + toNumber(row.dosage), 0))
const estimatedTodayCost = computed(() => todayElectricity.value * (unitPrice.value || electricityPrice.value || 0))
const unsettledDosage = computed(() => {
  if (consumptionMonth.value !== getChinaDate().slice(0, 7)) return 0
  return Math.max(0, monthElectricity.value - monthSettledDosage.value)
})
const unsettledCost = computed(() => unsettledDosage.value * chartUnitPrice.value)
const estimatedBalanceAfterUnsettled = computed(() => balanceValue.value - unsettledCost.value)
const chartUnitPrice = computed(() => unitPrice.value || electricityPrice.value || 0)
const latestConsumptionRecord = computed(() => sortedConsumptionRecords.value[0] ?? null)
const sortedConsumptionRecords = computed(() => {
  return [...consumptionRecords.value].sort((a, b) => String(b.createTime || '').localeCompare(String(a.createTime || '')))
})
const latestDeductionRecord = computed(() => latestRecords.value.find((record) => record.type === 1) ?? null)
const latestSettledCost = computed(() => {
  if (latestConsumptionRecord.value) return toNumber(latestConsumptionRecord.value.consumeSum)
  return toNumber(latestDeductionRecord.value?.amount)
})
const latestSettledDosage = computed(() => toNumber(latestConsumptionRecord.value?.dosage))
const activityRecords = computed(() => {
  const records = [
    ...sortedConsumptionRecords.value.map((record) => ({
      id: `consumption-${record.id || record.createTime}-${record.startTime || ''}-${record.consumeSum}`,
      title: '消费',
      time: record.createTime,
      timestamp: toTimestamp(record.createTime),
      amountText: `-${formatMoney(record.consumeSum)}`,
      tone: 'expense',
    })),
    ...transactions.value
      .filter((record) => record.payStatus === 1)
      .map((record) => ({
        id: `transaction-${record.id || record.orderId || record.createTime}-${record.amount}`,
        title: '充值',
        time: record.createTime,
        timestamp: toTimestamp(record.createTime),
        amountText: `+${formatMoney(record.amount)}`,
        tone: 'income',
      })),
  ]

  const uniqueRecords = new Map()
  records.forEach((record) => {
    const key = `${record.title}-${record.time}-${record.amountText}`
    if (!uniqueRecords.has(key)) uniqueRecords.set(key, record)
  })

  return [...uniqueRecords.values()].sort((a, b) => b.timestamp - a.timestamp)
})
const pendingConsumptionRecords = computed(() => {
  if (!latestConsumptionRecord.value || !unsettledDosage.value || !chartUnitPrice.value) return null

  const startTime = latestConsumptionRecord.value.presentTime || latestConsumptionRecord.value.createTime
  const periods = getPendingConsumptionPeriods(startTime)
  if (!periods.length) return null

  const allocations = allocatePendingDosage(periods, unsettledDosage.value)
  let cumulativeCost = 0

  return periods
    .map((period, index) => {
      const dosage = allocations[index] || 0
      const consumeSum = dosage * chartUnitPrice.value
      cumulativeCost += consumeSum

      return {
        id: `pending-consumption-${period.startTime}`,
        isPending: true,
        createTime: `预计 ${period.settlementTime}`,
        startTime: period.startTime,
        presentTime: period.endTime,
        dosage,
        consumeSum,
        accountBalance: Math.max(0, balanceValue.value - cumulativeCost),
        paymentStatus: 0,
      }
    })
    .filter((record) => record.dosage > 0)
    .reverse()
})
const visibleBillingRecords = computed(() => {
  const rows = pendingConsumptionRecords.value ? [...pendingConsumptionRecords.value, ...sortedConsumptionRecords.value] : sortedConsumptionRecords.value
  return rows.slice(0, 6)
})
const peakRow = computed(() => {
  return detailRows.value.reduce((best, row) => (toNumber(row.value) > toNumber(best?.value) ? row : best), null)
})

const chartDetailRows = computed(() => {
  if (rangeType.value !== 1) return detailRows.value
  return fillHourlyDetailRows(detailRows.value)
})

const chartRows = computed(() => {
  return chartDetailRows.value.map((row) => {
    const energy = toNumber(row.value)
    const value = chartMetric.value === 'cost' ? energy * chartUnitPrice.value : energy
    return {
      ...row,
      energy,
      value,
    }
  })
})

const chartDataRows = computed(() => {
  return chartRows.value.map((row, index, rows) => ({
    ...row,
    label: formatChartRowLabel(row),
    rangeLabel: formatPeakLabel(row),
    dayBoundaryLabel: getDayBoundaryLabel(row, rows[index - 1]),
  }))
})

const heatmapRows = computed(() => {
  const year = Number(selectedYear.value)
  if (!year) return []
  const endDate = getHeatmapEndDate(year)

  const valuesByDate = new Map()
  heatmapRecords.value.forEach((record) => {
    const date = String(record.createTime || record.presentTime || '').slice(0, 10)
    if (!date.startsWith(`${selectedYear.value}-`)) return
    const value = chartMetric.value === 'cost' ? toNumber(record.consumeSum) : toNumber(record.dosage)
    valuesByDate.set(date, (valuesByDate.get(date) || 0) + value)
  })

  return getYearDates(year, endDate).map((date) => ({
    date,
    value: valuesByDate.get(date) || 0,
  }))
})

const chartMetricTotal = computed(() => chartRows.value.reduce((total, row) => total + toNumber(row.value), 0))
const chartMetricAverage = computed(() => {
  const measuredRows = chartRows.value.filter((row) => !row.isPlaceholder)
  return measuredRows.length ? chartMetricTotal.value / measuredRows.length : 0
})
const chartMetricPeak = computed(() => {
  const measuredRows = chartRows.value.filter((row) => !row.isPlaceholder)
  return measuredRows.reduce((best, row) => (toNumber(row.value) > toNumber(best?.value) ? row : best), null)
})
const rangeEstimatedCost = computed(() => detailTotal.value * chartUnitPrice.value)

const chartMetricFormatter = computed(() => (chartMetric.value === 'cost' ? formatMoney : formatKwh))
const chartMetricTitle = computed(() => (chartMetric.value === 'cost' ? '费用估算' : '电量明细'))
const chartMetricAverageLabel = computed(() => (chartMetric.value === 'cost' ? '平均费用' : '平均电量'))
const chartMetricPeakLabel = computed(() => (chartMetric.value === 'cost' ? '费用峰值' : '电量峰值'))
const chartMetricTotalLabel = computed(() => (chartMetric.value === 'cost' ? '本期估算费用' : '本期用电量'))
const chartEstimateLabel = computed(() => '未结电费估算')

const rangeTitle = computed(() => {
  if (rangeType.value === 1 && isAutoDetailWindow.value && isInDetailLagWindow()) return `${formatWindowStartLabel()} · ${selectedDate.value}`
  if (rangeType.value === 1) return selectedDate.value
  if (rangeType.value === 2) return selectedMonth.value
  return selectedYear.value
})

async function login({ startPolling = true } = {}) {
  if (loginPromise) return loginPromise

  loginPromise = runLogin({ startPolling })
  try {
    return await loginPromise
  } finally {
    loginPromise = null
  }
}

async function runLogin({ startPolling = true } = {}) {
  errorMessage.value = ''
  loading.login = true

  try {
    const data = await request('/api/auth/login', {
      method: 'POST',
      body: AUTO_LOGIN,
      auth: false,
    })

    if (!data?.token) {
      throw new Error('登录成功但没有返回 token')
    }

    const nextSession = {
      token: normalizeToken(data.token),
      user: data.user,
      loginTime: new Date().toISOString(),
    }

    session.value = nextSession
    localStorage.setItem(SESSION_KEY, JSON.stringify(nextSession))
    await refreshAll()
    if (startPolling) startLiveRefresh()
  } catch (error) {
    errorMessage.value = normalizeError(error)
  } finally {
    loading.login = false
  }
}

async function refreshAll() {
  if (!session.value?.token) return
  errorMessage.value = ''

  await refreshOverview()
  if (!session.value?.token) return
  await refreshConsumptionRecords()
  if (!session.value?.token) return
  await refreshDetail()
  if (!session.value?.token) return
  await refreshTransactions()
  if (!session.value?.token) return
  await refreshHeatmapRecords()
}

async function refreshOverview() {
  if (!session.value?.token) return
  loading.overview = true

  try {
    const [info, stats, records] = await Promise.all([
      request('/api/prepaid/account/info'),
      request('/api/prepaid/account/usage/statistics'),
      request('/api/prepaid/account/latest/record'),
    ])

    assignIfChanged(accountInfo, info)
    assignIfChanged(usageStats, stats)
    assignIfChanged(latestRecords, Array.isArray(records) ? records : [])
  } catch (error) {
    handleAuthedError(error)
  } finally {
    loading.overview = false
  }
}

async function refreshDetail({ silent = false } = {}) {
  if (!session.value?.token) return
  if (!silent) loading.detail = true

  try {
    if (rangeType.value === 1 && isAutoDetailWindow.value) {
      selectedDate.value = getChinaDate()
      assignIfChanged(detailRows, isInDetailLagWindow() ? await fetchWindowDetailRows() : await fetchUsageDetailRows(selectedDate.value, 1))
      return
    }

    const time = getUsageTimeParam()
    assignIfChanged(detailRows, await fetchUsageDetailRows(time, rangeType.value))
  } catch (error) {
    handleAuthedError(error)
  } finally {
    if (!silent) loading.detail = false
  }
}

async function fetchUsageDetailRows(time, type) {
  const params = new URLSearchParams({
    energyType: '1',
    time,
    type: String(type),
  })
  const rows = await request(`/api/prepaid/account/usage/detail?${params.toString()}`)
  if (!Array.isArray(rows)) return []
  if (Number(type) !== 1) return rows
  return rows.map((row) => ({ ...row, detailDate: time }))
}

async function fetchWindowDetailRows() {
  const dates = getDefaultDetailDates()
  const windowStart = getWindowStartTimestamp()
  const now = Date.now()
  const rowsByDate = await Promise.all(
    dates.map(async (date) => {
      const rows = await fetchUsageDetailRows(date, 1)
      return rows.map((row) => ({ ...row, detailDate: date }))
    }),
  )

  return rowsByDate
    .flat()
    .filter((row) => {
      const timestamp = getDetailRowTimestamp(row)
      return timestamp >= windowStart && timestamp <= now
    })
    .sort((a, b) => getDetailRowTimestamp(a) - getDetailRowTimestamp(b))
}

async function refreshTransactions() {
  if (!session.value?.token) return
  loading.transactions = true

  try {
    const rows = await request(`/api/prepaid/transaction/record?time=${encodeURIComponent(formatMonthForApi(transactionMonth.value))}`)
    assignIfChanged(transactions, Array.isArray(rows) ? rows : [])
  } catch (error) {
    handleAuthedError(error)
  } finally {
    loading.transactions = false
  }
}

async function refreshConsumptionRecords({ silent = false } = {}) {
  if (!session.value?.token) return
  if (!silent) loading.consumption = true

  try {
    const rows = await request(`/api/prepaid/consumption/record?time=${encodeURIComponent(formatMonthForApi(consumptionMonth.value))}`)
    assignIfChanged(consumptionRecords, Array.isArray(rows) ? rows : [])
  } catch (error) {
    handleAuthedError(error)
  } finally {
    if (!silent) loading.consumption = false
  }
}

async function refreshHeatmapRecords({ silent = false } = {}) {
  if (!session.value?.token) return
  if (!silent) loading.heatmap = true

  try {
    const year = Number(selectedYear.value) || Number(initialYear)
    const lastMonth = getHeatmapLastMonth(year)
    const requests = Array.from({ length: lastMonth }, (_, index) => {
      const month = index + 1
      if (`${year}-${month}` === formatMonthForApi(consumptionMonth.value) && consumptionRecords.value.length) {
        return Promise.resolve(consumptionRecords.value)
      }
      return request(`/api/prepaid/consumption/record?time=${encodeURIComponent(`${year}-${month}`)}`)
    })
    const rows = await Promise.all(requests)
    assignIfChanged(heatmapRecords, rows.flatMap((monthRows) => (Array.isArray(monthRows) ? monthRows : [])))
  } catch (error) {
    handleAuthedError(error)
  } finally {
    if (!silent) loading.heatmap = false
  }
}

function goToOfficialRechargePage() {
  writeLocalOfficialPaymentSession()
  window.location.href = buildOfficialPaymentUrl()
}

async function refreshLiveUsage() {
  if (!session.value?.token || loading.live || document.hidden) return
  loading.live = true

  try {
    const requests = [
      request('/api/prepaid/account/info'),
      request('/api/prepaid/account/usage/statistics'),
      request(`/api/prepaid/consumption/record?time=${encodeURIComponent(formatMonthForApi(consumptionMonth.value))}`),
    ]

    const [info, stats, consumption] = await Promise.all(requests)
    assignIfChanged(accountInfo, info)
    assignIfChanged(usageStats, stats)
    assignIfChanged(consumptionRecords, Array.isArray(consumption) ? consumption : [])
    if (rangeType.value === 1 && (isAutoDetailWindow.value || selectedDate.value === getChinaDate())) {
      await refreshDetail({ silent: true })
    }
  } catch (error) {
    handleAuthedError(error)
  } finally {
    loading.live = false
  }
}

function startLiveRefresh() {
  stopLiveRefresh()
  refreshLiveUsage()
  liveRefreshTimer = window.setInterval(refreshLiveUsage, 5000)
  document.addEventListener('visibilitychange', handleVisibilityChange)
}

function stopLiveRefresh() {
  if (liveRefreshTimer) {
    window.clearInterval(liveRefreshTimer)
    liveRefreshTimer = null
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange)
}

function startClock() {
  stopClock()
  currentClock.value = formatClock(new Date())
  clockTimer = window.setInterval(() => {
    currentClock.value = formatClock(new Date())
  }, 1000)
}

function stopClock() {
  if (clockTimer) {
    window.clearInterval(clockTimer)
    clockTimer = null
  }
}

function handleVisibilityChange() {
  if (!document.hidden) refreshLiveUsage()
}

async function request(path, options = {}) {
  const { method = 'GET', body, auth = true, responseType = 'json' } = options
  const headers = {
    accept: '*/*',
  }

  if (body) {
    headers['content-type'] = 'application/json'
  }

  if (auth && session.value?.token) {
    headers.authorization = normalizeToken(session.value.token)
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  })

  if (responseType === 'text') {
    const text = await response.text()
    const trimmedText = text.trim()
    const isJson = (response.headers.get('content-type') || '').includes('application/json') || /^[{[]/.test(trimmedText)

    if (isJson) {
      let payload = null
      try {
        payload = JSON.parse(trimmedText)
      } catch {
        throw new Error(`接口返回异常：${response.status}`)
      }

      if (!response.ok || payload?.success === false) {
        const error = new Error(payload?.msg || payload?.error || `请求失败：${response.status}`)
        error.status = response.status || payload?.status
        error.path = path
        throw error
      }

      return payload?.data ?? payload
    }

    if (!response.ok) {
      throw new Error(`请求失败：${response.status}`)
    }

    return text
  }

  let payload = null
  try {
    payload = await response.json()
  } catch {
    throw new Error(`接口返回异常：${response.status}`)
  }

  if (!response.ok || payload?.success === false) {
    const error = new Error(payload?.msg || payload?.error || `请求失败：${response.status}`)
    error.status = response.status || payload?.status
    error.path = path
    throw error
  }

  return payload?.data ?? payload
}

function handleAuthedError(error) {
  if (error?.status === 401) {
    errorMessage.value = '登录态刷新中'
    recoverAuth()
    return
  }
  errorMessage.value = normalizeError(error)
}

function recoverAuth() {
  if (authRecoveryPromise) return authRecoveryPromise

  stopLiveRefresh()
  session.value = null
  localStorage.removeItem(SESSION_KEY)
  if (!errorMessage.value) errorMessage.value = '登录态刷新中'

  authRecoveryPromise = login({ startPolling: true })
    .catch((error) => {
      errorMessage.value = normalizeError(error) || '登录已失效，请重新登录'
    })
    .finally(() => {
      authRecoveryPromise = null
    })

  return authRecoveryPromise
}

function logout(clearError = true, shouldLogin = true) {
  stopLiveRefresh()
  session.value = null
  accountInfo.value = null
  usageStats.value = null
  latestRecords.value = []
  transactions.value = []
  detailRows.value = []
  consumptionRecords.value = []
  heatmapRecords.value = []
  localStorage.removeItem(SESSION_KEY)
  if (clearError) errorMessage.value = ''
  if (shouldLogin) login()
}

function setRangeType(type) {
  rangeType.value = type
  if (type === 1) {
    isAutoDetailWindow.value = true
    selectedDate.value = getChinaDate()
  }
  refreshDetail()
}

function handleDateChange() {
  isAutoDetailWindow.value = false
  refreshDetail()
}

function handleYearChange() {
  refreshDetail()
  refreshHeatmapRecords()
}

function getUsageTimeParam() {
  if (rangeType.value === 1) return selectedDate.value
  if (rangeType.value === 2) return selectedMonth.value
  return selectedYear.value
}

function readSession() {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY))
  } catch {
    return null
  }
}

function normalizeAppBasePath(value) {
  const normalized = `/${String(value || '/').replace(/^\/+|\/+$/g, '')}/`
  return normalized === '//' ? '/' : normalized
}

function appPath(path) {
  const normalizedPath = String(path || '')
  const prefix = APP_BASE_PATH === '/' ? '' : APP_BASE_PATH.replace(/\/$/, '')
  return `${prefix}${normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`}`
}

function normalizeToken(token) {
  const value = String(token || '').trim()
  if (!value) return ''
  return /^Bearer\s+/i.test(value) ? value : `Bearer ${value}`
}

function assignIfChanged(target, nextValue) {
  if (JSON.stringify(target.value) === JSON.stringify(nextValue)) return false
  target.value = nextValue
  return true
}

function getChinaDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value)

  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value
  return `${year}-${month}-${day}`
}

function getDefaultDetailDates() {
  const currentDate = getChinaDate()
  return Array.from({ length: DETAIL_LOOKBACK_DAYS }, (_, index) => getChinaDateOffset(-index, currentDate))
}

function getChinaDateWithHourOffset(hourOffset) {
  return getChinaDate(new Date(Date.now() + hourOffset * 60 * 60 * 1000))
}

function getChinaHour(value = new Date()) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(value)
  return Number(parts.find((part) => part.type === 'hour')?.value || 0) % 24
}

function isInDetailLagWindow() {
  return getChinaHour() < DETAIL_LAG_HOURS
}

function getChinaDateOffset(dayOffset, baseDate = getChinaDate()) {
  const [year, month, day] = baseDate.split('-').map(Number)
  const cursor = new Date(Date.UTC(year, month - 1, day + dayOffset))
  const nextYear = cursor.getUTCFullYear()
  const nextMonth = String(cursor.getUTCMonth() + 1).padStart(2, '0')
  const nextDay = String(cursor.getUTCDate()).padStart(2, '0')
  return `${nextYear}-${nextMonth}-${nextDay}`
}

function getWindowStartDate() {
  return getChinaDate(new Date(getWindowStartTimestamp()))
}

function getWindowStartTimestamp() {
  const currentDate = getChinaDate()
  return toTimestamp(`${currentDate} 00:00:00`) - DETAIL_LAG_HOURS * 60 * 60 * 1000
}

function getHourlyDetailSlots() {
  if (isAutoDetailWindow.value && isInDetailLagWindow()) {
    const currentDate = getChinaDate()
    const previousDate = getChinaDateOffset(-1, currentDate)
    return [
      ...Array.from({ length: DETAIL_LAG_HOURS }, (_, index) => ({
        detailDate: previousDate,
        time: `${String(24 - DETAIL_LAG_HOURS + index).padStart(2, '0')}:00`,
      })),
      ...Array.from({ length: DETAIL_LAG_HOURS }, (_, index) => ({
        detailDate: currentDate,
        time: `${String(index).padStart(2, '0')}:00`,
      })),
    ]
  }

  return Array.from({ length: 24 }, (_, index) => ({
    detailDate: selectedDate.value,
    time: `${String(index).padStart(2, '0')}:00`,
  }))
}

function fillHourlyDetailRows(rows) {
  const rowsBySlot = new Map()
  rows.forEach((row) => {
    const detailDate = row.detailDate || selectedDate.value
    const time = normalizeHourSlot(row.time || row.starttime)
    if (!detailDate || !time) return
    rowsBySlot.set(`${detailDate} ${time}`, row)
  })

  return getHourlyDetailSlots().map((slot) => {
    const row = rowsBySlot.get(`${slot.detailDate} ${slot.time}`)
    if (row) return { ...row, detailDate: slot.detailDate, time: slot.time }
    return {
      detailDate: slot.detailDate,
      time: slot.time,
      value: 0,
      isPlaceholder: true,
    }
  })
}

function normalizeHourSlot(value) {
  const match = String(value || '').match(/(\d{1,2})(?::\d{2})?/)
  if (!match) return ''
  return `${String(Number(match[1])).padStart(2, '0')}:00`
}

function formatWindowStartLabel() {
  const start = new Date(getWindowStartTimestamp())
  const hour = String(start.getHours()).padStart(2, '0')
  const minute = String(start.getMinutes()).padStart(2, '0')
  return `${formatShortDate(formatDateTime(start))} ${hour}:${minute} 起`
}

function getDetailRowTimestamp(row) {
  const date = row?.detailDate || selectedDate.value
  const time = row?.time || row?.starttime || '00:00'
  return toTimestamp(`${date} ${time}`)
}

function addDaysToDateTime(value, days) {
  const date = parseLocalDateTime(value)
  if (!date) return ''
  date.setDate(date.getDate() + days)
  return formatDateTime(date)
}

function getSettlementTimeForPeriodEnd(value) {
  const date = parseLocalDateTime(value)
  if (!date) return ''
  date.setDate(date.getDate() + 1)
  date.setHours(SETTLEMENT_HOUR, 0, 0, 0)
  return formatDateTime(date).slice(0, 16)
}

function getPendingConsumptionPeriods(startTime) {
  const startDate = parseLocalDateTime(startTime)
  if (!startDate) return []

  const periods = []
  const cursor = new Date(startDate)
  const now = Date.now()
  let guard = 0

  while (cursor.getTime() <= now && guard < 10) {
    const end = new Date(cursor)
    end.setDate(end.getDate() + 1)
    const endTime = formatDateTime(end)
    const settlementTime = getSettlementTimeForPeriodEnd(endTime)

    if (!settlementTime) break
    periods.push({
      startTime: formatDateTime(cursor),
      endTime,
      settlementTime,
      startTimestamp: cursor.getTime(),
      endTimestamp: end.getTime(),
    })

    cursor.setDate(cursor.getDate() + 1)
    guard += 1
  }

  return periods
}

function allocatePendingDosage(periods, totalDosage) {
  const allocations = Array.from({ length: periods.length }, () => 0)
  let remaining = Math.max(0, totalDosage)
  if (!periods.length || !remaining) return allocations
  if (periods.length === 1) return [remaining]

  for (let index = periods.length - 1; index >= 1; index -= 1) {
    const detailDosage = getPendingPeriodDetailDosage(periods[index])
    const dosage = Math.min(remaining, detailDosage)
    allocations[index] = dosage
    remaining -= dosage
  }

  allocations[0] = remaining
  return allocations
}

function getPendingPeriodDetailDosage(period) {
  const now = Date.now()
  const endTimestamp = Math.min(period.endTimestamp, now)

  return detailRows.value.reduce((total, row) => {
    if (row.isPlaceholder) return total
    const timestamp = getDetailRowTimestamp(row)
    if (timestamp < period.startTimestamp || timestamp >= endTimestamp) return total
    return total + toNumber(row.value)
  }, 0)
}

function parseLocalDateTime(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (!match) return null
  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match
  return new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
}

function formatDateTime(value) {
  const year = value.getFullYear()
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  const hour = String(value.getHours()).padStart(2, '0')
  const minute = String(value.getMinutes()).padStart(2, '0')
  const second = String(value.getSeconds()).padStart(2, '0')
  return `${year}-${month}-${day} ${hour}:${minute}:${second}`
}

function formatMonthForApi(value) {
  const [year, month] = value.split('-')
  return `${year}-${Number(month)}`
}

function getRecordPrice(record) {
  if (!record?.configuration) return 0
  try {
    return toNumber(JSON.parse(record.configuration)?.price)
  } catch {
    return 0
  }
}

function writeLocalOfficialPaymentSession() {
  localStorage.setItem('token', normalizeToken(session.value?.token || ''))
  localStorage.setItem('HBusername', AUTO_LOGIN.username)
  localStorage.setItem('HBpassword', AUTO_LOGIN.password)
  localStorage.setItem('permissions', JSON.stringify(session.value?.user?.permissions || []))
  localStorage.setItem('roles', JSON.stringify(session.value?.user?.roles || []))
  localStorage.setItem('userInfo', JSON.stringify(session.value?.user || {}))
  localStorage.setItem('__DC_STAT_UUID', localStorage.getItem('__DC_STAT_UUID') || `${Date.now()}${Math.floor(Math.random() * 100000)}`)
}

function buildOfficialPaymentUrl() {
  return new URL(PAYMENT_HOME_URL, window.location.origin).toString()
}

function toNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function sumRows(rows) {
  return rows.reduce((total, row) => total + toNumber(row.value), 0)
}

function getYearDates(year, endDate = new Date(year, 11, 31)) {
  const dates = []
  const cursor = new Date(year, 0, 1)
  const end = new Date(endDate)
  while (cursor.getFullYear() === year && cursor <= end) {
    const month = String(cursor.getMonth() + 1).padStart(2, '0')
    const day = String(cursor.getDate()).padStart(2, '0')
    dates.push(`${year}-${month}-${day}`)
    cursor.setDate(cursor.getDate() + 1)
  }
  return dates
}

function getHeatmapLastMonth(year) {
  const currentYear = Number(initialYear)
  const currentMonth = Number(initialMonth.slice(5, 7))
  if (year === currentYear) return currentMonth
  return 12
}

function getHeatmapEndDate(year) {
  const lastMonth = getHeatmapLastMonth(year)
  return new Date(year, lastMonth, 0)
}

function formatMoney(value) {
  return `¥${toNumber(value).toFixed(2)}`
}

function formatKwh(value) {
  return `${trimNumber(toNumber(value), 1)} 度`
}

function formatDays(value) {
  const days = toNumber(value)
  if (!days) return '暂无'
  return `${trimNumber(days, 1)} 天`
}

function trimNumber(value, digits = 1) {
  return value.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  })
}

function formatClock(value) {
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(value)
}

function formatShortDate(value) {
  const [date] = String(value || '').split(' ')
  const [, month, day] = date.split('-')
  if (!month || !day) return String(value || '当前')
  return `${Number(month)}月${Number(day)}日`
}

function toTimestamp(value) {
  const text = String(value || '').trim()
  if (!text) return 0
  const timestamp = Date.parse(text.replace(/-/g, '/'))
  return Number.isFinite(timestamp) ? timestamp : 0
}

function normalizeError(error) {
  return error?.message || '请求失败，请稍后重试'
}

function formatDetailLabel(value) {
  if (rangeType.value === 1) return value
  if (rangeType.value === 2) return `${value}日`
  return `${value}月`
}

function formatChartRowLabel(row) {
  return formatDetailLabel(row?.time)
}

function getDayBoundaryLabel(row, previousRow) {
  if (rangeType.value !== 1 || !isAutoDetailWindow.value || !isInDetailLagWindow() || !row?.detailDate || !previousRow?.detailDate) return ''
  if (row.detailDate === previousRow.detailDate) return ''
  return row.detailDate === getChinaDate() ? '今天' : formatShortDate(row.detailDate)
}

function formatPeakLabel(row) {
  if (rangeType.value !== 1) return formatDetailLabel(row?.time)
  const prefix = row?.detailDate && isAutoDetailWindow.value ? `${formatShortDate(row.detailDate)} ` : ''
  return `${prefix}${formatHourRange(row?.time || row?.starttime)}`
}

function formatHourRange(value) {
  const match = String(value || '').match(/(\d{1,2}):(\d{2})/)
  if (!match) return String(value || '-')
  const hour = Number(match[1])
  const minute = match[2]
  if (!Number.isFinite(hour)) return String(value || '-')
  const start = `${String(hour).padStart(2, '0')}:${minute}`
  const end = `${String((hour + 1) % 24).padStart(2, '0')}:${minute}`
  return `${start}～${end}`
}

function recordName(record) {
  if (record.type === 2) return '充值'
  if (record.type === 1) return '消费'
  return record.className || '账单'
}

function recordAmount(record) {
  const amount = toNumber(record.amount)
  if (record.type === 2) return `+${formatMoney(amount)}`
  if (record.type === 1) return `-${formatMoney(amount)}`
  return formatMoney(amount)
}

function recordTone(record) {
  if (record.type === 2) return 'income'
  if (record.type === 1) return 'expense'
  return 'neutral'
}

function transactionStatus(status) {
  if (status === 1) return '已支付'
  if (status === 0) return '未支付'
  return `状态 ${status ?? '-'}`
}

function paymentStatus(status) {
  if (status === 1) return '已结算'
  if (status === 0) return '待结算'
  return `状态 ${status ?? '-'}`
}
</script>

<template>
  <main v-if="booting || !session" class="login-screen">
    <section class="login-card boot-card">
      <div class="login-brand">
        <div class="brand-mark">
          <PlugZap :size="26" />
        </div>
        <div>
          <h1>电费账户仪表盘</h1>
          <p>{{ loading.login ? '正在自动连接账户' : '准备读取用电数据' }}</p>
        </div>
      </div>
      <div class="boot-status">
        <RefreshCcw :size="20" :class="{ spin: loading.login }" />
        <span>自动登录 {{ AUTO_LOGIN.username }}</span>
      </div>
      <p v-if="errorMessage" class="form-error">{{ errorMessage }}</p>
      <button v-if="errorMessage" class="primary-button" type="button" :disabled="loading.login" @click="login">
        <RefreshCcw :size="18" :class="{ spin: loading.login }" />
        <span>重试</span>
      </button>
    </section>
  </main>

  <div v-else class="app-shell">
    <main class="dashboard">
      <p v-if="errorMessage" class="page-error">{{ errorMessage }}</p>

      <section id="overview" class="hero-band">
        <ParticleGlobe class="hero-background-globe" />

        <div class="hero-copy">
          <div class="section-label dark">
            <span>PREPAID ACCOUNT</span>
          </div>
          <h1>实时电表</h1>
          <div class="hero-actions">
            <button class="accent-button" type="button" :disabled="isBusy" @click="refreshAll">
              <RefreshCcw :size="17" :class="{ spin: isBusy }" />
              <span>同步数据</span>
            </button>
            <button class="primary-button" type="button" @click="goToOfficialRechargePage">
              <CreditCard :size="17" />
              <span>立即充值</span>
            </button>
            <span class="live-chip" :class="{ syncing: loading.live }">
              <span class="live-dot"></span>
              <RefreshCcw v-if="loading.live" class="live-sync-icon spin" :size="13" />
              <span class="live-time">{{ currentClock }}</span>
            </span>
          </div>

          <section class="hero-metrics metric-grid" aria-label="账户概览">
            <article v-for="card in metricCards" :key="card.title" class="metric-card" :class="card.tone">
              <div class="metric-icon">
                <component :is="card.icon" :size="18" />
              </div>
              <div>
                <span>{{ card.title }}</span>
                <strong><CountValue :value="card.value" :formatter="card.formatter" /></strong>
                <small>{{ card.detail }}</small>
              </div>
            </article>
          </section>
        </div>

        <div class="hero-mockup" aria-label="账户实时数据">
          <div class="mockup-toolbar">
            <div>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <code>{{ accountInfo?.buildName || '住址' }}</code>
          </div>

          <div class="mockup-body">
            <div class="mockup-status" :class="balanceState.tone">
              <component :is="balanceState.icon" :size="16" />
              <span>{{ balanceState.label }}</span>
            </div>
            <div class="mockup-meta">
              <small>采集时间 {{ usageStats?.collectTime || usageStats?.time || '等待接口返回' }}</small>
              <button class="mockup-reconnect" type="button" :disabled="loading.login" @click="logout()">
                <RefreshCcw :size="14" :class="{ spin: loading.login }" />
                <span>重连</span>
              </button>
            </div>

            <UsageGauge
              :balance-value="balanceValue"
              :cycle-max-value="rechargeCycleMaxBalance"
              :used-value="rechargeCycleUsedBalance"
              :pending-value="unsettledCost"
              :today-kwh="todayElectricity"
              :available-kwh="estimatedRemainingKwh || 0"
              :reset-label="rechargeCycleLabel"
              :updated-at="usageStats?.collectTime ? `更新 ${usageStats.collectTime.slice(11, 16)}` : ''"
              :money-formatter="formatMoney"
              :kwh-formatter="formatKwh"
            />
          </div>
        </div>
      </section>

      <section class="dashboard-grid">
        <section id="usage" class="panel usage-panel">
          <div class="panel-header">
            <div>
              <div class="section-label">
                <span>USAGE</span>
              </div>
              <h2>用电趋势</h2>
              <p>{{ rangeTitle }} · {{ chartMetricTitle }}</p>
            </div>

            <div class="chart-controls">
              <div class="control-group">
                <span>指标</span>
                <div class="segmented pill" aria-label="图表维度">
                  <button type="button" :class="{ active: chartMetric === 'energy' }" @click="chartMetric = 'energy'">电量</button>
                  <button type="button" :class="{ active: chartMetric === 'cost' }" @click="chartMetric = 'cost'">金额</button>
                </div>
              </div>

              <div class="control-group">
                <span>周期</span>
                <div class="segmented" aria-label="统计周期">
                  <button type="button" :class="{ active: rangeType === 1 }" @click="setRangeType(1)">日</button>
                  <button type="button" :class="{ active: rangeType === 2 }" @click="setRangeType(2)">月</button>
                  <button type="button" :class="{ active: rangeType === 3 }" @click="setRangeType(3)">年</button>
                </div>
              </div>

              <input v-if="rangeType === 1" v-model="selectedDate" type="date" @change="handleDateChange" />
              <input v-else-if="rangeType === 2" v-model="selectedMonth" type="month" @change="refreshDetail" />
              <input v-else v-model="selectedYear" class="year-input" type="number" min="2020" max="2100" @change="handleYearChange" />

              <button class="icon-button" type="button" :disabled="loading.detail" aria-label="刷新用电趋势" @click="refreshDetail">
                <RefreshCcw :size="17" :class="{ spin: loading.detail }" />
              </button>
            </div>
          </div>

          <div class="chart-summary">
            <div>
              <span>total</span>
              <strong><CountValue :value="chartMetricTotal" :formatter="chartMetricFormatter" /></strong>
              <small>{{ chartMetricTotalLabel }}</small>
            </div>
            <div>
              <span>average</span>
              <strong><CountValue :value="chartMetricAverage" :formatter="chartMetricFormatter" /></strong>
              <small>{{ chartMetricAverageLabel }}</small>
            </div>
            <div>
              <span>peak</span>
              <strong v-if="chartMetricPeak" class="summary-peak">
                <span class="summary-peak-value"><CountValue :value="chartMetricPeak.value" :formatter="chartMetricFormatter" /></span>
                <span class="summary-peak-range">{{ formatPeakLabel(chartMetricPeak) }}</span>
              </strong>
              <strong v-else>暂无</strong>
              <small>{{ chartMetricPeakLabel }}</small>
            </div>
            <div>
              <span>{{ chartMetric === 'cost' ? 'unit price' : 'estimate' }}</span>
              <strong v-if="chartMetric === 'cost'">
                <template v-if="chartUnitPrice"><CountValue :value="chartUnitPrice" :formatter="formatMoney" />/度</template>
                <template v-else>暂无单价</template>
              </strong>
              <strong v-else><CountValue :value="rangeEstimatedCost" :formatter="formatMoney" /></strong>
              <small>{{ chartMetric === 'cost' ? '当前估算单价' : chartEstimateLabel }}</small>
            </div>
          </div>

          <div class="chart-frame" :aria-busy="loading.detail">
            <div v-if="!detailRows.length && loading.detail" class="empty-state">正在读取用电明细</div>
            <div v-else-if="!detailRows.length" class="empty-state">暂无用电明细</div>
            <UsageTrendChart v-else :rows="chartDataRows" :metric="chartMetric" :formatter="chartMetricFormatter" />
          </div>

          <div class="heatmap-block">
            <div class="heatmap-meta">{{ selectedYear }} · {{ chartMetric === 'cost' ? '金额密度' : '电量密度' }}</div>
            <div class="heatmap-frame">
              <div v-if="!heatmapRecords.length && loading.heatmap" class="empty-state small">正在读取年度数据</div>
              <UsageCalendarHeatmap v-else :year="selectedYear" :rows="heatmapRows" :metric="chartMetric" :formatter="chartMetricFormatter" />
            </div>
          </div>
        </section>

        <aside class="status-stack" aria-label="实时账户">
          <section class="panel live-panel">
            <div class="live-panel-top">
              <div class="mockup-status" :class="balanceState.tone">
                <component :is="balanceState.icon" :size="16" />
                <span>{{ balanceState.label }}</span>
              </div>
              <span class="live-chip" :class="{ syncing: loading.live }">
                <span class="live-dot"></span>
                <RefreshCcw v-if="loading.live" class="live-sync-icon spin" :size="13" />
                <span class="live-time">{{ currentClock }}</span>
              </span>
            </div>

            <div class="balance-readout">
              <span>当前余额</span>
              <strong><CountValue :value="balanceValue" :formatter="formatMoney" /></strong>
              <small>
                未结电费估算 <CountValue :value="unsettledCost" :formatter="formatMoney" />，结算后约
                <CountValue :value="estimatedBalanceAfterUnsettled" :formatter="formatMoney" />
              </small>
            </div>

            <div class="live-stat-list">
              <div>
                <span>今日用电</span>
                <strong><CountValue :value="todayElectricity" :formatter="formatKwh" /></strong>
              </div>
              <div>
                <span>最新扣费</span>
                <strong><CountValue :value="latestSettledCost" :formatter="formatMoney" /></strong>
              </div>
              <div>
                <span>单价</span>
                <strong v-if="unitPrice"><CountValue :value="unitPrice" :formatter="formatMoney" />/度</strong>
                <strong v-else>等待数据</strong>
              </div>
            </div>

            <button class="accent-button full" type="button" @click="goToOfficialRechargePage">
              <CreditCard :size="17" />
              <span>立即充值</span>
            </button>
          </section>

          <section class="panel activity-panel">
            <div class="panel-header slim">
              <div>
                <h2>充值和消费记录</h2>
                <p>最近入账</p>
              </div>
              <BatteryCharging :size="20" />
            </div>

            <div v-if="!activityRecords.length && (loading.consumption || loading.transactions)" class="empty-state small">正在读取充值和消费记录</div>
            <div v-else-if="!activityRecords.length" class="empty-state small">暂无充值和消费记录</div>
            <TransitionGroup v-else tag="ul" name="record-insert" class="record-list">
              <li v-for="record in activityRecords" :key="record.id">
                <div class="record-dot" :class="record.tone"></div>
                <div>
                  <strong>{{ record.title }}</strong>
                  <span>{{ record.time }}</span>
                </div>
                <em :class="record.tone">{{ record.amountText }}</em>
              </li>
            </TransitionGroup>
          </section>
        </aside>
      </section>

      <section id="activity" class="records-grid">
        <section class="panel billing-panel">
          <div class="panel-header">
            <div>
              <div class="section-label">
                <span>BILLING</span>
              </div>
              <h2>扣费明细</h2>
              <p>{{ consumptionMonth }} · {{ latestConsumptionRecord ? `最近结算 ${latestConsumptionRecord.createTime}` : '等待记录' }}</p>
            </div>
            <div class="month-picker">
              <input v-model="consumptionMonth" type="month" @change="refreshConsumptionRecords" />
              <button class="icon-button" type="button" :disabled="loading.consumption" aria-label="刷新扣费明细" @click="refreshConsumptionRecords">
                <RefreshCcw :size="16" :class="{ spin: loading.consumption }" />
              </button>
            </div>
          </div>

          <div class="settlement-summary wide">
            <div>
              <span>最新结算金额</span>
              <strong><CountValue :value="latestSettledCost" :formatter="formatMoney" /></strong>
              <small>本月累计 {{ formatMoney(monthSettledCost) }}</small>
            </div>
            <div>
              <span>最新结算用量</span>
              <strong><CountValue :value="latestSettledDosage" :formatter="formatKwh" /></strong>
              <small>本月累计 {{ formatKwh(monthSettledDosage) }}</small>
            </div>
            <div>
              <span>未结算金额</span>
              <strong><CountValue :value="unsettledCost" :formatter="formatMoney" /></strong>
              <small>按实时用电估算</small>
            </div>
          </div>

          <div v-if="!visibleBillingRecords.length && loading.consumption" class="empty-state small">正在读取扣费明细</div>
          <div v-else-if="!visibleBillingRecords.length" class="empty-state small">暂无扣费明细</div>
          <div v-else class="billing-table">
            <div class="billing-row head">
              <span>结算时间</span>
              <span>计量区间</span>
              <span>用量</span>
              <span>扣费</span>
              <span>余额</span>
              <span>状态</span>
            </div>
            <div v-for="record in visibleBillingRecords" :key="record.id" class="billing-row" :class="{ pending: record.isPending }">
              <strong data-label="结算时间">{{ record.createTime }}</strong>
              <span data-label="计量区间">{{ record.startTime || '-' }} 至 {{ record.presentTime || '-' }}</span>
              <span data-label="用量">{{ formatKwh(record.dosage) }}</span>
              <strong data-label="扣费">{{ formatMoney(record.consumeSum) }}</strong>
              <span data-label="余额">{{ record.isPending ? `约${formatMoney(record.accountBalance)}` : formatMoney(record.accountBalance) }}</span>
              <span class="billing-status" data-label="状态">
                <em>{{ record.isPending ? '未结算' : paymentStatus(record.paymentStatus) }}</em>
              </span>
            </div>
          </div>
        </section>

        <aside class="records-side">
          <section class="panel activity-panel transaction-panel">
            <div class="panel-header slim">
              <div>
                <div class="section-label">
                  <span>RECHARGE</span>
                </div>
                <h2>充值记录</h2>
                <p>{{ transactionMonth }}</p>
              </div>
              <div class="month-picker">
                <input v-model="transactionMonth" type="month" @change="refreshTransactions" />
                <button class="icon-button" type="button" :disabled="loading.transactions" aria-label="刷新充值记录" @click="refreshTransactions">
                  <RefreshCcw :size="16" :class="{ spin: loading.transactions }" />
                </button>
              </div>
            </div>

            <div v-if="!transactions.length && loading.transactions" class="empty-state small">正在读取充值记录</div>
            <div v-else-if="!transactions.length" class="empty-state small">本月暂无充值</div>
            <div v-else class="transaction-table">
              <div class="table-row head">
                <span>时间</span>
                <span>金额</span>
                <span>状态</span>
              </div>
              <div v-for="item in transactions" :key="`${item.createTime}-${item.amount}`" class="table-row">
                <span data-label="时间">{{ item.createTime }}</span>
                <strong data-label="金额">{{ formatMoney(item.amount) }}</strong>
                <span data-label="状态">{{ transactionStatus(item.payStatus) }}</span>
              </div>
            </div>
          </section>
        </aside>
      </section>
    </main>

  </div>
</template>
