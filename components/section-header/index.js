Component({
  options: { addGlobalClass: true, multipleSlots: true },
  properties: {
    title: { type: String, value: '' },
    moreText: { type: String, value: '' },
    focus: { type: Boolean, value: false }
  },
  methods: {
    onMore() {
      this.triggerEvent('more')
    }
  }
})
