import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import LoginWindow from './LoginWindow'
import './styles.css'

const root = document.getElementById('root')

if (!root) {
  throw new Error('Root element not found')
}

const isLoginWindow = new URLSearchParams(window.location.search).get('window') === 'login'

ReactDOM.createRoot(root).render(
  <React.StrictMode>{isLoginWindow ? <LoginWindow /> : <App />}</React.StrictMode>
)
