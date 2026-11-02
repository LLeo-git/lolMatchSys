/**
 * 小六壬六神文案（客户端兜底版本，与云端 divination_texts 同结构）
 * 措辞约束：只用「倾向 / 意象 / 宜 / 忌 / 提示」，不做任何承诺性表述。
 */
const GONGS = [
  {
    key: 'daan',
    name: '大安',
    element: '木',
    direction: '东方',
    level: 'auspicious',
    image: '安居守正，事缓则圆',
    verdict: '平稳守成，宜静不宜急',
    levels: {
      start: '开局稳当，根基未动。此时不必抢进，先把手上之事理顺，反而走得更快。',
      middle: '中段少有大波，按部就班即可。若遇反复，多因节奏太急，放慢半步自然通达。',
      end: '收尾平顺，宜守成不宜扩张。已成之事细细收束，比另起新局更有价值。'
    },
    domains: {
      career: '位置安稳，宜做深现有之事。主动争取的机会未到，先把手艺磨稳。',
      love: '关系平稳少波折，陪伴胜过试探。慢慢累积信任，比一次表白更有效。',
      wealth: '正财可取，偏财勿求。以稳健方式打理现有积蓄为上。',
      health: '状态平和，注意久坐与作息。规律作息比进补更实在。'
    },
    advice: ['把今日要做的三件事写下来，先完成再优化', '重要决定留一晚再答，避免仓促', '与家人或同伴吃一顿安静的饭']
  },
  {
    key: 'liulian',
    name: '留连',
    element: '水',
    direction: '北方',
    level: 'neutral',
    image: '事多牵延，往复未决',
    verdict: '迟滞待时，宜疏不宜缠',
    levels: {
      start: '开局即遇拖沓，事情一推再推。不是不成，而是火候未到，急着推动只会更乱。',
      middle: '中段反复最耗心气。宜把事拆小，一件件了结，不被纠缠牵住脚步。',
      end: '收尾略显迟滞，结果往往比预期晚。留一分余地，不必强求当日见分晓。'
    },
    domains: {
      career: '进度受制于流程或他人，宜书面确认节点，减少来回返工。',
      love: '沟通易绕圈，宜直说需求，不必反复揣测对方心思。',
      wealth: '款项有延迟之象，宜留出现金余量，不做短期周转上的冒险。',
      health: '易觉疲乏、思绪黏滞。早睡与散步，比强撑更管用。'
    },
    advice: ['把悬而未决的事写清截止时间', '一次只推进一件，减少并行', '今日先给出一个明确答复，哪怕是否定']
  },
  {
    key: 'suxi',
    name: '速喜',
    element: '火',
    direction: '南方',
    level: 'auspicious',
    image: '喜讯将至，事在速决',
    verdict: '乘势疾进，宜快不宜拖',
    levels: {
      start: '开局即有机可乘，消息与机会来得快。想清底线便可动手，拖久了反被人抢先。',
      middle: '中段势头正盛，宜集中力气打透一处，不必面面俱到。',
      end: '收尾干脆利落，成果可见。趁热把结果说清、把凭据留存。'
    },
    domains: {
      career: '有被看见、被推荐的机会。主动汇报进度，比默默做事更有效。',
      love: '互动升温，适合表达心意。坦率一句，胜过反复铺垫。',
      wealth: '有小额进项或意外便利，宜落袋为安，不宜追高。',
      health: '精神偏亢，注意上火与睡眠。忙里留白十分钟。'
    },
    advice: ['发出那条一直没发的消息', '把成果整理成一页可展示的说明', '势头好时先收一半，不贪全']
  },
  {
    key: 'chikou',
    name: '赤口',
    element: '金',
    direction: '西方',
    level: 'inauspicious',
    image: '言多有失，争执易起',
    verdict: '口舌慎言，宜退不宜争',
    levels: {
      start: '开局易因一句话起波澜。少解释、多留证，比争对错更要紧。',
      middle: '中段是非偏多，容易在小事上较劲。退半步不是认输，是把力气留给正事。',
      end: '收尾仍有口舌余波。口头约定尽量补一句文字确认。'
    },
    domains: {
      career: '协作中易有分歧，先摆事实与数据，避免情绪化表达。',
      love: '易因细节误会，先听完再回应，别在气头上定结论。',
      wealth: '合同与条款需逐字核对，口头承诺不作数。',
      health: '注意咽喉与情绪起伏，少熬夜、少辛辣。'
    },
    advice: ['重要沟通改为文字留痕', '争执时先复述对方观点再回应', '今日少一句评价，多问一个为什么']
  },
  {
    key: 'xiaoji',
    name: '小吉',
    element: '木',
    direction: '东南',
    level: 'auspicious',
    image: '小成可期，和合渐生',
    verdict: '小成可期，宜积不宜弃',
    levels: {
      start: '开局顺而不大，适合做小事、结小缘。积少成多，正是此刻的节奏。',
      middle: '中段助力多在身边，一句提醒、一次搭手就够用，不必四处求人。',
      end: '收尾小有所得，虽不轰烈却实在。记录下来，便是下一次的底气。'
    },
    domains: {
      career: '适合推进协作与打磨细节，成果不一定立刻被看见。',
      love: '相处和睦，适合一起做点小事，比刻意表达更自然。',
      wealth: '有小额收益或省钱之机，适合整理账目。',
      health: '状态尚可，注意饮食规律，避免空腹赶事。'
    },
    advice: ['把一件小事做到位并记下结果', '主动感谢一个帮过你的人', '给自己留一笔小额备用金']
  },
  {
    key: 'kongwang',
    name: '空亡',
    element: '土',
    direction: '中央',
    level: 'inauspicious',
    image: '事落虚空，宜收宜缓',
    verdict: '守静待时，勿逐勿急',
    levels: {
      start: '开局多有落空之感，计划易被打散。先做减法，把不必要的期待放下。',
      middle: '中段信息未必准确，宜再核一遍，别急于下判断。',
      end: '收尾偏虚，结果或与预期有差。留出退路，就不算坏事。'
    },
    domains: {
      career: '推进受阻或方向待确认，宜复盘整理，暂缓投入新资源。',
      love: '容易想多、误读对方。减少试探，把沟通落回具体的事。',
      wealth: '支出易失控或无谓损耗，宜记账、缓下单。',
      health: '易觉心神散、睡眠浅。规律作息，比四处寻方子更实在。'
    },
    advice: ['今日先取消一件不必要的安排', '所有支出记账后隔一天再决定', '把待办清到三项以内，其余明天再说']
  }
]

const GONG_MAP = GONGS.reduce((acc, item) => {
  acc[item.key] = item
  return acc
}, {})

// 三宫位：始 / 中 / 末
const POSITIONS = [
  { key: 'start', name: '初宫', desc: '事之始', label: '始' },
  { key: 'middle', name: '中宫', desc: '事之中', label: '中' },
  { key: 'end', name: '末宫', desc: '事之末 · 主断', label: '末' }
]

const DOMAINS = [
  { key: 'career', name: '事业' },
  { key: 'love', name: '感情' },
  { key: 'wealth', name: '财运' },
  { key: 'health', name: '健康' }
]

const LEVEL_TEXT = {
  auspicious: '偏吉',
  neutral: '平常',
  inauspicious: '宜慎'
}

function gongAt(index) {
  return GONGS[((index % 6) + 6) % 6]
}

/**
 * 三宫级联（与云函数同一套规则）
 * g1 = (n1 - 1) % 6；g2 = (g1 + n2 - 1) % 6；g3 = (g2 + n3 - 1) % 6
 */
function castGongs(n1, n2, n3) {
  const g1 = (((n1 - 1) % 6) + 6) % 6
  const g2 = ((g1 + n2 - 1) % 6 + 6) % 6
  const g3 = ((g2 + n3 - 1) % 6 + 6) % 6
  return [g1, g2, g3]
}

module.exports = {
  GONGS,
  GONG_MAP,
  POSITIONS,
  DOMAINS,
  LEVEL_TEXT,
  gongAt,
  castGongs
}
