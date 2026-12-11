const POSITIONS = [
  { value: 'top', label: '上路' },
  { value: 'jungle', label: '打野' },
  { value: 'mid', label: '中路' },
  { value: 'bot', label: '下路' },
  { value: 'support', label: '辅助' }
]

const RANK_TIERS = [
  { value: 'iron', label: '坚韧黑铁', hasDivisions: true },
  { value: 'bronze', label: '英勇黄铜', hasDivisions: true },
  { value: 'silver', label: '不屈白银', hasDivisions: true },
  { value: 'gold', label: '荣耀黄金', hasDivisions: true },
  { value: 'platinum', label: '华贵铂金', hasDivisions: true },
  { value: 'emerald', label: '流光翡翠', hasDivisions: true },
  { value: 'diamond', label: '璀璨钻石', hasDivisions: true },
  { value: 'master', label: '超凡大师', hasDivisions: false },
  { value: 'grandmaster', label: '傲世宗师', hasDivisions: false },
  { value: 'challenger', label: '最强王者', hasDivisions: false }
]

const DIVISIONS = [
  { value: 'IV', label: 'Ⅳ' },
  { value: 'III', label: 'Ⅲ' },
  { value: 'II', label: 'Ⅱ' },
  { value: 'I', label: 'Ⅰ' }
]

function positionLabel(value) {
  const position = POSITIONS.find((item) => item.value === value)
  return position ? position.label : '未设置'
}

module.exports = { POSITIONS, RANK_TIERS, DIVISIONS, positionLabel }
