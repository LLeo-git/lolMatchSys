const { DOCUMENTS, TABS } = require('./agreement-content')

Page({
  data: {
    tabs: TABS,
    active: 'terms',
    doc: DOCUMENTS.terms
  },

  onLoad(options) {
    const active = options && options.type === 'privacy' ? 'privacy' : 'terms'
    this.setData({ active, doc: DOCUMENTS[active] })
  },

  switchTab(event) {
    const active = event.currentTarget.dataset.key
    if (!DOCUMENTS[active] || active === this.data.active) return
    this.setData({ active, doc: DOCUMENTS[active] })
  }
})
