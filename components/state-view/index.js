Component({
  options: { addGlobalClass: true, styleIsolation: 'apply-shared' },
  properties: {
    loading: { type: Boolean, value: false },
    error: { type: String, value: '' },
    empty: { type: Boolean, value: false },
    emptyText: { type: String, value: '暂无内容' },
    emptyCopy: { type: String, value: '' }
  },
  methods: {
    retry() {
      this.triggerEvent('retry')
    }
  }
})
