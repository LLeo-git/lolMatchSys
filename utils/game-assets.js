const DEFAULT_GAME_VERSION = '16.23.1'

const LOCAL_CHAMPIONS = new Set([
  'Aatrox', 'Draven', 'Gnar', 'Jayce', 'Lulu', 'Ryze', 'Sylas', 'Thresh', 'Vladimir', 'Yunara'
])

const LOCAL_ITEMS = new Set([
  '1001', '1029', '1037', '1052', '1055', '1056', '1058', '1082', '1086', '2031',
  '2520', '2522', '2523', '3020', '3031', '3033', '3035', '3036', '3040', '3047',
  '3076', '3078', '3085', '3089', '3100', '3109', '3113', '3134', '3142', '3158',
  '3175', '3190', '3340', '3363', '3364', '3504', '3508', '3869', '4642', '4645',
  '4646', '6617', '6657', '6672', '6695', '6697', '6699'
])

function assetVersion(gameVersion) {
  const matched = /^(\d+)\.(\d+)\./.exec(gameVersion || '')
  return matched ? `${matched[1]}.${matched[2]}.1` : DEFAULT_GAME_VERSION
}

function remoteChampionIcon(champion, gameVersion) {
  if (!champion) return ''
  return `https://ddragon.leagueoflegends.com/cdn/${assetVersion(gameVersion)}/img/champion/${encodeURIComponent(champion)}.png`
}

function remoteItemIcon(itemId, gameVersion) {
  if (!itemId || itemId === '0') return ''
  return `https://ddragon.leagueoflegends.com/cdn/${assetVersion(gameVersion)}/img/item/${encodeURIComponent(itemId)}.png`
}

function championIcon(champion, gameVersion) {
  if (!champion) return ''
  return LOCAL_CHAMPIONS.has(champion)
    ? `/assets/match/${champion}.png`
    : remoteChampionIcon(champion, gameVersion)
}

function itemIcon(itemId, gameVersion) {
  if (!itemId || itemId === '0') return ''
  return LOCAL_ITEMS.has(String(itemId))
    ? `/assets/match/items/${itemId}.png`
    : remoteItemIcon(itemId, gameVersion)
}

module.exports = { championIcon, itemIcon, remoteChampionIcon, remoteItemIcon }
