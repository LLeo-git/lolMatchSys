import { useCallback, useEffect, useMemo, useState } from 'react'
import { callAdmin } from '../api/admin'
import { cloudbaseAuth } from '../api/cloudbase'
import type { AdminProfile } from '../api/types'
import { AuthContext } from './authContext'

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [profile, setProfile] = useState<AdminProfile | null>(null)
  const [accessError, setAccessError] = useState<string | null>(null)

  const restore = useCallback(async (required = false) => {
    const { data, error } = await cloudbaseAuth.getSession()
    if (error) throw new Error(error.message)
    if (!data?.session || data.session.user?.is_anonymous) {
      if (required) throw new Error('没有有效登录会话')
      setProfile(null)
      return null
    }
    try {
      const admin = await callAdmin<AdminProfile>('getSessionInfo')
      setProfile(admin)
      setAccessError(null)
      return admin
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '管理员身份验证失败'
      setProfile(null)
      setAccessError(message)
      await cloudbaseAuth.signOut()
      if (required) throw new Error(message, { cause: reason })
      return null
    }
  }, [])

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      restore().catch((reason) => {
        if (active) setAccessError(reason instanceof Error ? reason.message : '会话恢复失败')
      }).finally(() => {
        if (active) setLoading(false)
      })
    }, 0)
    const { data } = cloudbaseAuth.onAuthStateChange((event) => {
      if (!active) return
      if (event === 'SIGNED_OUT') {
        setProfile(null)
        setLoading(false)
      }
    })
    return () => {
      active = false
      window.clearTimeout(timer)
      data.subscription.unsubscribe()
    }
  }, [restore])

  const login = useCallback(async (username: string, password: string) => {
    setAccessError(null)
    const { error } = await cloudbaseAuth.signInWithPassword({ username, password })
    if (error) throw new Error(error.message)
    await restore(true)
  }, [restore])

  const logout = useCallback(async () => {
    await cloudbaseAuth.signOut()
    setProfile(null)
    setAccessError(null)
  }, [])

  const value = useMemo(() => ({ loading, profile, accessError, login, logout }), [loading, profile, accessError, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
