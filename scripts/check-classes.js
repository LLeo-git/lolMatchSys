/**
 * 样式类覆盖检查：找出 WXML 里引用、但对应 WXSS 中没有定义的 class。
 * 用于样式整体重构后确认没有元素「掉样式」。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'cloudfunctions') continue
    const fp = path.join(dir, name)
    const st = fs.statSync(fp)
    if (st.isDirectory()) walk(fp, out)
    else out.push(fp)
  }
  return out
}

const files = walk(ROOT)
const wxssCache = new Map()

function classesOf(wxssPath) {
  if (wxssCache.has(wxssPath)) return wxssCache.get(wxssPath)
  const set = new Set()
  if (!fs.existsSync(wxssPath)) {
    wxssCache.set(wxssPath, set)
    return set
  }
  const text = fs.readFileSync(wxssPath, 'utf8')
  for (const m of text.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) set.add(m[1])
  wxssCache.set(wxssPath, set)
  return set
}

const globalClasses = classesOf(path.join(ROOT, 'app.wxss'))
const problems = []

// 由 weui 官方模板渲染、样式不从本地 wxss 取的类
const WHITELIST = new Set([
  'ios',
  'weui-navigation-bar__button',
  'weui-navigation-bar__buttons',
  'weui-navigation-bar__buttons_goback',
  'weui-navigation-bar__buttons_home',
  'weui-navigation-bar__btn_home',
  'weui-navigation-bar__btn_home_wrapper'
])

// BEM 修饰符继承基类样式，允许 xx--yy 在 xx 已定义时通过
function resolved(cls, usable) {
  if (usable.has(cls) || WHITELIST.has(cls)) return true
  const i = cls.indexOf('--')
  if (i > 0 && usable.has(cls.slice(0, i))) return true
  return false
}

for (const fp of files) {
  if (!fp.endsWith('.wxml')) continue
  const rel = path.relative(ROOT, fp).replace(/\\/g, '/')
  const ownWxss = fp.replace(/\.wxml$/, '.wxss')
  const usable = new Set([...globalClasses, ...classesOf(ownWxss)])

  const text = fs.readFileSync(fp, 'utf8')
  const used = new Set()
  for (const m of text.matchAll(/\bclass="([^"]*)"/g)) {
    // 只取表达式里的字符串字面量，跳过 {{ }} 结构本身
    const raw = m[1].replace(/\{\{[\s\S]*?\}\}/g, (seg) => {
      const lits = [...seg.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] || x[2] || '')
      return ' ' + lits.join(' ') + ' '
    })
    for (const token of raw.split(/\s+/)) {
      if (!token || token.includes('{') || token.includes('}')) continue
      used.add(token)
    }
  }
  for (const m of text.matchAll(/\bhover-class="([^"]*)"/g)) {
    if (m[1] && !m[1].includes('{')) used.add(m[1])
  }

  const missing = [...used].filter((c) => !resolved(c, usable)).sort()
  if (missing.length) problems.push(`${rel} -> ${missing.join(', ')}`)
}

if (!problems.length) {
  console.log('[check-classes] 所有 WXML 引用的 class 均有对应样式')
} else {
  console.log('[check-classes] 以下 class 在 WXSS 中找不到定义：')
  for (const p of problems) console.log('  ' + p)
  process.exitCode = 1
}
