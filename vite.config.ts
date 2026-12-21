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
  plugins: [react(), {
    name: 'local-campaigns',
    configureServer(server) {
      server.middlewares.use('/api/local-campaigns', (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.end(JSON.stringify({ message: '只接受读取' }));
          return;
        }
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        import('./scripts/campaign-report.mjs').then(({ fetchCampaignLines }) => fetchCampaignLines({
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
          shops: url.searchParams.get('shops') || '',
        })).then(lines => {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify({ lines }));
        }).catch(error => {
          res.statusCode = error.status || 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ message: error.publicMessage || error.message || '领星广告活动暂时读不到' }));
        });
      });
    },
  }, {
    name: 'local-topic',
    configureServer(server) {
      server.middlewares.use('/api/local-topic', (req, res) => {
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.end(JSON.stringify({ message: '只接受读取' }));
          return;
        }
        const url = new URL(req.url || '/', 'http://127.0.0.1');
        import('./scripts/topic-report.mjs').then(({ fetchTopic }) => fetchTopic({
          kind: url.searchParams.get('kind'),
          field: url.searchParams.get('field'),
          value: url.searchParams.get('value'),
          from: url.searchParams.get('from'),
          to: url.searchParams.get('to'),
          sid: url.searchParams.get('sid'),
        })).then(report => {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(report));
        }).catch(error => {
          res.statusCode = error.status || 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ message: error.publicMessage || error.message || '领星专题数据暂时读不到' }));
        });
      });
    },
  }],
  // 故意不把 GEMINI_API_KEY 打进前端包：密钥只允许用户在设置页自行填写并保存在本机。
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});
