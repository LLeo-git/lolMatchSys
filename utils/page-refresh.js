// 页面回到前台时的刷新策略。
// 首次进入完整加载（显示骨架屏）；之后回到页面只做静默刷新，不闪骨架、不重置用户已加载的列表。

// 公开列表（赛程、选手）多久没刷新才在回到页面时静默刷新一次
const LIST_STALE_MS = 2 * 60 * 1000
// 一页列表的条数：用户已经“加载更多”翻过页时，不再用第一页覆盖他的列表
const FIRST_PAGE_SIZE = 20

function isStale(loadedAt, staleMs = LIST_STALE_MS) {
  return !loadedAt || Date.now() - loadedAt > staleMs
}

// 公开列表页回到前台时是否该静默刷新：数据过期，且用户还停留在第一页
function shouldSilentRefreshList(loadedAt, itemCount) {
  return isStale(loadedAt) && itemCount <= FIRST_PAGE_SIZE
}

module.exports = { FIRST_PAGE_SIZE, LIST_STALE_MS, isStale, shouldSilentRefreshList }
