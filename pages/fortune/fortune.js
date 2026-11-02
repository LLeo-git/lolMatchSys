/**
 * 每日运程：摇一摇抽签
 * - 摇一摇与按钮双通道，按钮是唯一主操作
 * - 抽签只认云端结果，失败不出签（不产生幽灵签）
 */
const fortuneService = require('../../services/fortune')
const fortuneConst = require('../../constants/fortune')
const storage = require('../../utils/storage')
const dateUtil = require('../../utils/date')
const audio = require('../../utils/audio')
const tabbar = require('../../utils/tabbar')

const TUBE_STICKS = [
  { id: 0, rot: -8, y: -34 },
  { id: 1, rot: -4, y: -46 },
  { id: 2, rot: 0, y: -38 },
  { id: 3, rot: 4, y: -48 },
  { id: 4, rot: 8, y: -32 }
]

Page({
  data: {
    dateText: '',
    loading: true,
    drawing: false,
    stage: 0,
    drawn: false,
    slip: null,
    tubeSticks: TUBE_STICKS,
    shakeEnabled: false,
    shakeAvailable: true,
    buttonText: '摇一摇求签',
    hint: '摇摇手机，或点下面的按钮'
  },

  onLoad() {
    this._result = null
    this._skip = false
    this._timers = []
    this.setData({ dateText: dateUtil.dateText(dateUtil.todayKey()) })

    const cached = fortuneService.cachedToday()
    if (cached && cached.slip) {
      this.setData({
        drawn: true,
        loading: false,
        slip: fortuneService.decorateSlip(cached.slip),
        buttonText: '看看今天这支签',
        hint: '今天的签已经抽过啦，0 点重置'
      })
    }
    this.refresh()
  },

  onShow() {
    tabbar.selectTab(this, 2)
    this.syncShake()
  },

  onHide() {
    this.setData({ shakeEnabled: false })
  },

  onUnload() {
    this.clearTimers()
    this.setData({ shakeEnabled: false })
  },

  clearTimers() {
    this._timers.forEach((timer) => clearTimeout(timer))
    this._timers = []
  },

  later(fn, ms) {
    const timer = setTimeout(fn, ms)
    this._timers.push(timer)
  },

  refresh() {
    fortuneService
      .getState()
      .then((data) => {
        if (!data) {
          this.setData({ loading: false })
          return
        }
        if (data.draw && data.draw.slip) {
          this.setData({
            loading: false,
            drawn: true,
            slip: fortuneService.decorateSlip(data.draw.slip),
            buttonText: '看看今天这支签',
            hint: '今天的签已经抽过啦，0 点重置'
          })
        } else {
          storage.remove(storage.KEYS.fortuneCache)
          this.setData({
            loading: false,
            drawn: false,
            slip: null,
            buttonText: '摇一摇求签',
            hint: this.data.shakeAvailable ? '摇摇手机，或点下面的按钮' : '点下面的按钮求签'
          })
        }
        this.syncShake()
      })
      .catch(() => {
        this.setData({ loading: false })
        this.syncShake()
      })
  },

  syncShake() {
    const enabled = !this.data.loading && !this.data.drawing && !this.data.drawn
    if (enabled !== this.data.shakeEnabled) {
      this.setData({ shakeEnabled: enabled })
    }
  },

  onShake() {
    if (this.data.drawn) {
      return
    }
    this.startDraw()
  },

  onBurst() {
    wx.showToast({ title: '慢一点，先歇口气', icon: 'none' })
  },

  onShakeUnavailable() {
    this.setData({
      shakeAvailable: false,
      shakeEnabled: false,
      hint: '点击按钮求签'
    })
  },

  onPrimary() {
    if (this.data.drawn) {
      this.goResult()
      return
    }
    this.startDraw()
  },

  startDraw() {
    if (this.data.drawing || this.data.drawn) {
      return
    }
    this._result = null
    this._skip = false
    this._startedAt = Date.now()
    this.clearTimers()
    this.setData({
      drawing: true,
      stage: 1,
      shakeEnabled: false,
      buttonText: '求签中…',
      hint: '签筒摇动，静候一签'
    })
    audio.vibrate('light')

    this.later(() => {
      if (this.data.drawing) {
        this.setData({ stage: 2 })
        audio.vibrate('medium')
      }
    }, 800)

    fortuneService
      .draw()
      .then((data) => {
        const slip = data && data.slip
        if (!slip) {
          throw new Error('今日签文暂不可用')
        }
        this._result = {
          slip,
          dateKey: data.dateKey || dateUtil.todayKey()
        }
        const elapsed = Date.now() - this._startedAt
        const wait = Math.max(0, fortuneConst.DRAW_ANIM_MS - elapsed)
        this.later(() => this.finishDraw(), this._skip ? 0 : wait)
      })
      .catch((err) => {
        this.clearTimers()
        this.setData({
          drawing: false,
          stage: 0,
          buttonText: '摇一摇求签',
          hint: this.data.shakeAvailable ? '网络抽风了一下，再试一次' : '点下面的按钮求签'
        })
        this.syncShake()
        wx.showToast({ title: (err && err.message) || '香火未通，请稍后再试', icon: 'none' })
      })
  },

  finishDraw() {
    if (!this._result) {
      return
    }
    const slip = this._result.slip
    this.setData({
      drawing: false,
      stage: 0,
      drawn: true,
      slip: fortuneService.decorateSlip(slip),
      buttonText: '查看今日运势',
      hint: '今日签文已得，0 点重置',
      shakeEnabled: false
    })
    this.goResult()
  },

  onSkip() {
    if (!this.data.drawing) {
      return
    }
    this._skip = true
    if (this._result) {
      this.clearTimers()
      this.finishDraw()
    }
  },

  goResult() {
    const cached = fortuneService.cachedToday()
    const dateKey = (cached && cached.dateKey) || dateUtil.todayKey()
    wx.navigateTo({
      url: `/pages/fortune-result/fortune-result?dateKey=${dateKey}`
    })
  }
})
