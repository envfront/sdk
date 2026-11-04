import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { EnvProvider } from '@feenv/react'
import { env } from './env'
import { App } from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EnvProvider env={env} fallback={<p>Loading env…</p>}>
      <App />
    </EnvProvider>
  </StrictMode>,
)
