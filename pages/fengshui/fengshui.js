/**
 * 房屋风水占位页：无网络请求，仅静态展示与预告
 */
const storage = require('../../utils/storage')
const tabbar = require('../../utils/tabbar')

const PREVIEWS = [
  { key: 'grid', title: '门户九宫格', desc: '把户型划成九宫，看看气口在哪' },
  { key: 'compass', title: '坐向罗盘', desc: '量一下朝向，先把方向记下来' },
  { key: 'layout', title: '分区小建议', desc: '一格一格说，怎么摆更舒服' }
]

Page({
  data: {
    previews: PREVIEWS,
    ticks: [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330],
    reduceMotion: false
  },

  onLoad() {
    const prefs = storage.getPrefs()
    this.setData({ reduceMotion: !!prefs.reduceMotion })
  },

  onShow() {
    tabbar.selectTab(this, 3)
  },

  onPreview() {
    wx.showToast({ title: '还在画图，再等等我', icon: 'none' })
  }
})
