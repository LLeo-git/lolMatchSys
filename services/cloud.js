/**
 * 云调用封装：统一超时、错误文案与返回解包
 * 云函数返回约定：{ ok: true, data } / { ok: false, code, message }
 */
const config = require('../config/index')

const FRIENDLY_ERROR = '香火未通，请稍后再试'

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) {
        return
      }
      settled = true
      reject(new Error('网络似乎不稳，请稍后再试'))
    }, ms || config.cloudTimeout)

    promise.then(
      (value) => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        reject(err)
      }
    )
  })
}

/**
 * 调用云函数并解包 data
 * @param {string} name 云函数名
 * @param {object} data 入参
 */
function call(name, data) {
  if (!wx.cloud) {
    return Promise.reject(new Error('当前基础库不支持云开发'))
  }
  const task = new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name,
      data: data || {},
      config: { env: config.cloudEnv },
      success: (res) => resolve(res && res.result),
      fail: (err) => {
        console.error('[cloud] call failed', name, err)
        reject(new Error(FRIENDLY_ERROR))
      }
    })
  })

  return withTimeout(task).then((result) => {
    if (!result) {
      throw new Error(FRIENDLY_ERROR)
    }
    if (result.ok === false) {
      throw new Error(result.message || FRIENDLY_ERROR)
    }
    return result.data
  })
}

function db() {
  if (!wx.cloud) {
    throw new Error('当前基础库不支持云开发')
  }
  return wx.cloud.database()
}

function uploadFile(options) {
  if (!wx.cloud) {
    return Promise.reject(new Error('当前基础库不支持云开发'))
  }
  const task = new Promise((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath: options.cloudPath,
      filePath: options.filePath,
      success: resolve,
      fail: (err) => {
        console.error('[cloud] upload failed', err)
        reject(new Error('图片上传失败，请重试'))
      }
    })
  })
  return withTimeout(task, 20000)
}

function deleteFiles(fileList) {
  if (!wx.cloud || !fileList || !fileList.length) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    wx.cloud.deleteFile({
      fileList,
      success: resolve,
      fail: () => resolve()
    })
  })
}

module.exports = {
  call,
  db,
  uploadFile,
  deleteFiles,
  FRIENDLY_ERROR
}
