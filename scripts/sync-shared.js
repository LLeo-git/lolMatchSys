#!/usr/bin/env node
// 拍卖核心代码在多个云函数里各存一份（云函数之间不能互相 require）。
// 改完必须同步，否则各函数的结算口径会不一致。
//
// 用法：
//   node scripts/sync-shared.js check   部署前校验：任一副本与源文件 md5 不一致就以退出码 1 结束
//   node scripts/sync-shared.js sync    把 esportsPlayer 的版本复制到其余函数（只覆盖已存在的副本）
//   node scripts/sync-shared.js         等同 check
//
// 用 node 而不是 .sh：开发机是 Windows，没有 bash。

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const ROOT = path.resolve(__dirname, '..')
// 源文件固定取 esportsPlayer：改的时候只改这一份，其余靠 sync 铺开
const SOURCE_FUNCTION = 'esportsPlayer'

const SHARED = [
  { name: 'auction-open-core.js', targets: ['esportsAdmin', 'esportsAuctionScheduler'] },
  { name: 'auction-dark-core.js', targets: ['esportsAdmin', 'esportsAuctionScheduler'] },
  { name: 'auction-live-projection.js', targets: ['esportsAdmin', 'esportsAuctionScheduler', 'esportsPublic'] },
  { name: 'stage-progression.js', targets: ['esportsAdmin'] }
]

function fileOf(functionName, fileName) {
  return path.join(ROOT, 'cloudfunctions', functionName, 'lib', fileName)
}

function md5(file) {
  return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex')
}

function relative(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/')
}

function collect() {
  return SHARED.map((item) => {
    const source = fileOf(SOURCE_FUNCTION, item.name)
    if (!fs.existsSync(source)) return { name: item.name, source, missing: true, targets: [] }
    const sourceHash = md5(source)
    const targets = item.targets.map((functionName) => {
      const file = fileOf(functionName, item.name)
      if (!fs.existsSync(file)) return { functionName, file, missing: true }
      const hash = md5(file)
      return { functionName, file, hash, same: hash === sourceHash }
    })
    return { name: item.name, source, sourceHash, targets }
  })
}

function check() {
  let failed = false
  for (const entry of collect()) {
    if (entry.missing) {
      failed = true
      console.log(`[缺失] 源文件 ${relative(entry.source)}`)
      continue
    }
    console.log(`${entry.name}  ${entry.sourceHash.slice(0, 12)}  ${relative(entry.source)}`)
    for (const target of entry.targets) {
      if (target.missing) {
        failed = true
        console.log(`  [缺失] ${relative(target.file)}`)
      } else if (target.same) {
        console.log(`  [一致] ${relative(target.file)}`)
      } else {
        failed = true
        console.log(`  [不一致] ${relative(target.file)}  ${target.hash.slice(0, 12)}`)
      }
    }
  }
  if (failed) {
    console.log('\n有副本与源文件不一致：确认改动无误后跑 node scripts/sync-shared.js sync')
    process.exitCode = 1
    return
  }
  console.log('\n全部副本与源文件一致')
}

function sync() {
  let copied = 0
  for (const entry of collect()) {
    if (entry.missing) {
      console.log(`[跳过] 源文件缺失 ${relative(entry.source)}`)
      process.exitCode = 1
      continue
    }
    for (const target of entry.targets) {
      if (target.missing) {
        // 不凭空新建副本：新增函数时先手动放一份，再纳入清单
        console.log(`[跳过] 副本不存在 ${relative(target.file)}`)
        process.exitCode = 1
        continue
      }
      if (target.same) continue
      fs.copyFileSync(entry.source, target.file)
      copied += 1
      console.log(`[已同步] ${relative(target.file)}`)
    }
  }
  console.log(copied ? `\n已同步 ${copied} 个副本` : '\n没有需要同步的副本')
}

const mode = process.argv[2] || 'check'
if (mode === 'sync') sync()
else if (mode === 'check') check()
else {
  console.log('用法：node scripts/sync-shared.js [check|sync]')
  process.exitCode = 1
}
