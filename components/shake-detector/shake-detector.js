/**
 * 摇一摇检测：加速度计封装
 * - 合成加速度阈值判定 + 连续帧去抖 + 冷却
 * - 生命周期内自动启停，避免耗电
 * - 不可用时抛 unavailable，由页面降级为点击
 */
const fortuneConst = require('../../constants/fortune')

Component({
  properties: {
    enabled: {
      type: Boolean,
      value: false,
      observer: 'sync'
    },
    threshold: {
      type: Number,
      value: fortuneConst.SHAKE_THRESHOLD
    }
  },

  lifetimes: {
    attached() {
      this._running = false
      this._frames = 0
      this._nextAt = 0
      this._burst = 0
    },
    detached() {
      this.stop()
    }
  },

  methods: {
    sync(value) {
      if (value) {
        this.start()
      } else {
        this.stop()
      }
    },

    start() {
      if (this._running) {
        return
      }
      if (!wx.startAccelerometer || !wx.onAccelerometerChange) {
        this.triggerEvent('unavailable')
        return
      }
      this._handler = (res) => this.onChange(res)
      wx.onAccelerometerChange(this._handler)
      wx.startAccelerometer({
        interval: 'game',
        success: () => {
          this._running = true
          this.triggerEvent('ready')
        },
        fail: () => {
          this.triggerEvent('unavailable')
          this.stop()
        }
      })
    },

    stop() {
      if (!this._running) {
        return
      }
      this._running = false
      if (this._handler && wx.offAccelerometerChange) {
        wx.offAccelerometerChange(this._handler)
      }
      if (wx.stopAccelerometer) {
        wx.stopAccelerometer({})
      }
    },

    onChange(res) {
      if (!this._running) {
        return
      }
      const x = res.x || 0
      const y = res.y || 0
      const z = res.z || 0
      const force = Math.sqrt(x * x + y * y + z * z)

      if (force <= this.data.threshold) {
        this._frames = 0
        return
      }

      this._frames += 1
      if (this._frames < fortuneConst.SHAKE_FRAMES) {
        return
      }
      this._frames = 0

      const now = Date.now()
      if (now < this._nextAt) {
        return
      }

      this._burst += 1
      if (this._burst >= fortuneConst.SHAKE_BURST) {
        this._burst = 0
        this._nextAt = now + fortuneConst.SHAKE_BURST_COOLDOWN_MS
        this.triggerEvent('burst')
        return
      }

      this._nextAt = now + fortuneConst.SHAKE_COOLDOWN_MS
      this.triggerEvent('shake')
    }
  }
})
