function call(name, action, data = {}) {
  return new Promise((resolve, reject) => {
    wx.cloud.callFunction({
      name,
      data: { action, data },
      success: (response) => {
        const result = response.result
        if (!result || typeof result !== 'object') {
          reject(new Error('云函数返回格式无效'))
          return
        }
        if (result.ok) {
          resolve(result.data)
          return
        }
        const error = new Error(result.message || '操作失败')
        error.code = result.code || 'UNKNOWN_ERROR'
        reject(error)
      },
      fail: (reason) => {
        const error = new Error('云服务暂时不可用，请稍后重试')
        error.cause = reason
        reject(error)
      }
    })
  })
}

module.exports = { call }
