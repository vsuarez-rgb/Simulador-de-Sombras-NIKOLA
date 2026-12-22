import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
// @ts-expect-error el proyecto no usa @types/node
import { execSync } from 'node:child_process'
import pkg from './package.json' with { type: 'json' }

// versión y commit que se imprimen en el informe PDF
const git = (c: string): string => { try { return String(execSync(`git ${c}`, { stdio: ['ignore', 'pipe', 'ignore'] })).trim() } catch { return '' } }
// en Vercel se usa el commit del despliegue
const vercel: string | undefined = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7)
const commit = vercel ?? (git('rev-parse --short HEAD') || 'sin commit')
const cambios = !vercel && git('status --porcelain --untracked-files=no') ? ' + cambios locales' : ''

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_COMMIT__: JSON.stringify(commit + cambios) },
})
