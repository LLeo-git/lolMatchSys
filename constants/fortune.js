/**
 * 每日运程参数与签档定义
 * 五档权重合计 100，云端 drawFortune 使用同一份定义（数值需保持一致）
 */
const LEVELS = [
  {
    key: 'shangshang',
    name: '上上签',
    weight: 8,
    color: '#9C6820',
    tone: 'gold',
    summary: '诸事顺遂，宜乘势而为'
  },
  {
    key: 'shang',
    name: '上签',
    weight: 22,
    color: '#C2472F',
    tone: 'red',
    summary: '稳步向好，付出可见'
  },
  {
    key: 'zhong',
    name: '中签',
    weight: 40,
    color: '#1F7E74',
    tone: 'cyan',
    summary: '平常之中，自有转机'
  },
  {
    key: 'xia',
    name: '下签',
    weight: 22,
    color: '#7C63CC',
    tone: 'violet',
    summary: '略有阻滞，宜缓不宜急'
  },
  {
    key: 'xiaxia',
    name: '下下签',
    weight: 8,
    color: '#6B6274',
    tone: 'ink',
    summary: '守静待时，勿争勿躁'
  }
]

const LEVEL_MAP = LEVELS.reduce((acc, item) => {
  acc[item.key] = item
  return acc
}, {})

module.exports = {
  LEVELS,
  LEVEL_MAP,
  // 摇一摇判定
  SHAKE_THRESHOLD: 2.2,
  SHAKE_FRAMES: 2,
  SHAKE_COOLDOWN_MS: 1200,
  SHAKE_BURST: 5,
  SHAKE_BURST_COOLDOWN_MS: 3000,
  // 抽签动画时长（可跳过）
  DRAW_ANIM_MS: 2200,
  // 灵敏度档位（P1 设置项）
  SENSITIVITY: {
    low: 2.8,
    normal: 2.2,
    high: 1.7
  }
}
