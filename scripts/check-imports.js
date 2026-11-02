/**
 * 导入体检：找出声明后未使用的 require（ESLint 未安装时的轻量替代）
 * 用法：node scripts/check-imports.js
 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const SKIP = ['node_modules', 'scripts']
const issues = []

function walk(dir) {
  fs.readdirSync(dir).forEach((name) => {
    if (SKIP.indexOf(name) >= 0) {
      return
    }
    const full = path.join(dir, name)
    const stat = fs.statSync(full)
    if (stat.isDirectory()) {
      walk(full)
      return
    }
    if (!name.endsWith('.js')) {
      return
    }
    inspect(full)
  })
}

function inspect(file) {
  const source = fs.readFileSync(file, 'utf8')
  const label = path.relative(root, file)
  const re = /const\s+(\{[^}]+\}|[A-Za-z_$][\w$]*)\s*=\s*require\(/g
  let match = re.exec(source)
  while (match) {
    const names = match[1]
      .replace(/[{}]/g, '')
      .split(',')
      .map((item) => item.trim().split(':').pop().trim())
      .filter(Boolean)
    names.forEach((name) => {
      const rest = source.slice(0, match.index) + source.slice(match.index + match[0].length)
      const used = new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(rest)
      if (!used) {
        issues.push(`${label} 未使用导入 ${name}`)
      }
    })
    match = re.exec(source)
  }
}

walk(root)

if (issues.length) {
  console.log(`[check-imports] ${issues.length} 处：`)
  issues.forEach((item) => console.log(` - ${item}`))
  process.exitCode = 1
} else {
  console.log('[check-imports] 全部 require 均被使用')
}
