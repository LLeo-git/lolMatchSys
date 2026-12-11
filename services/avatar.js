function requestAvatarUrls(fileIds) {
  return new Promise((resolve, reject) => {
    wx.cloud.getTempFileURL({
      fileList: fileIds.map((fileID) => ({ fileID, maxAge: 3600 })),
      success: (result) => {
        const urls = {}
        for (const item of result.fileList || []) {
          if (item.fileID && item.tempFileURL) urls[item.fileID] = item.tempFileURL
        }
        resolve(urls)
      },
      fail: reject
    })
  })
}

async function getAvatarUrls(fileIds) {
  const ids = [...new Set(fileIds.filter(Boolean))]
  const urls = {}
  for (let offset = 0; offset < ids.length; offset += 50) {
    Object.assign(urls, await requestAvatarUrls(ids.slice(offset, offset + 50)))
  }
  return urls
}

module.exports = { getAvatarUrls }
