import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifestFilename: 'manifest.json',
      includeAssets: [
        'favicon.ico',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
        'hrta-bimi-logo.svg'
      ],
      manifest: {
        id: '/',
        name: 'HRTA AEGIS',
        short_name: 'HRTA AEGIS',
        description: 'Official institutional examination, academic portal, and verified scorecard platform.',
        theme_color: '#06b6d4',
        background_color: '#080A0F',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      },
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigationPreload: true,
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        globPatterns: [
          'index.html',
          'manifest.json',
          'favicon.ico',
          'hrta-bimi-logo.svg',
          'pwa-*.png',
          'apple-touch-icon.png',
          'assets/index-*.{js,css}',
          'assets/vendor-react-*.js'
        ],
        globIgnores: [
          '**/pdf.worker*.js',
          '**/Recording_*',
          '**/Screenshot_*',
          '**/.well-known/**'
        ],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [
          /^\/api\//,
          /^\/student\/exam\//,
          /^\/admin\//,
          /^\/\.well-known\//
        ],
        runtimeCaching: [
          // Zero-trust bypass: NEVER cache API requests, auth payloads, Supabase calls, or Turnstile
          {
            urlPattern: /^https?:\/\/[^/]+\/api\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/.*\.supabase\.co\/.*/i,
            handler: 'NetworkOnly'
          },
          {
            urlPattern: /^https:\/\/challenges\.cloudflare\.com\/.*/i,
            handler: 'NetworkOnly'
          },
          // On-demand lazy JS/CSS/font chunk caching so first-load precache stays lean (<1.5MB)
          {
            urlPattern: ({ url }) =>
              url.origin === self.location.origin &&
              url.pathname.startsWith('/assets/') &&
              /\.(?:js|css|woff2?)$/i.test(url.pathname),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'hrta-lazy-assets',
              expiration: {
                maxEntries: 120,
                maxAgeSeconds: 60 * 60 * 24 * 14
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          // High-speed CacheFirst for Google Fonts & public static media
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'hrta-google-fonts-css',
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'hrta-google-fonts-webfonts',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          },
          {
            urlPattern: ({ request, url }) =>
              request.destination === 'image' &&
              url.origin === self.location.origin &&
              !url.pathname.startsWith('/api/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'hrta-public-images',
              expiration: {
                maxEntries: 40,
                maxAgeSeconds: 60 * 60 * 24 * 30
              },
              cacheableResponse: {
                statuses: [0, 200]
              }
            }
          }
        ]
      },
      devOptions: {
        enabled: false,
        type: 'module',
        navigateFallback: 'index.html'
      }
    })
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: process.env.VITE_DEV_HOST || '127.0.0.1',
    port: 3000,
    strictPort: true,
    allowedHosts: String(process.env.VITE_ALLOW_ALL_HOSTS || '').toLowerCase() === 'true'
      ? true
      : Array.from(new Set([
          'localhost',
          '127.0.0.1',
          '::1',
          ...[
            process.env.PRIMARY_DOMAIN,
            process.env.FRONTEND_URL,
            process.env.API_DOMAIN,
            ...(process.env.ALLOWED_ORIGINS ? String(process.env.ALLOWED_ORIGINS).split(',') : [])
          ]
            .filter((v) => typeof v === 'string' && v.trim() !== '' && !v.toUpperCase().includes('YOUR_DOMAIN_HERE'))
            .map((v) => {
              try {
                return new URL(v.includes('://') ? v.trim() : `https://${v.trim()}`).hostname.toLowerCase();
              } catch (_) {
                return v.trim().replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].toLowerCase();
              }
            })
            .filter(Boolean)
        ])),
    hmr: process.env.DISABLE_HMR !== 'true',
    ...(process.env.VITE_API_PROXY_TARGET
      ? {
          proxy: {
            '/api': {
              target: process.env.VITE_API_PROXY_TARGET,
              changeOrigin: true,
              secure: false,
            }
          }
        }
      : {})
  },
  optimizeDeps: {
    esbuildOptions: {
      target: 'esnext',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    minify: 'esbuild',
    target: 'esnext',
    cssMinify: true,
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) {
            return 'vendor-react';
          }
          if (/[\\/]node_modules[\\/](recharts|d3-[^\\/]+)[\\/]/.test(id)) {
            return 'vendor-charts';
          }
          if (/[\\/]node_modules[\\/]katex[\\/]/.test(id)) {
            return 'vendor-katex';
          }
          if (/[\\/]node_modules[\\/](mermaid|cytoscape|dagre)[\\/]/.test(id)) {
            return 'vendor-mermaid';
          }
          if (/[\\/]node_modules[\\/]livekit-client[\\/]/.test(id)) {
            return 'vendor-livekit';
          }
          if (/[\\/]node_modules[\\/]lucide-react[\\/]/.test(id)) {
            return 'vendor-lucide';
          }
          if (/[\\/]node_modules[\\/]@supabase[\\/]/.test(id)) {
            return 'vendor-supabase';
          }
        }
      }
    }
  }
})
