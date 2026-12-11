const path = require('node:path')
const { Worker } = require('node:worker_threads')
const { ReplayParseError } = require('./parser')

function parseWithLimits(input, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const bytes = new Uint8Array(input)
    const worker = new Worker(path.join(__dirname, 'parser-worker.js'), {
      workerData: bytes,
      transferList: [bytes.buffer],
      resourceLimits: {
        maxOldGenerationSizeMb: 384,
        maxYoungGenerationSizeMb: 64,
        stackSizeMb: 8
      }
    })
    let settled = false
    const finish = (error, result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(error)
      else resolve(result)
    }
    const timer = setTimeout(() => {
      void worker.terminate()
      finish(new ReplayParseError('PARSE_TIMEOUT', `解析超过 ${timeoutMs} 毫秒，已终止`))
    }, timeoutMs)
    worker.on('message', (message) => {
      if (message && message.ok) finish(null, message.result)
      else finish(new ReplayParseError(message?.error?.code || 'PARSE_FAILED', message?.error?.message || '解析失败'))
    })
    worker.on('error', (error) => finish(new ReplayParseError('PARSER_WORKER_ERROR', error.message)))
    worker.on('exit', (code) => {
      if (code !== 0) finish(new ReplayParseError('PARSER_WORKER_EXIT', `解析 worker 异常退出：${code}`))
    })
  })
}

module.exports = { parseWithLimits }
