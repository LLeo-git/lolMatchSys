/**
 * 自定义 tabBar 选中态同步
 * Skyline 下 getTabBar 为异步回调（同步调用拿不到实例），WebView 下为同步返回，
 * 这里两种形式都兼容，统一由各 tab 页 onShow 调用。
 */
function selectTab(page, index) {
  if (!page || typeof page.getTabBar !== 'function') {
    return
  }

  const apply = (tabBar) => {
    if (!tabBar || typeof tabBar.setData !== 'function') {
      return
    }
    const current = tabBar.data && tabBar.data.selected
    if (current !== index) {
      tabBar.setData({ selected: index })
    }
  }

  let sync = null
  try {
    sync = page.getTabBar()
  } catch (err) {
    sync = null
  }
  if (sync) {
    apply(sync)
    return
  }
  page.getTabBar(apply)
}

module.exports = {
  selectTab
}
