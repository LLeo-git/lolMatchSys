Component({
  properties: {
    visible: {
      type: Boolean,
      value: false
    },
    previewUrl: {
      type: String,
      value: ''
    },
    fit: {
      type: String,
      value: 'cover'
    },
    focalY: {
      type: Number,
      value: 0.5
    },
    uploading: {
      type: Boolean,
      value: false
    },
    uploadingText: {
      type: String,
      value: '正在恭请…'
    }
  },

  data: {
    focalPercent: 50,
    choosing: false
  },

  observers: {
    focalY(value) {
      const percent = Math.round((typeof value === 'number' ? value : 0.5) * 100)
      if (percent !== this.data.focalPercent) {
        this.setData({ focalPercent: percent })
      }
    }
  },

  methods: {
    // 阻止事件穿透到遮罩
    noop() {},

    onMaskTap() {
      if (!this.data.uploading) {
        this.triggerEvent('close')
      }
    },

    onClose() {
      if (!this.data.uploading) {
        this.triggerEvent('close')
      }
    },

    onCamera() {
      this.choose('camera')
    },

    onAlbum() {
      this.choose('album')
    },

    choose(source) {
      if (this.data.choosing || this.data.uploading) {
        return
      }
      this.setData({ choosing: true })
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sizeType: ['compressed'],
        sourceType: [source],
        success: (res) => {
          const file = res.tempFiles && res.tempFiles[0]
          if (file && file.tempFilePath) {
            this.triggerEvent('select', {
              tempFilePath: file.tempFilePath,
              size: file.size || 0
            })
          }
        },
        fail: (err) => {
          if (err && String(err.errMsg || '').indexOf('cancel') < 0) {
            wx.showToast({ title: '未能获取照片', icon: 'none' })
          }
        },
        complete: () => {
          this.setData({ choosing: false })
        }
      })
    },

    onToggleFit() {
      this.triggerEvent('fit', {
        fit: this.data.fit === 'cover' ? 'contain' : 'cover'
      })
    },

    onSlider(e) {
      const value = (e.detail && e.detail.value) || 0
      this.setData({ focalPercent: value })
      this.triggerEvent('adjust', { focalY: value / 100 })
    },

    onRestore() {
      if (this.data.uploading) {
        return
      }
      this.triggerEvent('restore')
    }
  }
})
