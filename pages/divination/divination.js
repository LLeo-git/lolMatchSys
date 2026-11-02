/**
 * 算卦：三种取数（时间 / 三数 / 随机）
 * 云端失败时，三数与随机走本地兜底，并标注「离线解读」。
 */
const divinationService = require('../../services/divination')
const storage = require('../../utils/storage')
const dateUtil = require('../../utils/date')
const audio = require('../../utils/audio')
const tabbar = require('../../utils/tabbar')

const METHODS = [
  { key: 'time', name: '时间起卦', desc: '按现在的时间起一卦' },
  { key: 'number', name: '三数起卦', desc: '心里想三个数，1-99' },
  { key: 'random', name: '随机起卦', desc: '懒人模式，随手取数' }
]

const ANIM_STEP_MS = 180
const ANIM_TOTAL_MS = 900

function validNumber(value) {
  if (value === '' || value === null || value === undefined) {
    return false
  }
  const num = Number(value)
  return Number.isInteger(num) && num >= 1 && num <= 99
}

Page({
  data: {
    methods: METHODS,
    method: 'time',
    lunarText: '正在推算时辰…',
    numbers: ['', '', ''],
    question: '',
    questionLen: 0,
    canCast: true,
    casting: false,
    hexLit: [0, 0, 0],
    methodDesc: METHODS[0].desc
  },

  onLoad() {
    this._startedAt = 0
    this.loadPreview()
  },

  onShow() {
    tabbar.selectTab(this, 1)
  },

  loadPreview() {
    divinationService
      .preview()
      .then((data) => {
        const lunar = data && data.lunar
        if (!lunar) {
          this.useLocalTime()
          return
        }
        const month = lunar.month ? `农历${lunar.isLeap ? '闰' : ''}${lunar.month}月` : '农历'
        const day = lunar.day ? `${lunar.day}日` : ''
        this.setData({
          lunarText: `${month}${day} · ${lunar.shichenName || ''}`
        })
      })
      .catch(() => this.useLocalTime())
  },

  useLocalTime() {
    const shichen = dateUtil.shichenOf(dateUtil.hourNow())
    this.setData({ lunarText: `${shichen.name} · 时辰起卦` })
  },

  onSwitchMethod(e) {
    const key = e.currentTarget.dataset.key
    const item = METHODS.filter((m) => m.key === key)[0]
    if (!item || this.data.casting) {
      return
    }
    this.setData({
      method: key,
      methodDesc: item.desc,
      canCast: key !== 'number' || this.allNumbersValid(this.data.numbers)
    })
  },

  allNumbersValid(numbers) {
    return numbers.every((item) => validNumber(item))
  },

  onNumberInput(e) {
    const index = Number(e.currentTarget.dataset.index)
    const raw = String(e.detail.value || '').replace(/[^\d]/g, '').slice(0, 2)
    const numbers = this.data.numbers.slice()
    numbers[index] = raw
    this.setData({
      numbers,
      canCast: this.allNumbersValid(numbers)
    })
  },

  onQuestionInput(e) {
    const question = String(e.detail.value || '').slice(0, 30)
    this.setData({ question, questionLen: question.length })
  },

  onCast() {
    if (this.data.casting) {
      return
    }
    const method = this.data.method
    if (method === 'number' && !this.allNumbersValid(this.data.numbers)) {
      wx.showToast({ title: '三数未齐，请填 1-99 的整数', icon: 'none' })
      return
    }

    const payload = { method }
    if (method === 'number') {
      payload.numbers = this.data.numbers.map((item) => Number(item))
    }
    if (this.data.question) {
      payload.question = this.data.question
    }

    this._startedAt = Date.now()
    this.setData({ casting: true, hexLit: [0, 0, 0] })
    this.playHex()

    divinationService
      .cast(payload)
      .catch((err) => {
        if (!divinationService.canFallback(payload)) {
          throw err
        }
        return divinationService.castLocal(payload)
      })
      .then((result) => {
        storage.set(storage.KEYS.divinationLast, {
          result,
          savedAt: Date.now()
        })
        this.navigate(result)
      })
      .catch((err) => {
        this.setData({ casting: false, hexLit: [0, 0, 0] })
        wx.showToast({ title: (err && err.message) || '起卦未成，请稍后再试', icon: 'none' })
      })
  },

  // 三枚六边形依次点亮
  playHex() {
    [0, 1, 2].forEach((index) => {
      setTimeout(() => {
        if (!this.data.casting) {
          return
        }
        const hexLit = this.data.hexLit.slice()
        hexLit[index] = 1
        this.setData({ hexLit })
        audio.vibrate('light')
      }, index * ANIM_STEP_MS)
    })
  },

  navigate(result) {
    const elapsed = Date.now() - this._startedAt
    const wait = Math.max(0, ANIM_TOTAL_MS - elapsed)
    setTimeout(() => {
      this.setData({ casting: false })
      const recordId = (result && result.recordId) || ''
      wx.navigateTo({
        url: `/pages/divination-result/divination-result?recordId=${recordId}`
      })
    }, wait)
  },

  onDisclaimerTap() {
    wx.showToast({ title: '传统文化娱乐内容', icon: 'none' })
  }
})
