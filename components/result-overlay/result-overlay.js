Component({
  properties: {
    visible: {
      type: Boolean,
      value: false
    },
    closable: {
      type: Boolean,
      value: true
    },
    maskClosable: {
      type: Boolean,
      value: true
    },
    title: {
      type: String,
      value: ''
    }
  },

  methods: {
    noop() {},

    onMaskTap() {
      if (this.data.maskClosable && this.data.closable) {
        this.triggerEvent('close')
      }
    },

    onClose() {
      this.triggerEvent('close')
    }
  }
})
