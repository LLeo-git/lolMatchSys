let active = null

function closeAuctionWatch() {
  const current = active
  active = null
  if (!current || !current.watcher) return
  try {
    const result = current.watcher.close()
    if (result && typeof result.catch === 'function') result.catch(() => {})
  } catch (error) {}
}

function startAuctionWatch(sessionId, callbacks) {
  if (active && active.sessionId === sessionId) return active.watcher
  closeAuctionWatch()
  const watcher = wx.cloud.database().collection('auction_live_public').doc(sessionId).watch({
    onChange(snapshot) {
      const document = snapshot && snapshot.docs && snapshot.docs[0]
      if (document && callbacks.onChange) callbacks.onChange(document)
    },
    onError(error) {
      if (active && active.sessionId === sessionId) active = null
      if (callbacks.onError) callbacks.onError(error)
    }
  })
  active = { sessionId, watcher }
  return watcher
}

module.exports = { closeAuctionWatch, startAuctionWatch }
