import { useState, useEffect, useCallback } from 'react'
import apiClient from '../apiClient'
import { API_BASE_URL } from '../config'
import { AuthContext } from './useAuth'

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  const fetchUser = useCallback(async () => {
    try { setUser(await apiClient.get('/auth/me')) } catch { setUser(null) }
    finally { setLoading(false) }
  }, [])

  useEffect(() => {
    let cancelled = false
    const initializeAuth = async () => {
      try {
        const currentUser = await apiClient.get('/auth/me')
        if (!cancelled) setUser(currentUser)
      } catch {
        if (!cancelled) setUser(null)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    initializeAuth()
    return () => { cancelled = true }
  }, [])

  const login = async (email, password) => {
    const formData = new URLSearchParams({ username: email.trim(), password })
    const csrf = await apiClient.getCsrfToken()
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-CSRF-Token': csrf }, body: formData,
    })
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new Error(errorData.detail || 'Incorrect email or password')
    }
    apiClient.csrfToken = null
    await apiClient.getCsrfToken()
    await fetchUser()
  }

  const register = async (email, password) => {
    const csrf = await apiClient.getCsrfToken()
    const response = await fetch(`${API_BASE_URL}/auth/register`, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ email: email.trim(), password, role: 'Admin' }),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      throw new Error(error.detail || 'Registration failed')
    }
    await login(email, password)
  }

  const logout = async () => {
    try { await apiClient.post('/auth/logout', {}) } catch { /* Session cookies are cleared server-side when available. */ }
    finally { setUser(null) }
  }

  return <AuthContext.Provider value={{ user, login, register, logout, loading, fetchUser }}>{children}</AuthContext.Provider>
}
