const CREST_COLORS = 6

function hash(text) {
  const value = String(text || '')
  let result = 0
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 31 + value.charCodeAt(index)) % 9973
  }
  return result
}

/** 队徽配色序号 1-6，由队名稳定推导，保证同一支队伍颜色一致 */
function crestColor(name) {
  return (hash(name) % CREST_COLORS) + 1
}

/** 队徽首字，空队名回退为问号 */
function initial(name) {
  const value = String(name || '').trim()
  return value ? value.charAt(0) : '?'
}

module.exports = { crestColor, initial }
