import { API_BASE_URL } from './config'

class ApiClient {
  csrfToken = null
  csrfExpiresAt = 0
  csrfPending = null

  async getCsrfToken() {
    if (this.csrfToken && Date.now() < this.csrfExpiresAt) return this.csrfToken
    if (!this.csrfPending) {
      this.csrfPending = fetch(`${API_BASE_URL}/auth/csrf`, { credentials: 'include' })
        .then((response) => response.ok ? response.json() : Promise.reject(new Error('Unable to initialize session security')))
        .then(({ csrf_token }) => { this.csrfToken = csrf_token; this.csrfExpiresAt = Date.now() + 50 * 60 * 1000; return csrf_token })
        .finally(() => { this.csrfPending = null })
    }
    return this.csrfPending
  }

  async fetchWithAuth(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase()
    const headers = { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...options.headers }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['X-CSRF-Token'] = await this.getCsrfToken()
    const finalUrl = url.startsWith('http') ? url : `${API_BASE_URL}${url}`
    let response = await fetch(finalUrl, { ...options, method, headers, credentials: 'include' })
    if (response.status === 401 && !options._retried && !url.includes('/auth/refresh') && !url.includes('/auth/login')) {
      const csrf = await this.getCsrfToken()
      const refreshed = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: '{}',
      })
      if (refreshed.ok) response = await fetch(finalUrl, { ...options, method, headers, credentials: 'include', _retried: true })
      else if (typeof window !== 'undefined') window.location.href = '/login'
    }
    return response
  }

  async request(url, options = {}) {
    const response = await this.fetchWithAuth(url, options)
    if (!response.ok) {
      let errorData
      try { errorData = await response.json() } catch { errorData = await response.text() }
      throw { status: response.status, data: errorData }
    }
    if (response.status === 204) return null
    return response.json()
  }
  get(url, options = {}) { return this.request(url, { ...options, method: 'GET' }) }
  post(url, body, options = {}) { return this.request(url, { ...options, method: 'POST', body: JSON.stringify(body ?? {}) }) }
  put(url, body, options = {}) { return this.request(url, { ...options, method: 'PUT', body: JSON.stringify(body) }) }
  delete(url, options = {}) { return this.request(url, { ...options, method: 'DELETE' }) }
}

export default new ApiClient()
