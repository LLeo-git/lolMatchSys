/**
 * 音效管理：全局单例 InnerAudioContext，避免重复实例与「音频未释放」告警
 * P0 仅接入上香完成音，资源缺失时静默降级（不影响主流程）。
 */
const storage = require('./storage')

let ctx = null
let currentSrc = ''

function ensureCtx() {
  if (ctx || !wx.createInnerAudioContext) {
    return ctx
  }
  ctx = wx.createInnerAudioContext()
  ctx.obeyMuteSwitch = false
  ctx.onError((err) => {
    console.warn('[audio] play failed', currentSrc, err)
  })
  return ctx
}

function play(src) {
  const prefs = storage.getPrefs()
  if (!prefs.soundOn) {
    return
  }
  const audio = ensureCtx()
  if (!audio) {
    return
  }
  try {
    if (currentSrc !== src) {
      audio.src = src
      currentSrc = src
    }
    audio.stop()
    audio.seek(0)
    audio.play()
  } catch (err) {
    console.warn('[audio] error', err)
  }
}

function pause() {
  if (ctx) {
    try {
      ctx.pause()
    } catch (err) {
      console.warn('[audio] pause error', err)
    }
  }
}

function destroy() {
  if (ctx) {
    try {
      ctx.destroy()
    } catch (err) {
      console.warn('[audio] destroy error', err)
    }
    ctx = null
    currentSrc = ''
  }
}

/**
 * 轻震动（受「减少动效」影响）
 * @param {'light'|'medium'|'heavy'} type
 */
function vibrate(type) {
  const prefs = storage.getPrefs()
  if (prefs.reduceMotion) {
    return
  }
  try {
    wx.vibrateShort({ type: type || 'light' })
  } catch (err) {
    console.warn('[vibrate] error', err)
  }
}

module.exports = {
  play,
  pause,
  destroy,
  vibrate
}
