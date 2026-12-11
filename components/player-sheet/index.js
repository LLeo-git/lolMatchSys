const { fetchPlayerSheet } = require('../../services/player-detail')
const view = require('../../utils/player-view')

// 拍卖页用的轻量选手档案：只展示公开战绩，不含身价、起拍价、报价等拍卖信息。
// 数据走 services/player-detail 的模块级缓存，同一选手重复打开不会重复请求。
Component({
  options: { addGlobalClass: true },
  properties: {
    playerId: { type: String, value: '' },
    limit: { type: Number, value: 10 }
  },
  data: {
    loading: true,
    error: '',
    profile: null,
    avatarUrl: '',
    avatarText: '选',
    primaryPositionLabel: '未设置位置',
    primaryPositionIcon: '',
    tournamentCount: 0,
    summary: {
      games: 0,
      wins: 0,
      losses: 0,
      recordText: '0 胜 / 0 负',
      winRateText: '—',
      kdaText: '—',
      kdaParts: []
    },
    segments: [],
    grid: [],
    radarDims: [],
    radarImage: '',
    radarNote: null,
    radarCaption: '',
    pool: [],
    poolCaption: '',
    rows: [],
    total: 0,
    expanded: {}
  },
  observers: {
    playerId(next) {
      if (next) this.load()
    }
  },
  lifetimes: {
    attached() {
      if (typeof wx.onThemeChange === 'function') {
        this.handleThemeChange = () => this.rebuildRadar()
        wx.onThemeChange(this.handleThemeChange)
      }
      if (this.data.playerId) this.load()
    },
    detached() {
      if (this.handleThemeChange && typeof wx.offThemeChange === 'function') {
        wx.offThemeChange(this.handleThemeChange)
      }
      // 组件销毁后丢弃在途响应，避免 setData 到已卸载的实例
      this.requestSerial = (this.requestSerial || 0) + 1
    }
  },
  methods: {
    async load() {
      const playerId = this.data.playerId
      if (!playerId) {
        this.setData({ loading: false, error: '缺少选手参数' })
        return
      }
      const serial = (this.requestSerial = (this.requestSerial || 0) + 1)
      this.setData({ loading: true, error: '' })
      try {
        const sheet = await fetchPlayerSheet(playerId, this.data.limit)
        if (serial !== this.requestSerial) return
        this.setData({ loading: false, ...sheet, expanded: {} })
      } catch (error) {
        if (serial !== this.requestSerial) return
        this.setData({ loading: false, error: error.message || '选手数据加载失败' })
      }
    },

    retry() {
      this.load()
    },

    // 主题切换时雷达要重画：SVG 里的颜色是画的时候定死的
    rebuildRadar() {
      if (!this.data.radarDims.length) return
      this.setData({ radarImage: view.buildRadarImage(this.data.radarDims) })
    },

    toggleRow(event) {
      const id = event.currentTarget.dataset.id
      if (!id) return
      this.setData({ [`expanded.${id}`]: !this.data.expanded[id] })
    },

    copyGameId() {
      const gameId = this.data.profile && this.data.profile.gameId
      if (!gameId) return
      wx.setClipboardData({ data: gameId })
    },

    handleChampionError(event) {
      const id = event.currentTarget.dataset.id
      const row = this.data.rows.find((item) => item.gameId === id)
      if (!row || !row.championId) return
      const remote = view.remoteChampionIcon(row.championId, row.gameVersion)
      const next = remote && row.championIcon !== remote ? remote : ''
      this.setData({
        rows: this.data.rows.map((item) => (item.gameId === id ? { ...item, championIcon: next } : item))
      })
    },

    handleItemError(event) {
      const id = event.currentTarget.dataset.id
      const key = event.currentTarget.dataset.key
      if (!id || !key) return
      this.setData({
        rows: this.data.rows.map((item) => (item.gameId === id
          ? { ...item, itemIcons: item.itemIcons.filter((gear) => gear.key !== key) }
          : item))
      })
    }
  }
})
