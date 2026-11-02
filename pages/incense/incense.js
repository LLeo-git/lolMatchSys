/**
 * 赛博上香：3 根香同步燃烧 30s，长按加速 2.5x（累计封顶 12s）
 * 进度以「进度毫秒」累加，dt 用 Date.now 差值，不累加 setInterval 次数。
 */
const incenseConst = require('../../constants/incense')
const blessings = require('../../constants/blessings')
const storage = require('../../utils/storage')
const dateUtil = require('../../utils/date')
const audio = require('../../utils/audio')
const tabbar = require('../../utils/tabbar')
const incenseService = require('../../services/incense')

const STICKS = [0, 1, 2]

function buildParticles() {
  const list = []
  for (let i = 0; i < 12; i += 1) {
    list.push({ id: i, deg: i * 30, delay: i * 30 })
  }
  return list
}

Page({
  data: {
    deityName: incenseService.USER_PLACEHOLDER,
    todayText: '',
    photoUrl: '',
    fit: 'cover',
    focalPercent: 50,
    sticks: STICKS,
    progress: 0,
    progressPct: 0,
    burning: false,
    boosted: false,
    finished: false,
    hintText: blessings.INCENSE_IDLE_HINT,
    countToday: 0,
    sheetVisible: false,
    uploading: false,
    flash: false,
    resultVisible: false,
    resultTitle: blessings.INCENSE_DONE_TITLE,
    resultSub: '',
    resultStat: '',
    particles: buildParticles(),
    reduceMotion: false
  },

  onLoad() {
    const prefs = storage.getPrefs()
    const cached = storage.get(storage.KEYS.incensePhotoCache, null)
    const today = dateUtil.todayKey()
    const patch = {
      todayText: dateUtil.dateText(today),
      reduceMotion: !!prefs.reduceMotion
    }

    if (cached && (cached.fileID || cached.localPath)) {
      // 临时路径跨天会失效，优先用云文件 ID 回显
      patch.photoUrl = cached.fileID || cached.localPath
      patch.fit = cached.fit === 'contain' ? 'contain' : 'cover'
      patch.focalPercent = Math.round(this.focalOf(cached) * 100)
      this._photoId = cached.photoId || ''
    }

    this._progressMs = 0
    this._boostMs = 0
    this._startAt = 0
    this._photoId = this._photoId || ''
    this._finished = false
    this._capped = false
    this._holdStartedAt = 0
    this._tapBoostUntil = 0
    this._timer = null
    this._resultTimer = null
    this._saveTimer = null

    this.setData(patch)
    this.restoreSnapshot(today)
    this.refreshTodayState()
    this.flushPending()
    this.start()
  },

  onShow() {
    tabbar.selectTab(this, 0)
    if (!this._booted) {
      this._booted = true
      return
    }
    if (!this._finished) {
      this.start()
    }
  },

  onHide() {
    this.stopTimer()
    this.saveSnapshot()
  },

  onUnload() {
    this.stopTimer()
    this.saveSnapshot()
    if (this._resultTimer) {
      clearTimeout(this._resultTimer)
      this._resultTimer = null
    }
    if (this._saveTimer) {
      clearTimeout(this._saveTimer)
      this._saveTimer = null
    }
  },

  /* ---------------- 进度 ---------------- */

  focalOf(photo) {
    const value = photo && typeof photo.focalY === 'number' ? photo.focalY : 0.5
    return Math.min(1, Math.max(0, value))
  },

  start() {
    if (this._timer || this.data.finished) {
      return
    }
    if (!this._startAt) {
      this._startAt = Date.now()
    }
    this._lastTick = Date.now()
    this.setData({ burning: true })
    this._timer = setInterval(() => this.onTick(), incenseConst.TICK_MS)
  },

  stopTimer() {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  },

  isBoosted(now) {
    if (this._boostMs >= incenseConst.BOOST_CAP_MS) {
      this._capped = true
      return false
    }
    const holding = this._holdStartedAt && now - this._holdStartedAt >= incenseConst.BOOST_HOLD_MS
    const tapping = now < this._tapBoostUntil
    return Boolean(holding || tapping)
  },

  onTick() {
    const now = Date.now()
    let dt = now - this._lastTick
    this._lastTick = now
    if (dt < 0) {
      dt = 0
    }
    // 切后台回来不按真实时间补算，最多补 1 个 tick 的量
    if (dt > 1000) {
      dt = incenseConst.TICK_MS
    }

    const boosted = this.isBoosted(now)
    if (boosted) {
      this._boostMs += dt
    }
    const multiplier = boosted ? incenseConst.BOOST_RATE : 1
    this._progressMs = Math.min(incenseConst.TOTAL_MS, this._progressMs + dt * multiplier)

    if (this._progressMs >= incenseConst.TOTAL_MS) {
      this.complete(now)
      return
    }

    const pct = Math.min(100, Math.round((this._progressMs / incenseConst.TOTAL_MS) * 100))
    let hint = blessings.INCENSE_IDLE_HINT
    if (boosted) {
      hint = blessings.INCENSE_BOOST_HINT
    } else if (this._capped) {
      hint = blessings.INCENSE_BOOST_CAPPED
    }

    if (
      pct !== this.data.progressPct ||
      boosted !== this.data.boosted ||
      hint !== this.data.hintText
    ) {
      this.setData({
        progress: this._progressMs / incenseConst.TOTAL_MS,
        progressPct: pct,
        boosted,
        hintText: hint
      })
    }
  },

  complete(now) {
    if (this._finished) {
      return
    }
    this._finished = true
    this.stopTimer()

    const endAt = now || Date.now()
    const boostMs = Math.round(this._boostMs)
    // 用时按进度折算：加速期间进度快于真实时间，且切后台的停留不应计入
    const durationMs = Math.min(
      incenseConst.MAX_REPORT_MS,
      Math.max(
        incenseConst.MIN_REPORT_MS,
        Math.round(incenseConst.TOTAL_MS - (incenseConst.BOOST_RATE - 1) * boostMs)
      )
    )
    const blessing = blessings.BLESSINGS[Math.floor(Math.random() * blessings.BLESSINGS.length)]
    const count = this.data.countToday + 1

    this.setData({
      progress: 1,
      progressPct: 100,
      burning: false,
      boosted: false,
      finished: true,
      hintText: '',
      flash: !this.data.reduceMotion,
      resultSub: blessing,
      countToday: count,
      resultStat: `今日第 ${count} 炷 · 用时 ${dateUtil.durationSeconds(durationMs)} 秒`
    })

    audio.vibrate('medium')
    this.report({
      photoId: this._photoId || '',
      deityName: this.data.deityName,
      startAt: endAt - durationMs,
      endAt,
      durationMs,
      boostMs,
      stickCount: incenseConst.STICK_COUNT
    })

    storage.remove(storage.KEYS.incenseProgress)
    this._resultTimer = setTimeout(
      () => {
        this.setData({ resultVisible: true, flash: false })
      },
      this.data.reduceMotion ? 200 : 1200
    )
  },

  report(payload) {
    incenseService
      .submitOffering(payload)
      .then((data) => {
        const count = data && data.countToday ? data.countToday : this.data.countToday
        this.setData({
          countToday: count,
          resultStat: `今日第 ${count} 炷 · 用时 ${dateUtil.durationSeconds(payload.durationMs)} 秒`
        })
      })
      .catch(() => {
        incenseService.queueOffering(payload)
        wx.showToast({ title: '记录稍后同步', icon: 'none' })
      })
  },

  /* ---------------- 手势 ---------------- */

  onTouchStart() {
    if (this.data.finished) {
      return
    }
    this._holdStartedAt = Date.now()
    this._lastTick = Date.now()
  },

  onTouchEnd() {
    this._holdStartedAt = 0
    this._tapBoostUntil = 0
    if (this.data.boosted) {
      this.setData({ boosted: false, hintText: this._capped ? blessings.INCENSE_BOOST_CAPPED : blessings.INCENSE_IDLE_HINT })
    }
  },

  // 点击型加速：不便长按用户走这里，5 秒后自动结束
  onTapBoost() {
    if (this.data.finished) {
      return
    }
    this._tapBoostUntil = Date.now() + incenseConst.TAP_BOOST_MS
    this._lastTick = Date.now()
    audio.vibrate('light')
    this.setData({ boosted: true, hintText: blessings.INCENSE_BOOST_HINT })
  },

  /* ---------------- 结果卡 ---------------- */

  closeResult() {
    this.setData({ resultVisible: false })
  },

  onAgain() {
    this._progressMs = 0
    this._boostMs = 0
    this._startAt = Date.now()
    this._finished = false
    this._capped = false
    this._holdStartedAt = 0
    this._tapBoostUntil = 0
    const patch = {
      progress: 0,
      progressPct: 0,
      burning: true,
      boosted: false,
      finished: false,
      flash: false,
      resultVisible: false,
      hintText: blessings.INCENSE_IDLE_HINT
    }
    if (!this.data.photoUrl) {
      patch.deityName = this.data.deityName
    }
    this.setData(patch)
    this.start()
  },

  onGoFortune() {
    this.setData({ resultVisible: false })
    wx.switchTab({ url: '/pages/fortune/fortune' })
  },

  /* ---------------- 供奉照片 ---------------- */

  openSheet() {
    this.setData({ sheetVisible: true })
  },

  closeSheet() {
    if (this.data.uploading) {
      return
    }
    this.setData({ sheetVisible: false })
  },

  onSelectPhoto(e) {
    const file = e.detail || {}
    if (!file.tempFilePath) {
      return
    }
    if (file.size && file.size > incenseConst.PHOTO_MAX_BYTES) {
      wx.showToast({ title: '照片过大，请重新选择', icon: 'none' })
      return
    }
    this.setData({ uploading: true })
    incenseService
      .uploadDeityPhoto(file, {
        fit: this.data.fit,
        focalY: this.data.focalPercent / 100
      })
      .then((res) => {
        this._photoId = res.photoId || ''
        this.setData({
          uploading: false,
          sheetVisible: false,
          photoUrl: res.fileID || res.localPath
        })
        wx.showToast({ title: '已供奉', icon: 'none' })
      })
      .catch((err) => {
        this.setData({ uploading: false })
        wx.showToast({ title: (err && err.message) || '上传失败，请重试', icon: 'none' })
      })
  },

  onToggleFit(e) {
    const fit = (e.detail && e.detail.fit) === 'contain' ? 'contain' : 'cover'
    this.setData({ fit })
    this.persistAdjust(fit, this.data.focalPercent / 100)
  },

  onAdjust(e) {
    const focalY = Math.min(1, Math.max(0, (e.detail && e.detail.focalY) || 0))
    this.setData({ focalPercent: Math.round(focalY * 100) })
    this.persistAdjust(this.data.fit, focalY)
  },

  persistAdjust(fit, focalY) {
    if (this._saveTimer) {
      clearTimeout(this._saveTimer)
    }
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null
      incenseService.saveSettings({ fit, focalY }).catch(() => {})
    }, 400)
  },

  onRestore() {
    if (this.data.uploading) {
      return
    }
    incenseService
      .clearDefaultPhoto()
      .then(() => {
        this._photoId = ''
        this.setData({ photoUrl: '', sheetVisible: false })
      })
      .catch(() => {
        this._photoId = ''
        storage.remove(storage.KEYS.incensePhotoCache)
        this.setData({ photoUrl: '', sheetVisible: false })
      })
  },

  /* ---------------- 云端状态与快照 ---------------- */

  refreshTodayState() {
    incenseService
      .getTodayState()
      .then((data) => {
        if (!data) {
          return
        }
        const settings = data.settings || {}
        const patch = {}
        if (typeof data.offeringCountToday === 'number') {
          patch.countToday = data.offeringCountToday
        }
        if (settings.deityName) {
          patch.deityName = settings.deityName
        }
        if (!this.data.photoUrl && settings.defaultPhotoFileID) {
          patch.photoUrl = settings.defaultPhotoFileID
          this._photoId = settings.defaultPhotoId || ''
        }
        this.setData(patch)
      })
      .catch(() => {})
  },

  flushPending() {
    incenseService.flushPendingOfferings().catch(() => {})
  },

  restoreSnapshot(today) {
    const snap = storage.get(storage.KEYS.incenseProgress, null)
    if (!snap) {
      return
    }
    const expired = Date.now() - (snap.savedAt || 0) > incenseConst.RESUME_TTL_MS
    if (expired || snap.dateKey !== today || !snap.progressMs) {
      storage.remove(storage.KEYS.incenseProgress)
      return
    }
    this._progressMs = Math.min(incenseConst.TOTAL_MS, snap.progressMs)
    this._boostMs = Math.min(incenseConst.BOOST_CAP_MS, snap.boostMs || 0)
    this._startAt = snap.startAt || Date.now() - this._progressMs
    const pct = Math.min(100, Math.round((this._progressMs / incenseConst.TOTAL_MS) * 100))
    this.setData({
      progress: this._progressMs / incenseConst.TOTAL_MS,
      progressPct: pct
    })
  },

  saveSnapshot() {
    if (this._finished || !this._progressMs) {
      return
    }
    storage.set(storage.KEYS.incenseProgress, {
      startAt: this._startAt,
      progressMs: Math.round(this._progressMs),
      boostMs: Math.round(this._boostMs),
      photoId: this._photoId || '',
      deityName: this.data.deityName,
      dateKey: dateUtil.todayKey(),
      savedAt: Date.now()
    })
  }
})
