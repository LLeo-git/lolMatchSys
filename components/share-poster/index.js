const W = 750
const M = 48
const HEAD_H = 460
const HEAD_H_PLAYER = 420
const OVERLAP = 60
const CARD_PAD = 40
const TITLE_H = 64
const ROW_H = 68
const MVP_H = 88
const FOOTER_H = 140

const C = {
  canvas: '#EDF0EE',
  surface: '#FFFFFF',
  ink1: '#0F1F1E',
  ink2: '#3A4B49',
  ink3: '#5E7072',
  world: '#102A2A',
  onWorld1: '#F2F6F4',
  onWorld2: '#B9C9C5',
  onWorld3: '#7E918D',
  accent: '#0F766E',
  accentSoft: 'rgba(15, 118, 110, 0.10)',
  gold: '#C89B3C',
  blue: '#2F6FD0',
  red: '#C2453A',
  win: '#1F8A5B',
  line: 'rgba(16, 38, 36, 0.08)'
}

const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif'
const NUM_FONT = '"DIN Alternate", "Bahnschrift", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif'

function font(size, weight, family) {
  return `${weight || 400} ${size}px ${family || FONT}`
}

function roundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

function fillRoundRect(ctx, x, y, width, height, radius, color) {
  roundRect(ctx, x, y, width, height, radius)
  ctx.fillStyle = color
  ctx.fill()
}

function fitText(ctx, text, maxWidth) {
  const value = String(text == null ? '' : text)
  if (ctx.measureText(value).width <= maxWidth) return value
  let result = value
  while (result.length > 1 && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1)
  }
  return `${result}…`
}

function wrapText(ctx, text, maxWidth, maxLines) {
  const value = String(text == null ? '' : text)
  const lines = []
  let line = ''
  for (const char of value) {
    const next = line + char
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line)
      line = char
      if (maxLines && lines.length >= maxLines) return lines
    } else {
      line = next
    }
  }
  if (line && (!maxLines || lines.length < maxLines)) lines.push(line)
  return lines.length ? lines : ['']
}

function text(ctx, value, x, y, options) {
  const config = options || {}
  ctx.font = config.font || font(26)
  ctx.fillStyle = config.color || C.ink1
  ctx.textAlign = config.align || 'left'
  ctx.textBaseline = config.baseline || 'alphabetic'
  ctx.fillText(value, x, y)
}

function drawCrest(ctx, x, y, initial, color) {
  ctx.beginPath()
  ctx.arc(x, y, 30, 0, Math.PI * 2)
  ctx.fillStyle = color
  ctx.fill()
  text(ctx, initial || '', x, y + 2, { font: font(28, 700), color: '#FFFFFF', align: 'center', baseline: 'middle' })
}

function drawBase(ctx, height) {
  ctx.fillStyle = C.canvas
  ctx.fillRect(0, 0, W, height)
  ctx.fillStyle = C.world
  ctx.fillRect(0, 0, W, HEAD_H)
}

function drawFooter(ctx, height) {
  text(ctx, '社区赛事 · 英雄联盟赛务系统', W / 2, height - 84, { font: font(22, 600), color: C.ink3, align: 'center' })
  text(ctx, '微信搜索「社区赛事」查看完整战报', W / 2, height - 46, { font: font(20), color: C.ink3, align: 'center' })
}

function matchHeight(payload) {
  const games = (payload.games || []).slice(0, 5)
  const rows = Math.max(games.length, 1)
  const card = CARD_PAD + TITLE_H + rows * ROW_H + (payload.mvp ? MVP_H : 0) + CARD_PAD
  return HEAD_H - OVERLAP + card + 32 + FOOTER_H
}

function drawMatch(ctx, payload, height) {
  drawBase(ctx, height)

  text(ctx, '赛后战报', M, 88, { font: font(22), color: C.onWorld3 })
  text(ctx, payload.statusText || '', W - M, 88, { font: font(22, 600), color: C.gold, align: 'right' })

  ctx.font = font(40, 700)
  const nameLines = wrapText(ctx, payload.tournamentName || '社区赛事', W - M * 2, 2)
  nameLines.forEach((line, index) => {
    text(ctx, line, M, 158 + index * 54, { font: font(40, 700), color: C.onWorld1 })
  })

  const titleY = 158 + nameLines.length * 54 + 6
  ctx.font = font(24)
  text(ctx, fitText(ctx, `${payload.title || ''} · ${payload.scheduledAtText || ''}`, W - M * 2), M, titleY, {
    font: font(24),
    color: C.onWorld2
  })

  const crestY = HEAD_H - 190
  const nameY = HEAD_H - 112
  const resultY = HEAD_H - 70
  drawCrest(ctx, M + 30, crestY, payload.homeInitial, C.blue)
  drawCrest(ctx, W - M - 30, crestY, payload.awayInitial, C.red)
  ctx.font = font(30, 600)
  text(ctx, fitText(ctx, payload.homeName, 220), M, nameY, { font: font(30, 600), color: C.onWorld1 })
  text(ctx, fitText(ctx, payload.awayName, 220), W - M, nameY, { font: font(30, 600), color: C.onWorld1, align: 'right' })
  text(ctx, payload.homeResult || '', M, resultY, { font: font(22), color: C.onWorld3 })
  text(ctx, payload.awayResult || '', W - M, resultY, { font: font(22), color: C.onWorld3, align: 'right' })
  text(ctx, payload.scoreText || 'VS', W / 2, HEAD_H - 120, {
    font: font(76, 800, NUM_FONT),
    color: C.onWorld1,
    align: 'center'
  })
  text(ctx, '系列赛比分', W / 2, HEAD_H - 72, { font: font(20), color: C.onWorld3, align: 'center' })

  const games = (payload.games || []).slice(0, 5)
  const cardY = HEAD_H - OVERLAP
  const card = CARD_PAD + TITLE_H + Math.max(games.length, 1) * ROW_H + (payload.mvp ? MVP_H : 0) + CARD_PAD
  fillRoundRect(ctx, 32, cardY, W - 64, card, 40, C.surface)
  text(ctx, '对局', 32 + CARD_PAD, cardY + CARD_PAD + 30, { font: font(30, 700), color: C.ink1 })

  if (!games.length) {
    text(ctx, '暂无对局数据', 32 + CARD_PAD, cardY + CARD_PAD + TITLE_H + 44, { font: font(26), color: C.ink3 })
  }

  games.forEach((game, index) => {
    const rowY = cardY + CARD_PAD + TITLE_H + index * ROW_H + 44
    text(ctx, game.title || '', 32 + CARD_PAD, rowY, { font: font(26), color: C.ink2 })
    text(ctx, `${game.resultText || ''} · ${game.metaText || ''}`, W - 32 - CARD_PAD, rowY, {
      font: font(26, 600),
      color: game.winnerSide === 'away' ? C.red : C.blue,
      align: 'right'
    })
    if (index < games.length - 1) {
      ctx.fillStyle = C.line
      ctx.fillRect(32 + CARD_PAD, rowY + 22, W - 64 - CARD_PAD * 2, 1)
    }
  })

  if (payload.mvp) {
    const mvpY = cardY + CARD_PAD + TITLE_H + games.length * ROW_H + 52
    text(ctx, 'MVP', 32 + CARD_PAD, mvpY, { font: font(22, 700), color: C.gold })
    text(ctx, payload.mvp.name || '', 32 + CARD_PAD + 72, mvpY, { font: font(26, 600), color: C.ink1 })
    text(ctx, payload.mvp.kda || '', W - 32 - CARD_PAD, mvpY, { font: font(26), color: C.ink3, align: 'right' })
  }

  drawFooter(ctx, height)
}

function playerHeight(payload) {
  const items = (payload.items || []).slice(0, 3)
  const rows = Math.max(items.length, 1)
  const stats = CARD_PAD + 120 + CARD_PAD
  const recent = CARD_PAD + TITLE_H + rows * ROW_H + CARD_PAD
  return HEAD_H_PLAYER - OVERLAP + stats + 24 + recent + 32 + FOOTER_H
}

function drawPlayer(ctx, payload, height) {
  ctx.fillStyle = C.canvas
  ctx.fillRect(0, 0, W, height)
  ctx.fillStyle = C.world
  ctx.fillRect(0, 0, W, HEAD_H_PLAYER)

  text(ctx, '选手名片', M, 88, { font: font(22), color: C.onWorld3 })
  ctx.font = font(52, 700)
  text(ctx, fitText(ctx, payload.nickname || '未命名选手', W - M * 2), M, 176, { font: font(52, 700), color: C.onWorld1 })
  text(ctx, `${payload.gameId || ''} · ${payload.rankLabel || '未定级'}`, M, 226, { font: font(26), color: C.onWorld2 })

  const pillText = payload.positionLabel || '未设置位置'
  ctx.font = font(22, 600)
  const pillWidth = ctx.measureText(pillText).width + 40
  fillRoundRect(ctx, M, 254, pillWidth, 48, 24, 'rgba(255, 255, 255, 0.12)')
  text(ctx, pillText, M + 20, 286, { font: font(22, 600), color: C.onWorld1 })

  const statsY = HEAD_H_PLAYER - OVERLAP
  const statsH = CARD_PAD + 120 + CARD_PAD
  fillRoundRect(ctx, 32, statsY, W - 64, statsH, 40, C.surface)
  const cells = [
    { label: '出场', value: String(payload.games || 0), color: C.ink1 },
    { label: '胜率', value: payload.winRateText || '—', color: C.gold },
    { label: 'KDA', value: payload.kdaText || '—', color: C.ink1 },
    { label: '战绩', value: payload.recordText || '—', color: C.ink2 }
  ]
  const cellWidth = (W - 64 - CARD_PAD * 2) / cells.length
  cells.forEach((cell, index) => {
    const centerX = 32 + CARD_PAD + cellWidth * index + cellWidth / 2
    text(ctx, cell.label, centerX, statsY + CARD_PAD + 30, { font: font(22), color: C.ink3, align: 'center' })
    ctx.font = font(index === 3 ? 28 : 44, 800, NUM_FONT)
    text(ctx, fitText(ctx, cell.value, cellWidth - 16), centerX, statsY + CARD_PAD + 88, {
      font: font(index === 3 ? 28 : 44, 800, NUM_FONT),
      color: cell.color,
      align: 'center'
    })
  })

  const items = (payload.items || []).slice(0, 3)
  const recentY = statsY + statsH + 24
  const recentH = CARD_PAD + TITLE_H + Math.max(items.length, 1) * ROW_H + CARD_PAD
  fillRoundRect(ctx, 32, recentY, W - 64, recentH, 40, C.surface)
  text(ctx, '近期出场', 32 + CARD_PAD, recentY + CARD_PAD + 30, { font: font(30, 700), color: C.ink1 })

  if (!items.length) {
    text(ctx, '暂无出场记录', 32 + CARD_PAD, recentY + CARD_PAD + TITLE_H + 44, { font: font(26), color: C.ink3 })
  }

  items.forEach((item, index) => {
    const rowY = recentY + CARD_PAD + TITLE_H + index * ROW_H + 44
    ctx.font = font(26, 600)
    text(ctx, fitText(ctx, `${item.champion || '英雄未知'} · ${item.tournamentName || ''}`, 380), 32 + CARD_PAD, rowY, {
      font: font(26, 600),
      color: C.ink1
    })
    text(ctx, `${item.resultText || ''}  ${item.kdaText || ''}`, W - 32 - CARD_PAD, rowY, {
      font: font(26, 600),
      color: item.won === true ? C.win : item.won === false ? C.red : C.ink3,
      align: 'right'
    })
    if (index < items.length - 1) {
      ctx.fillStyle = C.line
      ctx.fillRect(32 + CARD_PAD, rowY + 22, W - 64 - CARD_PAD * 2, 1)
    }
  })

  drawFooter(ctx, height)
}

Component({
  options: { addGlobalClass: true },
  properties: {
    visible: { type: Boolean, value: false },
    payload: { type: Object, value: null }
  },
  data: {
    canvasHeight: 0,
    saving: false
  },
  observers: {
    'visible, payload'(visible, payload) {
      if (!visible || !payload) return
      const height = payload.kind === 'player' ? playerHeight(payload) : matchHeight(payload)
      this.setData({ canvasHeight: height, saving: false })
      setTimeout(() => this.render(payload, height), 40)
    }
  },
  methods: {
    render(payload, height) {
      this.createSelectorQuery()
        .select('#poster')
        .fields({ node: true, size: true })
        .exec((result) => {
          const canvas = result && result[0] && result[0].node
          if (!canvas) return
          canvas.width = W
          canvas.height = height
          const ctx = canvas.getContext('2d')
          if (payload.kind === 'player') drawPlayer(ctx, payload, height)
          else drawMatch(ctx, payload, height)
          this.canvas = canvas
        })
    },

    onSave() {
      if (!this.canvas || this.data.saving) return
      this.setData({ saving: true })
      wx.canvasToTempFilePath({
        canvas: this.canvas,
        success: (res) => {
          wx.saveImageToPhotosAlbum({
            filePath: res.tempFilePath,
            success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
            fail: (error) => {
              const denied = /auth|deny/i.test(error.errMsg || '')
              if (denied) {
                wx.showModal({
                  title: '需要相册权限',
                  content: '请在设置中开启「保存到相册」权限后重试。',
                  showCancel: false
                })
              } else {
                wx.showToast({ title: '保存失败', icon: 'none' })
              }
            },
            complete: () => this.setData({ saving: false })
          })
        },
        fail: () => {
          this.setData({ saving: false })
          wx.showToast({ title: '生成失败', icon: 'none' })
        }
      }, this)
    },

    onClose() {
      this.triggerEvent('close')
    },

    noop() {}
  }
})
