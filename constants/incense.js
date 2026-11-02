/**
 * 上香参数（集中可调）
 */
module.exports = {
  // 单次上香总进度（进度毫秒）
  TOTAL_MS: 30000,
  // 长按加速倍率
  BOOST_RATE: 2.5,
  // 持续按住多久进入加速态
  BOOST_HOLD_MS: 250,
  // 加速态累计上限（达到后回到 1x）
  BOOST_CAP_MS: 12000,
  // 进度刷新间隔
  TICK_MS: 100,
  // 中断续播有效期
  RESUME_TTL_MS: 10 * 60 * 1000,
  // 默认香数（P0 固定 3）
  STICK_COUNT: 3,
  // 点击型加速时长（无障碍兜底）
  TAP_BOOST_MS: 5000,
  // 照片
  PHOTO_MAX_COUNT: 6,
  PHOTO_MAX_BYTES: 5 * 1024 * 1024,
  PHOTO_TARGET_BYTES: 1024 * 1024,
  PHOTO_MAX_EDGE: 1600,
  // 上报合法性校验（与云函数保持一致）
  MIN_REPORT_MS: 8000,
  MAX_REPORT_MS: 300000,
  // 吉语随机池
  BLESSING_LIMIT: 6
}
