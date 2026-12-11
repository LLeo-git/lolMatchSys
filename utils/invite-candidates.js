// 队长邀请选手：按位置筛选 + 关键字搜索的候选列表。
// 纯函数，不依赖 wx，方便单独测试。

function normalize(value) {
  return String(value || '').normalize('NFKC').toLowerCase().trim()
}

// positionRows：战队成员按位置分组（来自 team 页 buildPositionRows），members 为空即空缺
// filter：当前选中的位置；touched 为 false 时自动选“第一个有候选人的空缺位置”
function buildInviteView({ candidates = [], positionRows = [], filter = '', search = '', touched = false }) {
  const countOf = (position) => candidates.filter((candidate) => candidate.position === position).length
  const filters = [
    { value: '', label: '全部', count: candidates.length, vacant: false },
    ...positionRows.map((row) => ({
      value: row.value,
      label: row.label,
      count: countOf(row.value),
      vacant: !(row.members && row.members.length)
    }))
  ]

  let activeFilter = filters.some((item) => item.value === filter) ? filter : ''
  if (!touched) {
    const vacantWithCandidates = filters.find((item) => item.value && item.vacant && item.count > 0)
    activeFilter = vacantWithCandidates ? vacantWithCandidates.value : ''
  }

  const keyword = normalize(search)
  const visible = candidates.filter((candidate) => {
    if (activeFilter && candidate.position !== activeFilter) return false
    if (!keyword) return true
    return normalize(candidate.gameId).includes(keyword) || normalize(candidate.nickname).includes(keyword)
  })

  return { filters, filter: activeFilter, visible }
}

module.exports = { buildInviteView }
