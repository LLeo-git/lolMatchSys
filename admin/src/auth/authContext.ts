import { createContext } from 'react'
import type { AdminProfile } from '../api/types'

export interface AuthContextValue {
  loading: boolean
  profile: AdminProfile | null
  accessError: string | null
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)
