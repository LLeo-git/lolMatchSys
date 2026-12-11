const player = require('../../services/player')
const { formatDateTime } = require('../../utils/format')
const invitationBadge = require('../../utils/invitation-badge')

Page({
  data: {
    loading: true,
    error: '',
    loggedIn: false,
    items: [],
    nextOffset: null,
    statusOptions: [
      { value: 'pending', label: '待处理' },
      { value: 'accepted', label: '已接受' },
      { value: 'rejected', label: '已拒绝' },
      { value: 'cancelled', label: '已取消' },
      { value: 'all', label: '全部邀请' }
    ],
    statusIndex: 0,
    statusLabels: { pending: '待处理', accepted: '已接受', rejected: '已拒绝', cancelled: '已取消' },
    positionLabels: { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' },
    actingId: ''
  },

  onShow() {
    this.load()
  },

  async load(append = false) {
    const isAppend = append === true
    this.setData({ loading: !isAppend, error: '' })
    try {
      const me = await player.getMe()
      if (!me.loggedIn) {
        this.setData({ loading: false, loggedIn: false, items: [], nextOffset: null })
        return
      }
      const status = this.data.statusOptions[this.data.statusIndex].value
      const result = await player.listMyInvitations({
        status,
        offset: isAppend ? this.data.nextOffset : 0,
        limit: 20
      })
      const items = result.items.map((item) => ({
        ...item,
        positionLabel: this.data.positionLabels[item.position] || item.position,
        statusLabel: this.data.statusLabels[item.status] || item.status,
        statusType: { pending: 'live', accepted: 'win', rejected: 'loss', cancelled: 'done' }[item.status] || 'done',
        createdAtText: formatDateTime(item.createdAt)
      }))
      this.setData({
        loading: false,
        loggedIn: true,
        items: (isAppend ? this.data.items : []).concat(items),
        nextOffset: result.nextOffset
      })
    } catch (error) {
      this.setData({ loading: false, error: error.message || '邀请加载失败' })
    }
  },

  onStatusTap(event) {
    const statusIndex = Number(event.currentTarget.dataset.index)
    if (!this.data.statusOptions[statusIndex] || statusIndex === this.data.statusIndex) return
    this.setData({ statusIndex }, () => this.load(false))
  },

  async respond(event) {
    if (this.data.actingId) return
    const { id, decision } = event.currentTarget.dataset
    this.setData({ actingId: id })
    try {
      await player.respondInvitation({ invitationId: id, decision })
      invitationBadge.invalidate()
      wx.showToast({ title: decision === 'accept' ? '已加入战队' : '已拒绝邀请', icon: 'success' })
      await this.load(false)
    } catch (error) {
      wx.showModal({ title: '操作失败', content: error.message || '请稍后重试', showCancel: false })
    } finally {
      this.setData({ actingId: '' })
    }
  },

  loadMore() {
    if (this.data.nextOffset !== null) this.load(true)
  },

  goMe() {
    wx.switchTab({ url: '/pages/me/me' })
  },

  openTeams() {
    wx.reLaunch({ url: '/pages/teams/teams' })
  }
})
