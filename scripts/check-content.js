/**
 * 内容体检：签文与六神文案的结构、字数、唯一性
 * 用法：node scripts/check-content.js
 */
const fs = require('fs')
const path = require('path')
const { SLIPS } = require('../cloudfunctions/drawFortune/slips')

const root = path.resolve(__dirname, '..')
const issues = []
const LEVELS = ['shangshang', 'shang', 'zhong', 'xia', 'xiaxia']
const FIELDS = ['title', 'verse', 'modern', 'advice', 'keyword', 'good', 'bad', 'color', 'direction']

function checkSlips() {
  if (SLIPS.length !== 100) {
    issues.push(`签文总数应为 100，实际 ${SLIPS.length}`)
  }
  const ids = {}
  LEVELS.forEach((level) => {
    const pool = SLIPS.filter((item) => item.level === level)
    if (pool.length !== 20) {
      issues.push(`${level} 档应为 20 条，实际 ${pool.length}`)
    }
    pool.forEach((slip) => {
      const tag = `${level}#${slip.no}`
      if (ids[slip.slipId]) {
        issues.push(`${tag} slipId 重复：${slip.slipId}`)
      }
      ids[slip.slipId] = true
      FIELDS.forEach((field) => {
        const value = slip[field]
        if (value === undefined || value === null || value === '') {
          issues.push(`${tag} 缺少字段 ${field}`)
        }
      })
      if (!Array.isArray(slip.verse) || slip.verse.length !== 4) {
        issues.push(`${tag} 四句不完整`)
      } else {
        slip.verse.forEach((line, index) => {
          if (String(line).length !== 7) {
            issues.push(`${tag} 第 ${index + 1} 句 ${String(line).length} 字：${line}`)
          }
        })
      }
      if (!Array.isArray(slip.good) || slip.good.length !== 2) {
        issues.push(`${tag} 宜应为 2 项`)
      }
      if (!Array.isArray(slip.bad) || slip.bad.length !== 2) {
        issues.push(`${tag} 忌应为 2 项`)
      }
    })
  })
}

function checkTexts() {
  const file = path.join(root, 'cloudfunctions/divination/texts.json')
  const texts = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (texts.length !== 6) {
    issues.push(`六神文案应为 6 条，实际 ${texts.length}`)
  }
  texts.forEach((item) => {
    const tag = `texts.${item.key}`
    if (!item.image || !item.verdict) {
      issues.push(`${tag} 缺少意象或主断`)
    }
    ;['start', 'middle', 'end'].forEach((pos) => {
      if (!item.levels || !item.levels[pos]) {
        issues.push(`${tag} 缺少 ${pos} 段位文案`)
      }
    })
    ;['career', 'love', 'wealth', 'health'].forEach((domain) => {
      if (!item.domains || !item.domains[domain]) {
        issues.push(`${tag} 缺少 ${domain} 领域文案`)
      }
    })
    if (!Array.isArray(item.advice) || item.advice.length !== 3) {
      issues.push(`${tag} 建议应为 3 条`)
    }
  })
}

checkSlips()
checkTexts()

if (issues.length) {
  console.log(`[check-content] ${issues.length} 处问题：`)
  issues.slice(0, 40).forEach((item) => console.log(` - ${item}`))
  process.exitCode = 1
} else {
  console.log('[check-content] 签文 100 条、六神文案 6 条，结构与句式全部合规')
}
