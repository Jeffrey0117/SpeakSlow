import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import fs from 'fs'

// 畫面只用得到 assets/ 裡的這幾個檔。整個資料夾當 publicDir 的話，README 用的
// demo.gif、截圖、圖示原始檔（約 5.6 MB）會被複製進 dist，再跟 assets/ 一起被打包第二次。
const PUBLIC_FILES = ['icon.png']

const copyPublicFiles = () => ({
  name: 'copy-public-files',
  apply: 'build',
  closeBundle() {
    for (const file of PUBLIC_FILES) {
      fs.copyFileSync(
        path.resolve(__dirname, '../assets', file),
        path.resolve(__dirname, 'dist', file)
      )
    }
  }
})

// https://vitejs.dev/config/
export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    copyPublicFiles()
  ],
  
  // 开发服务器配置
  server: {
    port: 5173,
    host: 'localhost',
    strictPort: true,
    cors: true
  },
  
  // 构建配置
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: process.env.NODE_ENV === 'development',
    minify: true, // Vite 8 預設 Oxc minifier（esbuild 已移除）
    target: 'chrome120', // Electron使用的Chrome版本
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        history: path.resolve(__dirname, 'history.html'),
        settings: path.resolve(__dirname, 'settings.html')
      },
      output: {
        // Vite 8 底層改用 Rolldown，manualChunks 由 advancedChunks 取代
        advancedChunks: {
          groups: [
            { name: 'vendor', test: /node_modules[\\/](react|react-dom)[\\/]/ },
            { name: 'ui', test: /node_modules[\\/]@radix-ui[\\/]/ },
            { name: 'utils', test: /node_modules[\\/](clsx|tailwind-merge)[\\/]/ }
          ]
        }
      }
    },
    // 优化配置
    chunkSizeWarningLimit: 1000
  },
  
  // 路径别名
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
      '@/components': path.resolve(__dirname, 'components'),
      '@/hooks': path.resolve(__dirname, 'hooks'),
      '@/services': path.resolve(__dirname, 'services'),
      '@/utils': path.resolve(__dirname, 'utils'),
      '@/assets': path.resolve(__dirname, '../assets')
    }
  },
  
  // 环境变量配置
  envPrefix: ['VITE_', 'ELECTRON_'],
  
  // CSS配置
  css: {
    devSourcemap: true,
    postcss: '../postcss.config.js',
    preprocessorOptions: {
      scss: {
        additionalData: `@import "@/styles/variables.scss";`
      }
    }
  },
  
  // 优化依赖
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'lucide-react',
      '@radix-ui/react-dialog',
      '@radix-ui/react-dropdown-menu',
      '@radix-ui/react-select',
      '@radix-ui/react-label',
      '@radix-ui/react-progress',
      '@radix-ui/react-slot',
      '@radix-ui/react-tabs'
    ],
    exclude: ['electron']
  },
  
  // 定义全局常量
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '1.0.0'),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __DEV__: process.env.NODE_ENV === 'development'
  },
  
  // 基础路径配置
  base: './',
  
  // 公共目录：開發時直接供應 assets/；打包時只複製 PUBLIC_FILES（見上）
  publicDir: command === 'serve' ? '../assets' : false,
  
  // 清除控制台
  clearScreen: false,
  
  // 日志级别
  logLevel: 'info',
  
  // 预览配置
  preview: {
    port: 4173,
    host: 'localhost',
    strictPort: true
  }
}))
