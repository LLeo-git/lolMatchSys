import cloudbase from '@cloudbase/js-sdk'
import publicConfig from './cloudbase.public.json'

const env = import.meta.env.VITE_CLOUDBASE_ENV || publicConfig.env
const region = import.meta.env.VITE_CLOUDBASE_REGION || publicConfig.region
const accessKey = import.meta.env.VITE_PUBLISHABLE_KEY || publicConfig.publishableKey

if (!env || !region || !accessKey) {
  throw new Error('缺少 CloudBase 前端运行配置')
}

export const cloudbaseApp = cloudbase.init({
  env,
  region,
  accessKey,
  auth: { detectSessionInUrl: true },
})

export const cloudbaseAuth = cloudbaseApp.auth
