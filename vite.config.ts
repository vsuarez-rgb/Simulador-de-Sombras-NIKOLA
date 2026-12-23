import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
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
  plugins: [react(), VitePWA({
    // la versión nueva espera a que la persona la acepte (components/Actualizar.tsx) o a que cierre la app: nunca recarga sola
    registerType: 'prompt', injectRegister: false,
    includeAssets: ['favicon.svg'],
    manifest: {
      id: '/', start_url: '/', scope: '/', display: 'standalone', lang: 'es',
      name: 'Simulador de Sombras Nikola', short_name: 'Sombras Nikola', description: 'Sombras y energía por panel para instalaciones fotovoltaicas.',
      background_color: '#082537', theme_color: '#082537',
      icons: [{ src: '/icono-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icono-512.png', sizes: '512x512', type: 'image/png' }],
    },
    workbox: {
      // todo lo que necesita para abrir y simular sin internet, incluidos el lector de PDF y el OCR
      globPatterns: ['**/*.{js,mjs,css,html,svg,png,ttf,gz}'], maximumFileSizeToCacheInBytes: 6e6,
      navigateFallbackDenylist: [/^\/api\//],
      runtimeCaching: [{ urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\//, handler: 'StaleWhileRevalidate', options: { cacheName: 'letras', cacheableResponse: { statuses: [0, 200] } } }],
    },
  })],
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_COMMIT__: JSON.stringify(commit + cambios) },
})
