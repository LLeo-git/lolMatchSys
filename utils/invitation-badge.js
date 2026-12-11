// 待处理战队邀请的红点：在自定义 tabBar 的「我的」上提示，首页据此显示提醒条。
// 5 个 tab 页各有一份 tabBar 实例，所以每个 tab 页 onShow 时都要同步一次；
// 接口结果缓存 30 秒，频繁切 tab 不会反复请求。

const CACHE_MS = 30 * 1000

let cachedCount = 0
let cachedAt = 0
let inflight = null

function fetchCount() {
  // 延迟 require：utils 被页面引用时不必提前加载 services
  const player = require('../services/player')
  return player.listMyInvitations({ status: 'pending', limit: 50 })
    .then((result) => (result && Array.isArray(result.items) ? result.items.length : 0))
}

function refresh(force) {
  if (!force && cachedAt && Date.now() - cachedAt < CACHE_MS) return Promise.resolve(cachedCount)
  if (inflight) return inflight
  inflight = fetchCount()
    .then((count) => {
      cachedCount = count
      cachedAt = Date.now()
      return count
    })
    // 红点只是提示，拉取失败时沿用上一次的结果，不打扰用户
    .catch(() => cachedCount)
    .finally(() => {
      inflight = null
    })
  return inflight
}

function apply(page, count) {
  const tabBar = page && page.getTabBar && page.getTabBar()
  if (tabBar) tabBar.setData({ meDot: count > 0 })
}

// tab 页 onShow 调用：先用缓存立刻画上，再按需刷新；返回待处理邀请数
function sync(page) {
  apply(page, cachedCount)
  return refresh(false).then((count) => {
    apply(page, count)
    return count
  })
}

// 接受、拒绝邀请等操作之后调用，下次 sync 会重新拉取
function invalidate() {
  cachedAt = 0
}

module.exports = { invalidate, refresh, sync }
