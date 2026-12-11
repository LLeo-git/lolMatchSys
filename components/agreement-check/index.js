const { accept, hasAccepted } = require('../../utils/agreement')

Component({
  data: {
    checked: false
  },

  lifetimes: {
    attached() {
      this.setData({ checked: hasAccepted() })
    }
  },

  methods: {
    toggle() {
      const checked = !this.data.checked
      this.setData({ checked })
      if (checked) accept()
      this.triggerEvent('change', { checked })
    },

    openDoc(event) {
      const type = event.currentTarget.dataset.type === 'privacy' ? 'privacy' : 'terms'
      wx.navigateTo({ url: `/pages/agreement/agreement?type=${type}` })
    }
  }
})
