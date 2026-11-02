Component({
  properties: {
    // 0 - 1
    progress: {
      type: Number,
      value: 0
    },
    burning: {
      type: Boolean,
      value: false
    },
    boosted: {
      type: Boolean,
      value: false
    },
    reduced: {
      type: Boolean,
      value: false
    },
    // 用于错峰动画
    index: {
      type: Number,
      value: 0
    }
  }
})
