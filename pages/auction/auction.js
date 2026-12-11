const auction = require('../../services/auction')
const auctionLive = require('../../services/auction-live')
const player = require('../../services/player')
const publicService = require('../../services/public')
const { prefetchPlayerSheet } = require('../../services/player-detail')
const { positionLabel } = require('../../utils/options')
const { formatDateTime } = require('../../utils/format')
const { hasAccepted } = require('../../utils/agreement')

const sessionStatus = { open_auction: '明标中', dark_auction: '暗标中', completed: '已完成' }
const lotStatus = { sold: '已成交', open_unsold: '明标流拍', unsold: '最终流拍', dark_auction: '暗标中', pending_reverse: '等待反选' }
const leadTextMap = {
  paused: '拍卖师已暂停 · 倒计时冻结',
  watching: '观战中 · 仅公开选手与最高价',
  leading: '你当前领先 · 再次加价只冻结差额',
  outbid: '已被超越 · 加价夺回领先',
  bidding: '明标进行中 · 出价保密'
}

// now 由调用方传入：倒计时按服务端时间算，不直接信手机本地时钟
// 规则弹层文案：时长和加价幅度取自当前场次配置，取不到时按默认规则（60 秒 / 重置 10 秒 / +1w）
function buildRules(timing) {
  const openSec = (timing && timing.openDurationSec) || 60
  const extensionSec = (timing && timing.extensionSec) || 10
  const step = (timing && timing.minIncrement) || 1
  return [
    {
      title: '明标',
      copy: `拍卖师逐位上架选手，每位倒计时 ${openSec} 秒。每次出价至少比当前最高价高 ${step}w；有人出了更高价，倒计时会重置为 ${extensionSec} 秒。所有人只能看到当前最高价，看不到是哪支战队出的。截止时最高价成交；无人出价则本轮流拍，稍后进入暗标。`
    },
    {
      title: '暗标',
      copy: '明标流拍的选手按原顺序逐位暗拍。各队长的报价互相保密，截止前可以修改，以最后一次报价为准，截止后最高价成交。'
    },
    {
      title: '反选',
      copy: '暗标出现最高同价时，由被拍的选手自己在这几支同价战队中选择加入哪一队。'
    },
    {
      title: '本次可出与保底资金',
      copy: '积分要给还没拍到的名额留底：除了当前这位，每个剩余名额都要预留一份暗标起拍价，所以“本次可出”可能小于“可用”。出价后这笔积分会被冻结，被别人超过后自动释放。'
    },
    {
      title: '积分说明',
      copy: '积分仅用于赛事内选人，不涉及任何真实货币。成交后从战队积分中扣除，结果以拍卖师确认为准。'
    }
  ]
}

function remainingText(endAt, pausedAt, pausedRemainingMs, now) {
  if (pausedAt) return `暂停 ${Math.ceil((pausedRemainingMs || 0) / 1000)}s`
  if (!endAt) return '--'
  const seconds = Math.max(0, Math.ceil((Date.parse(endAt) - now) / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes ? `${minutes}:${String(seconds % 60).padStart(2, '0')}` : `${seconds}s`
}

function stageText(status, pendingReverse) {
  if (status === 'completed') return '已完成'
  if (status === 'dark_auction') return pendingReverse ? '反选中' : '暗标中'
  return '明标中'
}

// 大额出价二次确认：本次新增冻结超过“可用积分 + 已冻结在本拍品上的积分”的一半
function needsBigBidConfirm(amount, availablePoints, previousHold) {
  const budget = (Number(availablePoints) || 0) + (Number(previousHold) || 0)
  return budget > 0 && amount > budget / 2
}

function confirmModal(title, content, confirmText) {
  return new Promise((resolve) => {
    wx.showModal({ title, content, confirmText, success: (result) => resolve(Boolean(result.confirm)), fail: () => resolve(false) })
  })
}

function validateBid(amount, minimum, max) {
  if (!Number.isInteger(amount) || amount <= 0) return '出价须为正整数'
  if (amount < minimum) return `不得低于最低价 ${minimum}w`
  if (amount > max) return `超过本次上限 ${max}w`
  return ''
}

Page({
  data: {
    loading: true,
    refreshing: false,
    error: '',
    loggedIn: false,
    sessions: [],
    sessionId: '',
    session: null,
    config: null,
    minIncrement: 1,
    progress: null,
    liveVersion: 0,
    resultVersion: 0,
    stageText: '明标中',
    mode: 'observer',
    modeLabel: '观战模式',
    team: null,
    funding: null,
    currentLot: null,
    darkLots: [],
    bids: [],
    roster: [],
    results: [],
    recentResults: [],
    reverseChoices: [],
    leadState: 'watching',
    leadText: leadTextMap.watching,
    countdown: '--',
    ringPercent: 100,
    ringLabel: '剩余',
    urgent: false,
    settling: false,
    pausedMask: false,
    pricePrev: 0,
    bumpTick: 0,
    priceBumpClass: '',
    shakeTick: 0,
    shakeClass: '',
    enterTick: 0,
    enterClass: '',
    outbidLotId: '',
    extendHint: false,
    extendText: '加价延时',
    darkCountdown: '--',
    reverseCountdown: '--',
    foldOpen: false,
    foldSummary: '',
    sessionDrawer: false,
    rulesVisible: false,
    rules: buildRules(null),
    hammerVisible: false,
    hammerKind: 'sold',
    hammerTitle: '',
    hammerSub: '',
    hammerTick: 0,
    hammerClass: '',
    bidVisible: false,
    bidKind: 'open',
    bidLot: null,
    bidAmount: '',
    bidMinimum: 1,
    bidMax: 0,
    bidStep: 1,
    bidPreviousHold: 0,
    bidFrozenAfter: 0,
    bidHeadroom: 0,
    bidInvalid: '',
    bidBar: [],
    bidClock: '--',
    bidLiveAmount: 0,
    bidError: '',
    bidSubmitting: false,
    bidDone: false,
    bidActionId: '',
    sheetVisible: false,
    sheetPlayerId: ''
  },

  onLoad(options) {
    this.initialSessionId = options.sessionId || ''
    this.requestSerial = 0
    this.avatarMap = {}
    this.clockOffset = 0
  },

  // 服务端时间 = 手机时间 + 偏差；偏差在每次拿到接口返回的 serverNow 时重算
  serverNow() {
    return Date.now() + (this.clockOffset || 0)
  },

  avatarUrlFor(playerId) {
    return (playerId && this.avatarMap[playerId]) || ''
  },

  async hydrateAvatars() {
    const ids = new Set()
    const collect = (item) => {
      if (item && item.playerId && !this.avatarMap[item.playerId]) ids.add(item.playerId)
    }
    collect(this.data.currentLot)
    this.data.darkLots.forEach(collect)
    this.data.roster.forEach(collect)
    this.data.results.forEach(collect)
    if (!ids.size || this.avatarLoading) return
    this.avatarLoading = true
    try {
      const result = await publicService.resolvePlayerAvatars([...ids])
      Object.assign(this.avatarMap, (result && result.urls) || {})
      this.applyAvatarUrls()
    } catch (error) {
      console.warn('拍卖头像加载失败', error)
    } finally {
      this.avatarLoading = false
    }
  },

  applyAvatarUrls() {
    const withUrl = (item) => {
      const url = item && item.playerId ? this.avatarMap[item.playerId] : ''
      return url && item.avatarUrl !== url ? { ...item, avatarUrl: url } : item
    }
    const patch = {}
    const currentLot = withUrl(this.data.currentLot)
    if (currentLot !== this.data.currentLot) patch.currentLot = currentLot
    const darkLots = this.data.darkLots.map(withUrl)
    if (darkLots.some((item, index) => item !== this.data.darkLots[index])) patch.darkLots = darkLots
    const roster = this.data.roster.map(withUrl)
    if (roster.some((item, index) => item !== this.data.roster[index])) patch.roster = roster
    const results = this.data.results.map(withUrl)
    if (results.some((item, index) => item !== this.data.results[index])) patch.results = results
    const recentResults = this.data.recentResults.map(withUrl)
    if (recentResults.some((item, index) => item !== this.data.recentResults[index])) patch.recentResults = recentResults
    if (Object.keys(patch).length) this.setData(patch)
  },

  startTimers() {
    if (this.tickTimer) return
    this.tickTimer = setInterval(() => this.tick(), 1000)
    this.refreshTimer = setInterval(() => {
      if (this.data.sessionId && !this.data.bidVisible && !this.data.bidSubmitting) {
        this.loadSession(this.data.sessionId, true)
      }
    }, 15000)
  },

  stopTimers() {
    clearInterval(this.tickTimer)
    clearInterval(this.refreshTimer)
    this.tickTimer = null
    this.refreshTimer = null
  },

  clearSignalTimers() {
    clearTimeout(this.extendTimer)
    clearTimeout(this.shakeTimer)
    clearTimeout(this.priceTimer)
    clearTimeout(this.enterTimer)
    this.extendTimer = null
    this.shakeTimer = null
    this.priceTimer = null
    this.enterTimer = null
  },

  onShow() {
    this.watchRetryAttempts = 0
    this.startTimers()
    this.load()
  },

  onHide() {
    this.stopTimers()
    this.stopLiveWatch()
  },

  onUnload() {
    this.stopTimers()
    this.clearSignalTimers()
    clearTimeout(this.hammerTimer)
    clearTimeout(this.bidDoneTimer)
    this.stopLiveWatch()
  },

  onShareAppMessage() {
    const session = this.data.session
    const sessionId = this.data.sessionId
    return {
      title: session && session.name ? `${session.name} · 选手拍卖` : '社区赛事 · 选手拍卖',
      path: sessionId ? `/pages/auction/auction?sessionId=${sessionId}` : '/pages/auction/auction'
    }
  },

  onPullDownRefresh() {
    this.load().finally(() => wx.stopPullDownRefresh())
  },

  async load() {
    const serial = ++this.requestSerial
    this.stopLiveWatch()
    this.setData({ loading: true, error: '', liveVersion: 0, resultVersion: 0 })
    try {
      const [me, sessionResult] = await Promise.all([
        player.getMe().catch(() => ({ loggedIn: false })),
        auction.listSessions()
      ])
      if (serial !== this.requestSerial) return
      const sessions = sessionResult.items.map((item) => ({ ...item, statusText: `${item.isDemo ? '演示 · ' : ''}${sessionStatus[item.status] || item.status}` }))
      const sessionId = this.initialSessionId || this.data.sessionId || sessions[0]?.id || ''
      this.initialSessionId = ''
      this.setData({ loggedIn: Boolean(me.loggedIn), sessions, sessionId })
      if (!sessions.length) {
        this.setData({ loading: false, session: null, currentLot: null, darkLots: [], results: [], recentResults: [], reverseChoices: [] })
        return
      }
      await this.loadSession(sessionId)
      this.setData({ loading: false })
    } catch (error) {
      if (serial === this.requestSerial) this.setData({ loading: false, error: error.message || '拍卖加载失败' })
    }
  },

  async loadSession(sessionId, silent = false) {
    if (!sessionId || (silent && this.silentLoading)) return
    if (silent) this.silentLoading = true
    const serial = silent ? this.requestSerial : ++this.requestSerial
    if (!silent) this.setData({ refreshing: true, error: '', sessionId })
    try {
      let openData = null
      let darkData = null
      let reverseChoices = []
      let captain = false
      let publicData
      let roster = { items: [] }
      let bidResult = { items: [] }
      if (this.data.loggedIn) {
        const state = await auction.getLiveState(sessionId)
        openData = state.open
        darkData = state.dark
        reverseChoices = state.reverseChoices
        captain = state.role === 'captain'
        publicData = state.public
        roster = { items: state.roster }
        bidResult = { items: state.bids }
      } else {
        publicData = await auction.getPublic(sessionId)
      }
      // 手机时间不准时倒计时会误导队长：按接口返回的服务端时间校准一次
      if (Number.isFinite(publicData.serverNow)) {
        this.clockOffset = publicData.serverNow - Date.now()
      }
      const currentLot = captain ? openData?.currentLot || null : publicData.currentLot
      if (serial !== this.requestSerial || publicData.liveVersion < this.data.liveVersion) return
      const mode = captain ? 'captain' : reverseChoices.length ? 'player' : 'observer'
      const previousLot = this.data.currentLot
      const rosterItems = roster.items.map((item) => ({
        ...item,
        positionText: positionLabel(item.profile.primaryPosition),
        avatarUrl: this.avatarUrlFor(item.playerId)
      }))
      const knownRosterIds = new Set(this.knownRosterIds || [])
      const newWonItems = this.rosterInitialized
        ? rosterItems.filter((item) => !knownRosterIds.has(item.id))
        : []
      const darkLots = (darkData?.lots || []).map((lot) => ({
        ...lot,
        statusText: lotStatus[lot.status] || lot.status,
        positionText: positionLabel(lot.profile.primaryPosition),
        avatarUrl: this.avatarUrlFor(lot.playerId)
      }))
      const results = publicData.results.map((item) => ({
        ...item,
        statusText: lotStatus[item.status] || item.status,
        settledAtText: formatDateTime(item.settledAt),
        positionText: positionLabel(item.profile.primaryPosition),
        avatarUrl: this.avatarUrlFor(item.playerId)
      }))
      const knownResultIds = new Set(this.knownResultIds || [])
      const newResults = this.resultsInitialized
        ? results.filter((item) => !knownResultIds.has(item.id))
        : []
      const newResultIds = new Set(newResults.map((item) => item.id))
      const config = openData?.session.config || null
      const nextLot = currentLot ? {
        ...currentLot,
        positionText: positionLabel(currentLot.profile.primaryPosition),
        avatarText: (currentLot.profile.nickname || '选').charAt(0),
        avatarUrl: this.avatarUrlFor(currentLot.playerId)
      } : null
      const signalPatch = this.applyLotSignals(previousLot, nextLot)
      const soldCount = results.filter((item) => item.status === 'sold').length
      const foldParts = []
      if (mode === 'captain') foldParts.push(`报价 ${bidResult.items.length}`, `已得 ${rosterItems.length}`)
      foldParts.push(`成交 ${soldCount}`)
      const teamName = darkData?.team?.teamName || openData?.team?.teamName || ''
      this.setData({
        session: publicData.session,
        darkInProgress: publicData.darkInProgress,
        progress: publicData.progress || null,
        liveVersion: publicData.liveVersion || 0,
        resultVersion: publicData.liveResultVersion || 0,
        config,
        minIncrement: config?.minIncrement || publicData.session?.timing?.minIncrement || 1,
        stageText: stageText(publicData.session.status, Boolean(darkData?.counts.pendingReverse || reverseChoices.length)),
        mode,
        modeLabel: mode === 'captain' ? '队长参与' : mode === 'player' ? '选手反选' : '观战模式',
        team: darkData?.team || openData?.team || null,
        funding: darkData?.funding || openData?.funding || null,
        currentLot: nextLot,
        darkLots,
        bids: bidResult.items,
        roster: rosterItems,
        results,
        recentResults: results.slice(-6).reverse().map((item) => ({ ...item, isNew: newResultIds.has(item.id) })),
        foldSummary: foldParts.join(' · '),
        reverseChoices,
        refreshing: false,
        error: '',
        ...signalPatch
      })
      this.refreshLead()
      this.hydrateAvatars()
      this.prefetchLotPlayer()
      if (newResults.length) {
        const latest = newResults[newResults.length - 1]
        const won = newWonItems.some((item) => (latest.playerId && item.playerId === latest.playerId) || item.lotId === latest.id)
          || (mode === 'captain' && Boolean(teamName) && latest.teamName === teamName)
        const roundText = latest.round === 1 ? '明标' : '暗标'
        if (latest.status === 'sold') {
          if (won) this.showHammer('won', `你拍下了 ${latest.profile.nickname}`, `${latest.price}w · ${roundText}`)
          else this.showHammer('sold', `成交 · ${latest.profile.nickname}`, `${latest.price}w · ${latest.teamName || '未知战队'}`)
        } else {
          this.showHammer('unsold', `流拍 · ${latest.profile.nickname}`, latest.statusText)
        }
        wx.vibrateShort({ type: won ? 'heavy' : 'light' })
      }
      this.knownRosterIds = new Set(rosterItems.map((item) => item.id))
      this.rosterInitialized = true
      this.knownResultIds = new Set(results.map((item) => item.id))
      this.resultsInitialized = true
      this.startLiveWatch(sessionId)
      this.tick()
    } catch (error) {
      if (!silent && serial === this.requestSerial) {
        this.setData({ refreshing: false, error: error.message || '场次加载失败' })
      } else {
        console.warn('拍卖静默刷新失败', error)
      }
    } finally {
      if (silent) this.silentLoading = false
    }
  },

  startLiveWatch(sessionId) {
    if ((this.watchRetryAttempts || 0) >= 3) return
    auctionLive.startAuctionWatch(sessionId, {
      onChange: (document) => this.applyLiveDocument(document),
      onError: (error) => this.handleLiveWatchError(error, sessionId)
    })
  },

  stopLiveWatch() {
    auctionLive.closeAuctionWatch()
    clearTimeout(this.liveRefreshTimer)
    clearTimeout(this.watchRetryTimer)
    this.liveRefreshTimer = null
    this.watchRetryTimer = null
  },

  scheduleLiveRefresh() {
    const sessionId = this.data.sessionId
    clearTimeout(this.liveRefreshTimer)
    this.liveRefreshTimer = setTimeout(() => {
      if (sessionId && sessionId === this.data.sessionId) this.loadSession(sessionId, true)
    }, 250)
  },

  handleLiveWatchError(error, sessionId) {
    console.warn('拍卖实时监听失败', error)
    auctionLive.closeAuctionWatch()
    const attempt = (this.watchRetryAttempts || 0) + 1
    this.watchRetryAttempts = attempt
    if (attempt > 3) return
    const delay = [0, 2000, 5000, 15000][attempt - 1]
    clearTimeout(this.watchRetryTimer)
    this.watchRetryTimer = setTimeout(() => {
      if (sessionId === this.data.sessionId) this.loadSession(sessionId, true)
    }, delay)
  },

  applyLiveDocument(document) {
    if (!document || document.sessionId !== this.data.sessionId) return
    if ((document.version || 0) <= this.data.liveVersion) return
    this.watchRetryAttempts = 0
    const previousLot = this.data.currentLot
    const resultChanged = (document.resultVersion || 0) !== this.data.resultVersion
    const currentLot = document.currentLot ? {
      ...document.currentLot,
      leading: previousLot && previousLot.id === document.currentLot.id ? previousLot.leading : false,
      positionText: positionLabel(document.currentLot.profile.primaryPosition),
      avatarText: (document.currentLot.profile.nickname || '选').charAt(0),
      avatarUrl: this.avatarUrlFor(document.currentLot.playerId)
    } : null
    const signalPatch = this.applyLotSignals(previousLot, currentLot)
    this.setData({
      session: {
        id: document.sessionId,
        tournamentId: document.tournamentId,
        name: document.name,
        status: document.status,
        isDemo: Boolean(document.isDemo),
        pausedAt: document.pausedAt || null,
        startedAt: document.startedAt || null,
        completedAt: document.completedAt || null,
        updatedAt: document.updatedAt || null,
        timing: document.timing || this.data.session?.timing || null
      },
      darkInProgress: document.status === 'dark_auction',
      stageText: stageText(document.status, this.data.reverseChoices.length > 0),
      progress: document.progress || null,
      liveVersion: document.version || 0,
      resultVersion: document.resultVersion || 0,
      currentLot,
      ...signalPatch
    })
    this.refreshLead()
    this.tick()
    this.hydrateAvatars()
    this.prefetchLotPlayer()
    if (this.data.loggedIn || resultChanged) this.scheduleLiveRefresh()
  },

  applyLotSignals(previousLot, nextLot) {
    const sameLot = Boolean(nextLot && previousLot && previousLot.id === nextLot.id)
    if (!sameLot) {
      const enterTick = (this.data.enterTick || 0) + 1
      clearTimeout(this.enterTimer)
      this.enterTimer = setTimeout(() => this.setData({ enterClass: '' }), 420)
      this.lotClock = null
      this.settlePollCount = 0
      clearTimeout(this.extendTimer)
      clearTimeout(this.shakeTimer)
      clearTimeout(this.priceTimer)
      return {
        pricePrev: 0,
        bumpTick: 0,
        priceBumpClass: '',
        shakeTick: 0,
        shakeClass: '',
        outbidLotId: '',
        extendHint: false,
        enterTick,
        enterClass: enterTick % 2 ? 'is-enter-a' : 'is-enter-b'
      }
    }
    const patch = {}
    const prevAmount = Number(previousLot.currentAmount) || 0
    const nextAmount = Number(nextLot.currentAmount) || 0
    if (nextAmount > prevAmount) {
      const bumpTick = (this.data.bumpTick || 0) + 1
      patch.pricePrev = prevAmount
      patch.bumpTick = bumpTick
      patch.priceBumpClass = bumpTick % 2 ? 'is-bump-a' : 'is-bump-b'
      clearTimeout(this.priceTimer)
      this.priceTimer = setTimeout(() => this.setData({ pricePrev: 0, priceBumpClass: '' }), 700)
    }
    const prevEnd = previousLot.endAt ? Date.parse(previousLot.endAt) : 0
    const nextEnd = nextLot.endAt ? Date.parse(nextLot.endAt) : 0
    if (!previousLot.pausedAt && !nextLot.pausedAt && prevEnd > 0 && nextEnd > prevEnd + 500) {
      const extensionSec = this.data.session?.timing?.extensionSec || this.data.config?.extensionSec
      patch.extendHint = true
      patch.extendText = extensionSec ? `加价延时 +${extensionSec}s` : '加价延时'
      clearTimeout(this.extendTimer)
      this.extendTimer = setTimeout(() => this.setData({ extendHint: false }), 1500)
    }
    if (previousLot.leading === true && nextLot.leading === false) {
      const shakeTick = (this.data.shakeTick || 0) + 1
      patch.outbidLotId = nextLot.id
      patch.shakeTick = shakeTick
      patch.shakeClass = shakeTick % 2 ? 'is-shake-a' : 'is-shake-b'
      wx.vibrateShort({ type: 'heavy' })
      clearTimeout(this.shakeTimer)
      this.shakeTimer = setTimeout(() => {
        this.setData({ shakeClass: '', outbidLotId: '' })
        this.refreshLead()
      }, 2600)
    }
    return patch
  },

  refreshLead() {
    const lot = this.data.currentLot
    let leadState = 'watching'
    if (lot && (this.data.session?.pausedAt || lot.pausedAt)) leadState = 'paused'
    else if (this.data.mode !== 'captain') leadState = 'watching'
    else if (lot && lot.leading) leadState = 'leading'
    else if (lot && this.data.outbidLotId && this.data.outbidLotId === lot.id) leadState = 'outbid'
    else if (lot) leadState = 'bidding'
    this.setData({ leadState, leadText: leadTextMap[leadState] })
  },

  showHammer(kind, title, sub) {
    const hammerTick = (this.data.hammerTick || 0) + 1
    this.setData({
      hammerVisible: true,
      hammerKind: kind,
      hammerTitle: title,
      hammerSub: sub,
      hammerTick,
      hammerClass: hammerTick % 2 ? 'is-in-a' : 'is-in-b'
    })
    clearTimeout(this.hammerTimer)
    this.hammerTimer = setTimeout(() => this.setData({ hammerVisible: false }), 2600)
  },

  ringPercent(lot, remainMs) {
    const clock = this.lotClock
    if (!clock || clock.id !== lot.id) {
      const configured = ((this.data.session?.timing?.openDurationSec || this.data.config?.openDurationSec) || 0) * 1000
      this.lotClock = { id: lot.id, totalMs: Math.max(configured, remainMs, 1000) }
    } else if (remainMs > clock.totalMs) {
      clock.totalMs = remainMs
    }
    return Math.max(0, Math.min(100, Math.round((remainMs / this.lotClock.totalMs) * 100)))
  },

  computeClock(lot, now) {
    if (!lot) return { text: '--', percent: 0, urgent: false, label: '剩余', seconds: null }
    if (this.data.session?.isDemo) return { text: '演示', percent: 100, urgent: false, label: '演示', seconds: null }
    if (lot.pausedAt) {
      const remainMs = Math.max(0, lot.pausedRemainingMs || 0)
      return { text: `暂停 ${Math.ceil(remainMs / 1000)}s`, percent: this.ringPercent(lot, remainMs), urgent: false, label: '已暂停', seconds: null }
    }
    if (!lot.endAt) return { text: '--', percent: 100, urgent: false, label: '剩余', seconds: null }
    const remainMs = Date.parse(lot.endAt) - now
    const seconds = Math.max(0, Math.ceil(remainMs / 1000))
    if (seconds <= 0) return { text: '结算中', percent: 0, urgent: false, label: '等待结算', seconds: 0 }
    const minutes = Math.floor(seconds / 60)
    const text = minutes ? `${minutes}:${String(seconds % 60).padStart(2, '0')}` : `${seconds}s`
    return { text, percent: this.ringPercent(lot, remainMs), urgent: seconds <= 10, label: '剩余', seconds }
  },

  tick() {
    const lot = this.data.currentLot
    const darkLot = this.data.darkLots.find((item) => item.status === 'dark_auction')
    const reverse = this.data.reverseChoices[0]
    const now = this.serverNow()
    const clock = this.computeClock(lot, now)
    const sessionPaused = Boolean(this.data.session?.pausedAt)
    const settling = Boolean(lot && !this.data.session?.isDemo && !lot.pausedAt && !sessionPaused && clock.seconds === 0)
    const pausedMask = Boolean(lot && (sessionPaused || lot.pausedAt))
    const bidLot = this.data.bidVisible ? this.data.bidLot : null
    const sameLot = Boolean(bidLot && lot && bidLot.id === lot.id)
    const bidClock = bidLot
      ? (sameLot && this.data.bidKind === 'open' ? clock.text : remainingText(bidLot.endAt, bidLot.pausedAt, bidLot.pausedRemainingMs, now))
      : '--'
    const bidLiveAmount = this.data.bidKind === 'open' && bidLot
      ? Number(sameLot ? lot.currentAmount : bidLot.currentAmount) || 0
      : 0
    this.setData({
      countdown: clock.text,
      ringPercent: clock.percent,
      ringLabel: clock.label,
      urgent: clock.urgent,
      settling,
      pausedMask,
      bidClock,
      bidLiveAmount,
      darkCountdown: darkLot ? remainingText(darkLot.endAt, darkLot.pausedAt, darkLot.pausedRemainingMs, now) : '--',
      reverseCountdown: reverse ? remainingText(reverse.reverseEndAt, reverse.pausedAt, reverse.pausedRemainingMs, now) : '--'
    })
    if (clock.urgent && clock.seconds && clock.seconds <= 5) {
      if (clock.seconds !== this.lastVibrateSecond) {
        this.lastVibrateSecond = clock.seconds
        wx.vibrateShort({ type: 'light' })
      }
    } else {
      this.lastVibrateSecond = null
    }
    if (settling) {
      if ((this.settlePollCount || 0) < 10 && !this.silentLoading && !this.data.bidSubmitting) {
        this.settlePollCount = (this.settlePollCount || 0) + 1
        this.loadSession(this.data.sessionId, true)
      }
    } else {
      this.settlePollCount = 0
    }
  },

  openRules() {
    this.setData({ rulesVisible: true, rules: buildRules(this.data.session && this.data.session.timing) })
  },

  closeRules() {
    this.setData({ rulesVisible: false })
  },

  openSessions() {
    this.setData({ sessionDrawer: true })
  },

  closeSessions() {
    this.setData({ sessionDrawer: false })
  },

  // 选手档案抽屉：压在出价抽屉之上，关闭后回到原来的层，不打断拍卖
  openPlayerSheet(event) {
    const playerId = event.currentTarget.dataset.playerId
    if (!playerId) return
    this.setData({ sheetVisible: true, sheetPlayerId: playerId })
  },

  closePlayerSheet() {
    this.setData({ sheetVisible: false })
  },

  // 拍品切换时预取当前选手，点开就是秒开
  prefetchLotPlayer() {
    const lot = this.data.currentLot
    if (lot && lot.playerId) prefetchPlayerSheet(lot.playerId)
  },

  toggleFold() {
    this.setData({ foldOpen: !this.data.foldOpen })
  },

  selectSession(event) {
    const sessionId = event.currentTarget.dataset.id
    this.setData({ sessionDrawer: false })
    if (sessionId && sessionId !== this.data.sessionId) {
      this.stopLiveWatch()
      this.watchRetryAttempts = 0
      this.clearSignalTimers()
      this.resultsInitialized = false
      this.knownResultIds = null
      this.rosterInitialized = false
      this.knownRosterIds = null
      this.setData({ liveVersion: 0, resultVersion: 0 })
      this.loadSession(sessionId)
    }
  },

  openBid(event) {
    const { kind, id } = event.currentTarget.dataset
    const lot = kind === 'dark' ? this.data.darkLots.find((item) => item.id === id) : this.data.currentLot
    if (!lot || !this.data.funding || this.data.session.pausedAt) return
    const previousHold = kind === 'open'
      ? lot.leading ? lot.currentAmount || 0 : 0
      : lot.ownBid && lot.ownBid.status === 'leading' ? lot.ownBid.amount : 0
    const step = this.data.config?.minIncrement || 1
    const minimum = kind === 'open'
      ? lot.currentBidId ? lot.currentAmount + step : Math.max(1, lot.startPrice)
      : Math.max(1, lot.startPrice)
    const maxBid = this.data.funding.maxBid + (kind === 'dark' ? previousHold : 0)
    const amount = Math.max(minimum, previousHold || 0)
    this.setData({
      bidVisible: true,
      bidKind: kind,
      bidLot: lot,
      bidAmount: String(amount),
      bidInitialAmount: String(amount),
      bidMinimum: minimum,
      bidMax: maxBid,
      bidStep: step,
      bidPreviousHold: previousHold,
      bidError: '',
      bidActionId: player.createClientActionId(`${kind}-bid`)
    }, () => {
      this.updateBidImpact()
      this.tick()
    })
  },

  closeBid() {
    if (!this.data.bidSubmitting) this.setData({ bidVisible: false, bidError: '' })
  },

  // 点遮罩：没改过金额直接关；改过金额先确认，避免误触丢掉已输入的报价
  async onBidMaskTap() {
    if (this.data.bidSubmitting) return
    if (this.data.bidAmount === this.data.bidInitialAmount) {
      this.closeBid()
      return
    }
    const confirmed = await confirmModal('放弃本次出价？', `已输入的 ${this.data.bidAmount || 0}w 不会提交。`, '放弃')
    if (confirmed) this.closeBid()
  },

  onBidInput(event) {
    this.setData({ bidAmount: event.detail.value, bidError: '' }, () => this.updateBidImpact())
  },

  stepBid(event) {
    if (this.data.bidSubmitting) return
    const delta = Number(event.currentTarget.dataset.delta) || 0
    const step = this.data.bidStep || 1
    const current = Number(this.data.bidAmount) || 0
    const next = Math.min(this.data.bidMax, Math.max(this.data.bidMinimum, current + delta * step))
    this.setData({ bidAmount: String(next), bidError: '' }, () => this.updateBidImpact())
  },

  quickBid(event) {
    const value = event.currentTarget.dataset.value
    const current = Number(this.data.bidAmount) || 0
    let amount
    if (value === 'max') amount = this.data.bidMax
    else if (value === 'lead') amount = Math.max(this.data.bidMinimum, (Number(this.data.bidLiveAmount) || 0) + (this.data.bidStep || 1))
    else amount = Math.max(this.data.bidMinimum, current + Number(value))
    this.setData({ bidAmount: String(Math.min(amount, this.data.bidMax)), bidError: '' }, () => this.updateBidImpact())
  },

  updateBidImpact() {
    const amount = Number(this.data.bidAmount)
    const valid = Number.isInteger(amount) && amount > 0
    const frozenAfter = valid && this.data.team ? this.data.team.frozenPoints + amount - this.data.bidPreviousHold : 0
    const headroom = valid ? this.data.bidMax - amount : 0
    const total = this.data.team?.totalPoints || 0
    const reserved = this.data.funding?.reservedPoints || 0
    const remain = Math.max(0, total - frozenAfter - reserved)
    const sum = Math.max(total, frozenAfter + reserved, 1)
    const frozenPercent = Math.round((frozenAfter / sum) * 100)
    const reservedPercent = Math.round((reserved / sum) * 100)
    this.setData({
      bidFrozenAfter: frozenAfter,
      bidHeadroom: headroom,
      bidInvalid: this.data.bidAmount ? validateBid(amount, this.data.bidMinimum, this.data.bidMax) : '请输入出价金额',
      bidBar: [
        { key: 'frozen', label: '提交后冻结', value: frozenAfter, percent: frozenPercent },
        { key: 'reserved', label: '保底保留', value: reserved, percent: reservedPercent },
        { key: 'free', label: '剩余可用', value: remain, percent: Math.max(0, 100 - frozenPercent - reservedPercent) }
      ]
    })
  },

  applyOptimisticBid(amount) {
    const lot = this.data.currentLot
    if (this.data.bidKind !== 'open' || !lot) return
    const nextLot = { ...lot, currentAmount: amount, leading: true }
    const patch = this.applyLotSignals(lot, nextLot)
    this.setData({ currentLot: nextLot, outbidLotId: '', ...patch })
    this.refreshLead()
    this.tick()
  },

  async submitBid() {
    const amount = Number(this.data.bidAmount)
    const invalid = validateBid(amount, this.data.bidMinimum, this.data.bidMax)
    if (invalid) {
      this.setData({ bidError: invalid })
      return
    }
    if (this.data.bidSubmitting) return
    const available = this.data.team ? this.data.team.availablePoints : 0
    if (needsBigBidConfirm(amount, available, this.data.bidPreviousHold)) {
      const confirmed = await confirmModal(
        '确认大额出价',
        `本次出价 ${amount}w，已超过你可用积分的一半。出价后积分会被冻结，确认继续？`,
        '确认出价'
      )
      if (!confirmed) return
    }
    this.setData({ bidSubmitting: true, bidError: '' })
    try {
      const { sessionId, bidKind, bidLot, bidActionId } = this.data
      if (bidKind === 'dark') await auction.placeDarkBid(sessionId, bidLot.id, amount, bidActionId)
      else await auction.placeOpenBid(sessionId, bidLot.id, amount, bidActionId)
      const open = bidKind === 'open'
      this.setData({ bidVisible: false, bidSubmitting: false, bidDone: open })
      clearTimeout(this.bidDoneTimer)
      this.bidDoneTimer = setTimeout(() => this.setData({ bidDone: false }), 1400)
      wx.vibrateShort({ type: 'light' })
      this.applyOptimisticBid(amount)
      await this.loadSession(sessionId, true)
    } catch (error) {
      this.setData({ bidSubmitting: false, bidError: error.message || '出价失败，请重试' })
    }
  },

  chooseTeam(event) {
    const { lotId, teamId, teamName } = event.currentTarget.dataset
    wx.showModal({
      title: '确认反选',
      content: `选择加入「${teamName}」？确认后本拍品成交，其他候选战队将解除冻结。`,
      success: async (result) => {
        if (!result.confirm) return
        try {
          await auction.selectTeam(this.data.sessionId, lotId, teamId)
          wx.showToast({ title: '已选择战队', icon: 'success' })
          await this.loadSession(this.data.sessionId, true)
        } catch (error) {
          wx.showToast({ title: error.message || '反选失败', icon: 'none' })
        }
      }
    })
  },

  async handleLogin() {
    if (!hasAccepted()) {
      wx.showToast({ title: '请先阅读并同意协议', icon: 'none' })
      return
    }
    try {
      await player.login()
      this.setData({ loggedIn: true })
      await this.load()
    } catch (error) {
      wx.showToast({ title: error.message || '登录失败', icon: 'none' })
    }
  },

  noop() {}
})
