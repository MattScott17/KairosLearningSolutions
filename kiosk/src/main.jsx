import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorScreen from './components/ErrorScreen.jsx'
import { ConfirmProvider } from './components/ConfirmDialog.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorScreen>
      <ConfirmProvider>
        <App />
      </ConfirmProvider>
    </ErrorScreen>
  </StrictMode>,
)
