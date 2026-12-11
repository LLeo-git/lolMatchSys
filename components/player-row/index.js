Component({
  options: { addGlobalClass: true },
  properties: {
    item: { type: Object, value: null }
  },
  methods: {
    onTap() {
      const item = this.data.item
      if (item) this.triggerEvent('rowtap', { item })
    }
  }
})
