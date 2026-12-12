import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(registration => {
      registration.update()
      navigator.serviceWorker.addEventListener('message', event => {
        if (event.data?.type !== 'SW_UPDATED') return
        const lastRefresh = Number(sessionStorage.getItem('walk-sw-refreshed') || 0)
        if (Date.now() - lastRefresh < 10000) return
        sessionStorage.setItem('walk-sw-refreshed', String(Date.now()))
        window.location.reload()
      })
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        const lastRefresh = Number(sessionStorage.getItem('walk-sw-refreshed') || 0)
        if (Date.now() - lastRefresh < 10000) return
        sessionStorage.setItem('walk-sw-refreshed', String(Date.now()))
        window.location.reload()
      })
    }).catch(() => {})
  })
}
