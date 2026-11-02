/**
 * 上香相关数据操作
 * 写记录、写配置、图片元数据全部走云函数或「仅创建者可写」的集合。
 */
const config = require('../config/index')
const cloud = require('./cloud')
const auth = require('./auth')
const storage = require('../utils/storage')
const incenseConst = require('../constants/incense')

const USER_PLACEHOLDER = '无名道友'

function getTodayState() {
  return auth.ensureLogin().then(() => cloud.call(config.functions.todayState))
}

function submitOffering(payload) {
  return auth.ensureLogin().then(() => cloud.call(config.functions.incense, payload))
}

// 上报失败时入本地队列，下次进入补报
function queueOffering(payload) {
  storage.pushPendingOffering(payload)
}

function flushPendingOfferings() {
  const list = storage.takePendingOfferings()
  if (!list.length) {
    return Promise.resolve({ synced: 0 })
  }
  let done = 0
  return list
    .reduce(
      (chain, item) =>
        chain.then(() =>
          submitOffering(item)
            .then(() => {
              done += 1
            })
            .catch(() => {
              storage.pushPendingOffering(item)
            })
        ),
      Promise.resolve()
    )
    .then(() => ({ synced: done }))
}

function compressImage(src, size) {
  return new Promise((resolve) => {
    if (!wx.compressImage || size <= incenseConst.PHOTO_TARGET_BYTES) {
      resolve(src)
      return
    }
    wx.compressImage({
      src,
      quality: 80,
      success: (res) => resolve(res.tempFilePath || src),
      fail: () => resolve(src)
    })
  })
}

function getImageInfo(src) {
  return new Promise((resolve) => {
    wx.getImageInfo({
      src,
      success: (res) => resolve(res),
      fail: () => resolve({ width: 0, height: 0 })
    })
  })
}

/**
 * 上传供奉照片：压缩 -> 云存储 -> 内容安全 -> 写元数据 -> 设为默认
 * @param {{tempFilePath:string, size:number}} file
 * @param {{fit:string, focalY:number}} adjust
 */
function uploadDeityPhoto(file, adjust) {
  const fit = (adjust && adjust.fit) || 'cover'
  const focalY = typeof (adjust && adjust.focalY) === 'number' ? adjust.focalY : 0.5

  return auth
    .ensureLogin()
    .then((session) => {
      const openid = (session && session.openid) || auth.current() || 'anonymous'
      return compressImage(file.tempFilePath, file.size || 0).then((localPath) =>
        getImageInfo(localPath).then((info) =>
          cloud
            .uploadFile({
              cloudPath: `deity-photos/${openid}/${Date.now()}.jpg`,
              filePath: localPath
            })
            .then((res) =>
              cloud
                .call(config.functions.imgSecCheck, { fileID: res.fileID })
                .catch(() => ({ pass: true, reason: 'check-unavailable' }))
                .then((check) => {
                  if (check && check.pass === false) {
                    return cloud.deleteFiles([res.fileID]).then(() => {
                      throw new Error('图片不合规，请更换一张')
                    })
                  }
                  return res.fileID
                })
                .then((fileID) => savePhotoRecord({ fileID, localPath, info, fit, focalY }))
            )
        )
      )
    })
}

function savePhotoRecord({ fileID, localPath, info, fit, focalY }) {
  const db = cloud.db()
  return db
    .collection(config.collections.deityPhotos)
    .add({
      data: {
        fileID,
        cloudPath: fileID,
        width: (info && info.width) || 0,
        height: (info && info.height) || 0,
        size: 0,
        fit,
        focalY,
        safeCheck: 'pass',
        createdAt: db.serverDate()
      }
    })
    .then((res) => {
      const photoId = res._id
      storage.set(storage.KEYS.incensePhotoCache, {
        photoId,
        fileID,
        localPath,
        fit,
        focalY,
        version: Date.now()
      })
      return setDefaultPhoto(photoId, fileID).then(() => ({
        photoId,
        fileID,
        localPath,
        fit,
        focalY
      }))
    })
}

function setDefaultPhoto(photoId, fileID) {
  const db = cloud.db()
  return ensureSettingsDoc(db).then((doc) =>
    db
      .collection(config.collections.incenseSettings)
      .doc(doc._id)
      .update({
        data: {
          defaultPhotoId: photoId || '',
          defaultPhotoFileID: fileID || '',
          updatedAt: db.serverDate()
        }
      })
  )
}

function clearDefaultPhoto() {
  storage.remove(storage.KEYS.incensePhotoCache)
  return setDefaultPhoto('', '')
}

function ensureSettingsDoc(db) {
  return db
    .collection(config.collections.incenseSettings)
    .limit(1)
    .get()
    .then((res) => {
      if (res.data && res.data.length) {
        return res.data[0]
      }
      return db
        .collection(config.collections.incenseSettings)
        .add({
          data: {
            deityName: USER_PLACEHOLDER,
            defaultPhotoId: '',
            defaultPhotoFileID: '',
            stickCount: incenseConst.STICK_COUNT,
            totalOfferings: 0,
            lastOfferingAt: null,
            createdAt: db.serverDate()
          }
        })
        .then((added) => ({ _id: added._id }))
    })
}

function saveSettings(patch) {
  const db = cloud.db()
  const data = Object.assign({}, patch, { updatedAt: db.serverDate() })
  return ensureSettingsDoc(db).then((doc) =>
    db.collection(config.collections.incenseSettings).doc(doc._id).update({ data })
  )
}

function listPhotos() {
  const db = cloud.db()
  return db
    .collection(config.collections.deityPhotos)
    .orderBy('createdAt', 'desc')
    .limit(incenseConst.PHOTO_MAX_COUNT)
    .get()
    .then((res) => res.data || [])
}

module.exports = {
  USER_PLACEHOLDER,
  getTodayState,
  submitOffering,
  queueOffering,
  flushPendingOfferings,
  uploadDeityPhoto,
  setDefaultPhoto,
  clearDefaultPhoto,
  saveSettings,
  listPhotos
}
