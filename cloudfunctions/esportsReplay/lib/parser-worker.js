const { parentPort, workerData } = require('node:worker_threads')
const { parseRoflBuffer } = require('./parser')

try {
  const result = parseRoflBuffer(new Uint8Array(workerData))
  parentPort.postMessage({ ok: true, result })
} catch (error) {
  parentPort.postMessage({
    ok: false,
    error: {
      code: typeof error.code === 'string' ? error.code : 'PARSE_FAILED',
      message: typeof error.message === 'string' ? error.message.slice(0, 500) : '解析失败'
    }
  })
}
