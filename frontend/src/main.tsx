import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { ThemeProvider } from './app/providers/ThemeProvider'
import { DemoSessionProvider } from './features/session/DemoSessionProvider'
import { PwaUpdatePrompt } from './shared/ui/PwaUpdatePrompt'
import './styles/index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <DemoSessionProvider>
        <App />
        <PwaUpdatePrompt />
      </DemoSessionProvider>
    </ThemeProvider>
  </StrictMode>,
)
