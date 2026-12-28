import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

test('复盘 Vercel 函数数量不超过 12', () => {
  const files = readdirSync(new URL('../api/', import.meta.url), { recursive: true })
    .filter(name => /\.(?:[cm]?[jt]s|py|go|rb)$/.test(name));
  assert.ok(files.length <= 12, '函数数量 ' + files.length);
});

test('原报表地址保留鉴权、请求方法和各自的参数校验', async () => {
  const previous = process.env.DASHBOARD_READ_TOKEN;
  const token = 'example-dashboard-token-for-tests';
  process.env.DASHBOARD_READ_TOKEN = token;
  try {
    const { default: handler } = await import('../api/reports.js');
    async function request(url, method = 'GET', authenticated = true) {
      const res = {
        setHeader() {},
        status(code) { this.code = code; return this; },
        json(body) { this.body = body; },
      };
      await handler({ url, method, headers: authenticated ? { authorization: 'Bearer ' + token } : {} }, res);
      return res;
    }
    for (const [name, error] of Object.entries({
      aggregate: 'invalid_range', campaigns: 'invalid_campaign_query', topic: 'invalid_topic_query',
    })) {
      const path = '/api/' + name;
      const rewrite = config.rewrites.find(r => r.source === path);
      assert.equal(rewrite.destination, '/api/reports?__report=' + name);
      for (const url of [path + '?kind=bad', rewrite.destination + '&kind=bad']) {
        assert.equal((await request(url, 'GET', false)).code, 401);
        assert.equal((await request(url, 'POST')).code, 405);
        const result = await request(url);
        assert.equal(result.code, 400);
        assert.equal(result.body.error, error);
      }
    }
    assert.equal((await request('/api/reports?__report=admin')).code, 404);
  } finally {
    if (previous === undefined) delete process.env.DASHBOARD_READ_TOKEN;
    else process.env.DASHBOARD_READ_TOKEN = previous;
  }
});
