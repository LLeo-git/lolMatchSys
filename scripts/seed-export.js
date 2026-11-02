/**
 * 内容种子导出：以客户端 constants 为唯一来源，生成云端种子文件
 * 用法：node scripts/seed-export.js
 * 产物：cloudfunctions/divination/texts.json（六宫 × 三宫位 × 四域文案）
 * 幂等：重复执行覆盖同名产物，不改动其他文件。
 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const liuren = require(path.join(root, 'constants/liuren'))

function writeJson(relativePath, data) {
  const target = path.join(root, relativePath)
  fs.writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  const count = Array.isArray(data) ? data.length : Object.keys(data).length
  console.log(`[seed-export] ${relativePath} · ${count} 条`)
}

const texts = liuren.GONGS.map((gong) => ({
  key: gong.key,
  name: gong.name,
  element: gong.element,
  direction: gong.direction,
  level: gong.level,
  image: gong.image,
  verdict: gong.verdict,
  levels: gong.levels,
  domains: gong.domains,
  advice: gong.advice
}))

writeJson('cloudfunctions/divination/texts.json', texts)
