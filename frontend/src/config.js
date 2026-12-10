// Fluxline Application Configuration

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_URL || '';

// Build WebSocket URL based on HTTP API URL to ensure environments align
const configuredApi = API_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8000')
const configuredWs = configuredApi.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:')
export const WS_BASE_URL = import.meta.env.VITE_WS_BASE_URL || import.meta.env.VITE_WS_URL || configuredWs
