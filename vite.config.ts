import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  server: {
    port: 3000,
    host: '0.0.0.0',
    // Keep local report exports and retained source pages outside the dev server.
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.lingxing-probe/**',
        '**/.tmp-*/**', '**/reports/**', '**/data/snapshot/**', '**/*.token', '**/.github-token'],
    },
    proxy: {
      '/dashscope': {
        target: 'https://dashscope.aliyuncs.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/dashscope/, ''),
      },
      '/zhipu': {
        target: 'https://open.bigmodel.cn',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/zhipu/, ''),
      },
      '/deepseek': {
        target: 'https://api.deepseek.com',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/deepseek/, ''),
      },
    },
  },
  plugins: [react()],
  // 故意不把 GEMINI_API_KEY 打进前端包：密钥只允许用户在设置页自行填写并保存在本机。
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});
