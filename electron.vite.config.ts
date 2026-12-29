import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// 개발 서버의 HMR은 인라인 스크립트를 쓰므로 CSP는 빌드 결과에만 넣는다.
const csp = {
  name: 'csp',
  apply: 'build' as const,
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: {
        'http-equiv': 'Content-Security-Policy',
        content: "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:"
      },
      injectTo: 'head-prepend' as const
    }
  ]
}

export default defineConfig({
  main: {},
  // sandbox 환경의 preload는 CommonJS 단일 파일이어야 한다.
  preload: {
    build: {
      externalizeDeps: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } }
    }
  },
  renderer: { plugins: [react(), csp] }
})
