Component({
  options: { addGlobalClass: true },
  properties: {
    item: { type: Object, value: null },
    showTournament: { type: Boolean, value: true }
  },
  methods: {
    onTap() {
      const item = this.data.item
      if (item && item.id) this.triggerEvent('cardtap', { id: item.id })
    }
  }
})
