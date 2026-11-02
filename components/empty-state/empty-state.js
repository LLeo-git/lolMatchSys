Component({
  properties: {
    // 单字符线稿符号，例如「卦」「虚」
    glyph: {
      type: String,
      value: '虚'
    },
    title: {
      type: String,
      value: ''
    },
    desc: {
      type: String,
      value: ''
    },
    actionText: {
      type: String,
      value: ''
    }
  },

  methods: {
    onAction() {
      this.triggerEvent('action')
    }
  }
})
