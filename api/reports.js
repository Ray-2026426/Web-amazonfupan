import aggregate from '../serverless/aggregate.js';
import campaigns from '../serverless/campaigns.js';
import topic from '../serverless/topic.js';

const reports = new Map(Object.entries({ aggregate, campaigns, topic }));

export default function handler(req, res) {
  // 兼容原始请求路径和 Vercel 重写后的内部地址。各报表沿用自己的 respond 鉴权。
  const url = new URL(req.url || '/', 'https://localhost');
  const route = url.pathname === '/api/reports'
    ? url.searchParams.get('__report')
    : url.pathname.match(/^\/api\/([^/]+)\/?$/)?.[1];
  const report = reports.get(route);
  if (!report) return res.status(404).json({ error: 'report_not_found' });
  return report(req, res);
}
