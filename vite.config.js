import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const basePath = normalizeBase(process.env.VITE_BASE_PATH || '/')

function normalizeBase(value) {
  const base = `/${String(value || '/').replace(/^\/+|\/+$/g, '')}/`
  return base === '//'
    ? '/'
    : base
}

function withBaseProxyPath(path) {
  if (basePath === '/') return path
  return `${basePath.replace(/\/$/, '')}${path}`
}

const apiProxy = {
  target: 'https://v5api.bltyun.com',
  changeOrigin: true,
  secure: true,
  headers: {
    origin: 'https://payment.bltyun.com',
    referer: 'https://payment.bltyun.com/',
  },
}

const staticProxy = {
  target: 'https://payment.bltyun.com',
  changeOrigin: true,
  secure: true,
}

const proxy = {
  '/api': {
    ...apiProxy,
  },
  '/static': {
    ...staticProxy,
  },
}

if (basePath !== '/') {
  proxy[withBaseProxyPath('/api')] = {
    ...apiProxy,
    rewrite: (path) => path.replace(new RegExp(`^${withBaseProxyPath('/api')}`), '/api'),
  }
  proxy[withBaseProxyPath('/static')] = {
    ...staticProxy,
    rewrite: (path) => path.replace(new RegExp(`^${withBaseProxyPath('/static')}`), '/static'),
  }
}

export default defineConfig({
  base: basePath,
  plugins: [vue()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy,
  },
  preview: {
    host: '0.0.0.0',
    proxy,
  },
})
