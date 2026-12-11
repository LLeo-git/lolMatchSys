Component({
  options: { addGlobalClass: true, multipleSlots: true },
  properties: {
    title: { type: String, value: '' },
    moreText: { type: String, value: '' },
    focus: { type: Boolean, value: false },
    // 右侧不可点的说明文字（如“3 条”）；有 moreText 时以 moreText 为准
    meta: { type: String, value: '' },
    // 左右内边距，默认 32rpx；页面列表边距不同时传入以保持对齐
    inset: { type: String, value: '' }
  },
  methods: {
    onMore() {
      this.triggerEvent('more')
    }
  }
})
