/**
 * 今日签文：签档徽章 + 签题 + 四句诗 + 白话解读 + 宜忌色位
 * 今日之外进入只读展示，不产生新签。
 */
const fortuneService = require('../../services/fortune')
const dateUtil = require('../../utils/date')

Page({
  data: {
    loading: true,
    error: false,
    ready: false,
    slip: null,
    verse: [],
    dateText: '',
    isToday: true,
    good: [],
    bad: [],
    color: '',
    direction: ''
  },

  onLoad(options) {
    this._dateKey = (options && options.dateKey) || dateUtil.todayKey()
    this.load()
  },

  load() {
    const cached = fortuneService.cachedToday()
    if (cached && cached.slip && cached.dateKey === this._dateKey) {
      this.render(cached.slip, cached.dateKey)
      return
    }
    fortuneService
      .getState()
      .then((data) => {
        const slip = data && data.draw && data.draw.slip
        if (!slip) {
          this.setData({ loading: false, error: true })
          return
        }
        this.render(slip, (data && data.today) || this._dateKey)
      })
      .catch(() => {
        this.setData({ loading: false, error: true })
      })
  },

  render(slip, dateKey) {
    const decorated = fortuneService.decorateSlip(slip)
    this.setData({
      loading: false,
      error: false,
      ready: true,
      slip: decorated,
      verse: slip.verse || [],
      dateText: dateUtil.dateText(dateKey || this._dateKey),
      isToday: (dateKey || this._dateKey) === dateUtil.todayKey(),
      good: slip.good || [],
      bad: slip.bad || [],
      color: slip.color || '',
      direction: slip.direction || ''
    })
  },

  onRetry() {
    this.setData({ loading: true, error: false })
    this.load()
  },

  onIncense() {
    wx.switchTab({ url: '/pages/incense/incense' })
  },

  onShare() {
    wx.showToast({ title: '分享功能即将开放', icon: 'none' })
  }
})
