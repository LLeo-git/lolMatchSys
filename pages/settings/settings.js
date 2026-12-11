const player = require('../../services/player')
const invitationBadge = require('../../utils/invitation-badge')
const { getAvatarUrls } = require('../../services/avatar')
const { POSITIONS, RANK_TIERS, DIVISIONS } = require('../../utils/options')
const { hasAccepted } = require('../../utils/agreement')

const OPTIONAL_POSITIONS = [{ value: '', label: '暂不设置' }, ...POSITIONS]
const OPTIONAL_TIERS = [{ value: '', label: '暂不设置', hasDivisions: false }, ...RANK_TIERS]

function chooseAvatarImage() {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: resolve,
      fail: reject
    })
  })
}

function uploadAvatar(cloudPath, filePath) {
  return new Promise((resolve, reject) => {
    wx.cloud.uploadFile({ cloudPath, filePath, success: resolve, fail: reject })
  })
}

function confirmModal(title, content, confirmText = '确定') {
  return new Promise((resolve) => {
    wx.showModal({
      title,
      content,
      confirmText,
      success: (result) => resolve(result.confirm)
    })
  })
}

Page({
  data: {
    loading: true,
    error: '',
    loggedIn: false,
    saving: false,
    playerId: '',
    avatarFileId: '',
    avatarUrl: '',
    avatarText: '选',
    avatarUploading: false,
    form: { nickname: '', gameId: '', primaryPosition: '', secondaryPosition: '' },
    positionOptions: OPTIONAL_POSITIONS,
    primaryIndex: 0,
    secondaryIndex: 0,
    tierOptions: OPTIONAL_TIERS,
    divisionOptions: DIVISIONS,
    currentTierIndex: 0,
    currentDivisionIndex: 0,
    currentLp: 0,
    highestTierIndex: 0,
    highestDivisionIndex: 0,
    highestLp: 0,
    forRegistration: false,
    rankExpanded: false
  },

  // 只在进入页面时加载：选头像会触发 onHide/onShow，
  // 如果在 onShow 里重新拉资料，用户已输入但未保存的内容会被覆盖
  onLoad(options) {
    this.setData({ forRegistration: Boolean(options && options.tournamentId) })
    this.loadMe()
  },

  async loadMe() {
    this.setData({ loading: true, error: '' })
    try {
      const result = await player.getMe()
      this.applySession(result)
      this.setData({ loading: false })
    } catch (error) {
      this.setData({ loading: false, error: error.message || '资料加载失败' })
    }
  },

  applySession(result) {
    const profile = result.profile || {}
    const form = {
      nickname: profile.nickname || '',
      gameId: profile.gameId || '',
      primaryPosition: profile.primaryPosition || '',
      secondaryPosition: profile.secondaryPosition || ''
    }
    const current = profile.currentRank || {}
    const highest = profile.highestRank || {}
    const avatarFileId = profile.avatarFileId || ''
    const avatarChanged = avatarFileId !== this.data.avatarFileId
    this.setData({
      loggedIn: result.loggedIn,
      playerId: profile.id || '',
      avatarFileId,
      avatarText: (profile.nickname || '选').trim().charAt(0) || '选',
      ...(avatarChanged ? { avatarUrl: '' } : {}),
      form,
      primaryIndex: Math.max(0, OPTIONAL_POSITIONS.findIndex((item) => item.value === form.primaryPosition)),
      secondaryIndex: Math.max(0, OPTIONAL_POSITIONS.findIndex((item) => item.value === form.secondaryPosition)),
      currentTierIndex: Math.max(0, OPTIONAL_TIERS.findIndex((item) => item.value === (current.tier || ''))),
      currentDivisionIndex: Math.max(0, DIVISIONS.findIndex((item) => item.value === (current.division || 'IV'))),
      currentLp: current.lp || 0,
      highestTierIndex: Math.max(0, OPTIONAL_TIERS.findIndex((item) => item.value === (highest.tier || ''))),
      highestDivisionIndex: Math.max(0, DIVISIONS.findIndex((item) => item.value === (highest.division || 'IV'))),
      highestLp: highest.lp || 0,
      // 段位是选填项：没填过就默认收起，已填过则展开方便修改
      rankExpanded: this.data.rankExpanded || Boolean(current.tier || highest.tier)
    })
    if (avatarChanged) this.loadAvatar(avatarFileId)
  },

  async loadAvatar(fileId) {
    if (!fileId) return
    try {
      const urls = await getAvatarUrls([fileId])
      if (this.data.avatarFileId === fileId) this.setData({ avatarUrl: urls[fileId] || '' })
    } catch (error) {
      console.warn('头像加载失败', error)
    }
  },

  async changeAvatar() {
    if (this.data.avatarUploading) return
    try {
      const selection = await chooseAvatarImage()
      const file = selection.tempFiles && selection.tempFiles[0]
      if (!file) throw new Error('未选择图片')
      if (file.size && file.size > 5 * 1024 * 1024) throw new Error('头像图片不能超过 5MB')
      const match = /\.([a-zA-Z0-9]+)$/.exec(file.tempFilePath)
      const extension = (match ? match[1] : 'jpg').toLowerCase()
      if (!['jpg', 'jpeg', 'png', 'webp'].includes(extension)) {
        throw new Error('请选择 JPG、PNG 或 WebP 图片')
      }
      const previousFileId = this.data.avatarFileId
      this.setData({ avatarUploading: true })
      const cloudPath = `player-avatars/${this.data.playerId}/${Date.now()}.${extension}`
      const upload = await uploadAvatar(cloudPath, file.tempFilePath)
      const profile = await player.updateMyAvatar(upload.fileID)
      this.applySession({ loggedIn: true, profile })
      if (profile.avatarPending) {
        // 新头像进入内容安全审核，审核通过前对外仍展示原头像；旧文件由云函数在审核通过后清理
        wx.showToast({ title: '头像已提交审核', icon: 'none' })
        return
      }
      if (previousFileId && previousFileId !== upload.fileID) {
        wx.cloud.deleteFile({
          fileList: [previousFileId],
          fail: (error) => console.warn('旧头像清理失败', error)
        })
      }
      wx.showToast({ title: '头像已更新', icon: 'success' })
    } catch (error) {
      if (String(error.errMsg || '').includes('cancel')) return
      wx.showModal({ title: '头像更新失败', content: error.message || '请稍后重试', showCancel: false })
    } finally {
      this.setData({ avatarUploading: false })
    }
  },

  async handleLogin() {
    if (!hasAccepted()) {
      wx.showToast({ title: '请先阅读并同意协议', icon: 'none' })
      return
    }
    try {
      const result = await player.login()
      this.applySession(result)
    } catch (error) {
      wx.showToast({ title: error.message || '登录失败', icon: 'none' })
    }
  },

  handleLogout() {
    wx.showModal({
      title: '退出登录',
      content: '仅退出本系统账号视图，不会注销微信或删除历史数据。',
      success: async (modal) => {
        if (!modal.confirm) return
        try {
          await player.logout()
          this.setData({ loggedIn: false })
          invitationBadge.invalidate()
        } catch (error) {
          wx.showToast({ title: error.message || '退出失败', icon: 'none' })
        }
      }
    })
  },

  handleDeactivate() {
    wx.showModal({
      title: '注销账号',
      content: '注销后昵称、头像、游戏 ID、段位等个人资料会被清除并匿名化，历史比赛记录保留为匿名统计；同一微信再次登录会得到一份空白资料。确认注销？',
      confirmText: '确认注销',
      success: async (modal) => {
        if (!modal.confirm) return
        try {
          await player.deactivateAccount()
          this.setData({ loggedIn: false })
          invitationBadge.invalidate()
          wx.showToast({ title: '账号已注销', icon: 'success' })
        } catch (error) {
          wx.showModal({ title: '暂时无法注销', content: error.message || '请稍后重试', showCancel: false })
        }
      }
    })
  },

  onInput(event) {
    this.setData({ [`form.${event.currentTarget.dataset.field}`]: event.detail.value })
  },

  onPositionTap(event) {
    const kind = event.currentTarget.dataset.kind
    const index = Number(event.currentTarget.dataset.index)
    if (!['primary', 'secondary'].includes(kind) || !OPTIONAL_POSITIONS[index]) return
    this.setData({
      [`${kind}Index`]: index,
      [`form.${kind === 'primary' ? 'primaryPosition' : 'secondaryPosition'}`]: OPTIONAL_POSITIONS[index].value
    })
  },

  toggleRank() {
    this.setData({ rankExpanded: !this.data.rankExpanded })
  },

  onTierChange(event) {
    this.setData({ [`${event.currentTarget.dataset.kind}TierIndex`]: Number(event.detail.value) })
  },

  onDivisionChange(event) {
    this.setData({ [`${event.currentTarget.dataset.kind}DivisionIndex`]: Number(event.detail.value) })
  },

  onLpInput(event) {
    this.setData({ [`${event.currentTarget.dataset.kind}Lp`]: Number(event.detail.value) })
  },

  buildRank(kind) {
    const tier = OPTIONAL_TIERS[this.data[`${kind}TierIndex`]]
    if (!tier.value) return null
    if (tier.hasDivisions) {
      return { tier: tier.value, division: DIVISIONS[this.data[`${kind}DivisionIndex`]].value, lp: null }
    }
    return { tier: tier.value, division: null, lp: this.data[`${kind}Lp`] }
  },

  async persistProfile() {
    const profile = await player.updateMyProfile({
      ...this.data.form,
      currentRank: this.buildRank('current'),
      highestRank: this.buildRank('highest')
    })
    this.applySession({ loggedIn: true, profile })
    wx.showToast({ title: this.data.forRegistration ? '已保存，返回报名' : '资料已保存', icon: 'success', duration: 1200 })
    setTimeout(() => {
      const pages = getCurrentPages()
      if (pages.length > 1) wx.navigateBack()
      else wx.switchTab({ url: '/pages/me/me' })
    }, 800)
  },

  async saveProfile() {
    if (this.data.saving) return
    // 从报名流程进来时，游戏 ID 和主位置是报名的硬性条件，缺了就不放行
    if (this.data.forRegistration) {
      if (!this.data.form.gameId.trim()) {
        wx.showToast({ title: '报名需要填写游戏 ID', icon: 'none' })
        return
      }
      if (!this.data.form.primaryPosition) {
        wx.showToast({ title: '报名需要选择主位置', icon: 'none' })
        return
      }
    }
    this.setData({ saving: true })
    try {
      const gameId = this.data.form.gameId.trim()
      const preview = gameId ? await player.previewGameIdentityClaim(gameId) : { type: 'none' }
      if (preview.type === 'occupied') {
        wx.showModal({ title: '暂时无法绑定', content: '该召唤师 ID 已绑定其他账号，如有异议请联系管理员。', showCancel: false })
        return
      }
      if (preview.type === 'managed') {
        if (!preview.canRequest) {
          wx.showModal({ title: '暂不能申请绑定', content: '当前账号与代建资料存在重复报名、阵容、拍卖记录或其他游戏 ID，请联系管理员处理。', showCancel: false })
          return
        }
        const counts = preview.counts
        const confirmed = await confirmModal(
          '发现该召唤师 ID 已有比赛资料',
          `当前记录包含 ${counts.registrations} 次赛事报名、${counts.gameParticipants} 条出场记录。绑定后，这些记录将归入你的账号。为防止冒领，提交后需要管理员确认。`,
          '申请绑定'
        )
        if (!confirmed) return
        const result = await player.requestGameIdentityClaim(gameId)
        if (result.status === 'approved') {
          await this.loadMe()
          wx.showToast({ title: '资料已完成绑定', icon: 'success' })
        } else {
          wx.showModal({ title: '申请已提交', content: '管理员审核通过后，代建资料中的报名、阵容和出场记录将合并到你的账号。', showCancel: false })
        }
        return
      }
      await this.persistProfile()
    } catch (error) {
      wx.showModal({ title: '保存失败', content: error.message || '请检查资料', showCancel: false })
    } finally {
      this.setData({ saving: false })
    }
  }
})
