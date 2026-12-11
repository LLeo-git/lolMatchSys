const STORAGE_KEY = 'agreementAccepted'
// 协议文本有实质改动时把版本号 +1，老用户会被重新要求确认
const VERSION = 1

function readState() {
  try {
    const value = wx.getStorageSync(STORAGE_KEY)
    if (value && typeof value === 'object') return value
  } catch (error) {
    console.warn('读取协议同意状态失败', error)
  }
  return null
}

function hasAccepted() {
  const state = readState()
  return Boolean(state && state.version === VERSION)
}

function accept() {
  try {
    wx.setStorageSync(STORAGE_KEY, { version: VERSION, acceptedAt: Date.now() })
  } catch (error) {
    console.warn('记录协议同意状态失败', error)
  }
}

module.exports = { STORAGE_KEY, VERSION, accept, hasAccepted }
