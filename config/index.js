/**
 * 全局配置（唯一来源）
 * 云开发环境 ID 只在这里维护，其它文件一律 require 本配置，不允许硬编码。
 */
const config = {
  // 云开发环境 ID
  cloudEnv: 'cloud1-d9geumc61a10a9703',

  // 云函数默认超时（毫秒）
  cloudTimeout: 8000,

  // 云函数名称，避免各页面散落字符串
  functions: {
    login: 'login',
    todayState: 'getTodayState',
    drawFortune: 'drawFortune',
    incense: 'submitIncense',
    divination: 'divination',
    imgSecCheck: 'imgSecCheck'
  },

  // 集合名
  collections: {
    users: 'users',
    incenseSettings: 'incense_settings',
    deityPhotos: 'deity_photos',
    incenseOfferings: 'incense_offerings',
    divinationRecords: 'divination_records',
    fortuneDraws: 'fortune_draws',
    fortuneSlips: 'fortune_slips',
    divinationTexts: 'divination_texts'
  }
}

module.exports = config
