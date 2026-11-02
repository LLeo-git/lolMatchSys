/**
 * 卦象结果：三宫路径 + 主断 + 三宫时间轴 + 领域矩阵 + 建议
 * 结果从本地缓存读取（起卦页写入），recordId 仅用于兜底标识。
 */
const liuren = require('../../constants/liuren')
const storage = require('../../utils/storage')

const METHOD_TEXT = {
  time: '时间起卦',
  number: '三数起卦',
  random: '随机起卦'
}

function normalizeGong(item, texts) {
  if (!item) {
    return liuren.GONGS[0]
  }
  if (typeof item === 'string') {
    const base = liuren.GONG_MAP[item] || liuren.GONGS[0]
    // 云端 divination_texts 命中时覆盖文案，未命中继续用本地同版兜底
    const remote = texts && texts[item]
    return remote ? Object.assign({}, base, remote, { key: item }) : base
  }
  if (item.key && liuren.GONG_MAP[item.key]) {
    return Object.assign({}, liuren.GONG_MAP[item.key], item)
  }
  return item
}

Page({
  data: {
    ready: false,
    offline: false,
    recordId: '',
    path: [],
    finalGong: null,
    finalTone: 'gold',
    finalLevelText: '',
    timeline: [],
    domains: [],
    advice: [],
    methodText: '',
    question: '',
    notes: []
  },

  onLoad(options) {
    this.setData({ recordId: (options && options.recordId) || '' })
    const last = storage.get(storage.KEYS.divinationLast, null)
    if (!last || !last.result) {
      wx.showToast({ title: '卦象已散，请重新起卦', icon: 'none' })
      setTimeout(() => wx.navigateBack({ delta: 1 }), 900)
      return
    }
    this.render(last.result)
  },

  render(result) {
    const texts = {}
    ;(Array.isArray(result.texts) ? result.texts : []).forEach((item) => {
      if (item && item.key) {
        texts[item.key] = item
      }
    })
    const gongs = (result.gongs || []).slice(0, 3).map((item) => normalizeGong(item, texts))
    while (gongs.length < 3) {
      gongs.push(liuren.GONGS[0])
    }

    const finalGong = gongs[2]
    const toneMap = { auspicious: 'gold', neutral: 'cyan', inauspicious: 'violet' }
    const timeline = liuren.POSITIONS.map((pos, index) => ({
      key: pos.key,
      label: pos.label,
      name: pos.name,
      desc: pos.desc,
      gongName: gongs[index].name,
      text: gongs[index].levels[pos.key]
    }))

    const domains = liuren.DOMAINS.map((domain) => ({
      key: domain.key,
      name: domain.name,
      text: finalGong.domains[domain.key]
    }))

    const lunar = result.lunar || {}
    const notes = []
    if (lunar.isLeap) {
      notes.push('闰月按本月计')
    }
    if (lunar.crossedDay) {
      notes.push('子时起卦已按次日计')
    }
    if (result.offline) {
      notes.push('离线解读')
    }

    let inputText = METHOD_TEXT[result.method] || '起卦'
    if (result.method === 'number' && result.numbers) {
      inputText += ` · 三数 ${result.numbers.join('-')}`
    } else if (result.method === 'time' && lunar.month) {
      inputText += ` · 农历${lunar.isLeap ? '闰' : ''}${lunar.month}月${lunar.day}日 ${lunar.shichenName || ''}`
    }

    this.setData({
      ready: true,
      offline: Boolean(result.offline),
      finalGong,
      finalTone: toneMap[finalGong.level] || 'gold',
      finalLevelText: liuren.LEVEL_TEXT[finalGong.level] || '平常',
      path: gongs.map((gong, index) => ({
        key: gong.key,
        name: gong.name,
        index,
        final: index === 2
      })),
      timeline,
      domains,
      advice: finalGong.advice || [],
      methodText: inputText,
      question: result.question || '',
      notes
    })
  },

  onAgain() {
    wx.navigateBack({ delta: 1 })
  },

  onSave() {
    wx.showToast({ title: '卦象留档即将开放', icon: 'none' })
  }
})
