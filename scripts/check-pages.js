/**
 * 页面自检：
 * 1) 页面 / 组件 js 能被加载，Page / Component 配置完整
 * 2) wxml 中绑定的事件处理函数在 js 中存在
 * 3) wxml 中引用的顶层 data 字段已声明
 * 4) 页面 json 的 usingComponents 路径可解析
 * 用法：node scripts/check-pages.js
 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const issues = []
const warnings = []

global.wx = new Proxy({}, { get: () => () => undefined })

const KEYWORDS = new Set(['true', 'false', 'null', 'undefined', 'typeof', 'in', 'instanceof'])

// 小程序内置的带连字符标签，不需要在 usingComponents 中声明
const BUILTIN_TAGS = new Set([
  'scroll-view',
  'swiper-item',
  'movable-area',
  'movable-view',
  'cover-view',
  'cover-image',
  'picker-view',
  'picker-view-column',
  'checkbox-group',
  'radio-group',
  'rich-text',
  'page-meta',
  'page-container',
  'match-media',
  'share-element',
  'root-portal',
  'grid-view',
  'list-view',
  'sticky-header',
  'sticky-section',
  'keyboard-accessory',
  'web-view',
  'ad-custom',
  'official-account',
  'open-data',
  'live-player',
  'live-pusher',
  'channel-live',
  'channel-video',
  'voip-room'
])

function loadConfig(jsPath) {
  let captured = null
  global.Page = (cfg) => {
    captured = cfg
  }
  global.Component = (cfg) => {
    captured = cfg
  }
  delete require.cache[require.resolve(jsPath)]
  require(jsPath)
  return captured
}

function tokensOf(expr) {
  const cleaned = expr.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""')
  const list = []
  const re = /(\.?)([A-Za-z_$][\w$]*)(\s*\()?/g
  let match = re.exec(cleaned)
  while (match) {
    const isProperty = match[1] === '.'
    const isCall = Boolean(match[3])
    const after = cleaned.charAt(match.index + match[0].length)
    if (!isProperty && !isCall && after !== ':') {
      list.push(match[2])
    }
    match = re.exec(cleaned)
  }
  return list
}

function checkWxml(label, wxmlPath, jsPath, config) {
  const source = fs.readFileSync(wxmlPath, 'utf8')
  const jsSource = fs.readFileSync(jsPath, 'utf8')
  const own = Object.keys(config).filter((key) => typeof config[key] === 'function')
  const methods = own.concat(Object.keys(config.methods || {}))
  const dataKeys = Object.keys(config.data || {}).concat(Object.keys(config.properties || {}))
  // setData 动态写入的字段（如 iOS 安全区计算）同样算已声明
  const setDataRe = /setData\(\{([\s\S]*?)\}\)/g
  let setData = setDataRe.exec(jsSource)
  while (setData) {
    const keyRe = /\n\s*([A-Za-z_$][\w$]*)\s*:/g
    let key = keyRe.exec(setData[1])
    while (key) {
      dataKeys.push(key[1])
      key = keyRe.exec(setData[1])
    }
    setData = setDataRe.exec(jsSource)
  }
  const loops = new Set(['item', 'index'])
  ;(source.match(/wx:for-item="([^"]+)"/g) || []).forEach((item) => {
    loops.add(item.split('"')[1])
  })
  ;(source.match(/wx:for-index="([^"]+)"/g) || []).forEach((item) => {
    loops.add(item.split('"')[1])
  })

  const handlerRe = /\b(?:bind|catch)[:\w-]*\s*=\s*"([^"]*)"/g
  let handler = handlerRe.exec(source)
  while (handler) {
    const name = handler[1].trim()
    if (name && name.indexOf('{{') < 0 && methods.indexOf(name) < 0) {
      issues.push(`${label} 绑定了未定义的方法 ${name}`)
    }
    handler = handlerRe.exec(source)
  }

  const exprRe = /\{\{([\s\S]*?)\}\}/g
  let expr = exprRe.exec(source)
  const unknown = new Set()
  while (expr) {
    tokensOf(expr[1]).forEach((token) => {
      if (KEYWORDS.has(token) || loops.has(token)) {
        return
      }
      if (dataKeys.indexOf(token) < 0 && methods.indexOf(token) < 0) {
        unknown.add(token)
      }
    })
    expr = exprRe.exec(source)
  }
  unknown.forEach((token) => {
    warnings.push(`${label} 模板引用了 data 中不存在的字段 ${token}`)
  })
}

function checkJson(label, jsonPath, wxmlSource) {
  const config = JSON.parse(fs.readFileSync(jsonPath, 'utf8'))
  const using = config.usingComponents || {}
  Object.keys(using).forEach((name) => {
    const raw = using[name]
    if (raw.indexOf('plugin://') === 0) {
      return
    }
    const target = raw.indexOf('/') === 0 ? path.join(root, raw) : path.resolve(path.dirname(jsonPath), raw)
    if (!fs.existsSync(`${target}.json`)) {
      issues.push(`${label} 组件 ${name} 路径无效：${raw}`)
    }
  })

  const tagRe = /<([a-z][a-z0-9]*-[a-z0-9-]+)[\s/>]/g
  let tag = tagRe.exec(wxmlSource)
  const missing = new Set()
  while (tag) {
    const name = tag[1]
    if (!BUILTIN_TAGS.has(name) && !using[name]) {
      missing.add(name)
    }
    tag = tagRe.exec(wxmlSource)
  }
  missing.forEach((name) => {
    issues.push(`${label} 使用了未声明的组件 <${name}>`)
  })
  return config
}

function checkUnit(dir, isPage) {
  const base = path.basename(dir)
  const jsPath = path.join(dir, `${base}.js`)
  const wxmlPath = path.join(dir, `${base}.wxml`)
  const jsonPath = path.join(dir, `${base}.json`)
  const label = (isPage ? 'page ' : 'component ') + base

  ;['js', 'wxml', 'json'].forEach((ext) => {
    if (!fs.existsSync(path.join(dir, `${base}.${ext}`))) {
      issues.push(`${label} 缺少 .${ext} 文件`)
    }
  })
  if (!fs.existsSync(jsPath) || !fs.existsSync(wxmlPath) || !fs.existsSync(jsonPath)) {
    return
  }

  let config = null
  try {
    config = loadConfig(jsPath)
  } catch (err) {
    issues.push(`${label} 加载失败：${err.message}`)
    return
  }
  if (!config) {
    issues.push(`${label} 未注册 Page/Component`)
    return
  }
  checkWxml(label, wxmlPath, jsPath, config)
  checkJson(label, jsonPath, fs.readFileSync(wxmlPath, 'utf8'))
}

// 页面
const pagesDir = path.join(root, 'pages')
fs.readdirSync(pagesDir).forEach((name) => {
  const dir = path.join(pagesDir, name)
  if (fs.statSync(dir).isDirectory()) {
    checkUnit(dir, true)
  }
})

// 自定义组件与 tabBar
;['components', 'custom-tab-bar'].forEach((group) => {
  const dir = path.join(root, group)
  if (!fs.existsSync(dir)) {
    issues.push(`缺少目录 ${group}`)
    return
  }
  fs.readdirSync(dir).forEach((name) => {
    const sub = path.join(dir, name)
    if (fs.statSync(sub).isDirectory()) {
      checkUnit(sub, false)
    }
  })
})

// app.json 路由与文件
const appJson = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
;(appJson.pages || []).forEach((route) => {
  ;['js', 'wxml', 'json', 'wxss'].forEach((ext) => {
    if (!fs.existsSync(path.join(root, `${route}.${ext}`))) {
      issues.push(`app.json 路由 ${route} 缺少 .${ext}`)
    }
  })
})
if (appJson.tabBar && appJson.tabBar.list) {
  appJson.tabBar.list.forEach((item) => {
    if ((appJson.pages || []).indexOf(item.pagePath) < 0) {
      issues.push(`tabBar 页面 ${item.pagePath} 未在 pages 中注册`)
    }
  })
}

if (warnings.length) {
  console.log(`[check-pages] ${warnings.length} 条提示：`)
  warnings.forEach((item) => console.log(` · ${item}`))
}
if (issues.length) {
  console.log(`[check-pages] ${issues.length} 处问题：`)
  issues.forEach((item) => console.log(` - ${item}`))
  process.exitCode = 1
} else {
  console.log('[check-pages] 页面、组件、路由与事件绑定全部通过')
}
