// No request parameters or product identifiers. Keep only bounded, per-tab samples.
export const timingNames = {
  local: '本地总览首屏', cloud: '云端总览首屏', detail: '打开商品详情',
  data: '业绩接口', days: '商品日明细接口', inventory: '库存接口',
  targets: '目标接口', freshness: '数据日期接口', aggregate: '汇总接口',
} as const;
type Kind = keyof typeof timingNames;
const samples = new Map<Kind, number[]>();
const key = (kind:Kind) => 'telos-timing-v1:' + kind;
const valid = (ms:unknown): ms is number => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0;
function values(kind:Kind) {
  let rows = samples.get(kind);
  if (!rows) {
    rows = [];
    if (kind === 'local' || kind === 'cloud') {
      try {
        const stored = JSON.parse(sessionStorage.getItem(key(kind)) || '[]');
        if (Array.isArray(stored)) rows = stored.filter(valid).slice(-100);
      } catch { /* storage unavailable */ }
    }
    samples.set(kind, rows);
  }
  return rows;
}
export function recordTime(kind:Kind, ms:number) {
  if (!valid(ms) || !Object.hasOwn(timingNames,kind)) return;
  const rows = values(kind);
  rows.push(Math.round(ms));
  if (rows.length > 100) rows.shift();
  if (kind === 'local' || kind === 'cloud') {
    try { sessionStorage.setItem(key(kind), JSON.stringify(rows)); } catch { /* memory only */ }
  }
}
export function timingSummary() {
  return (Object.keys(timingNames) as Kind[]).flatMap(kind => {
    const rows = [...values(kind)].sort((a,b) => a-b);
    const count = rows.length;
    return count ? [{label:timingNames[kind], count, p75:rows[Math.ceil(count*.75)-1]}] : [];
  });
}
export function resetTimings() {
  samples.clear();
  try { for (const kind of ['local','cloud'] as const) sessionStorage.removeItem(key(kind)); } catch { /* memory only */ }
}
export function recordApi(path:string, ms:number) {
  const endpoint = path.split('?')[0].slice('/api/'.length);
  if (endpoint === 'data' && path.includes('asin=')) recordTime('days', ms);
  else if (['freshness','aggregate','data','targets','inventory'].includes(endpoint)) recordTime(endpoint as Kind, ms);
}

// Approximation of first visible frame. Skip background tabs and interrupted opens.
export function afterPaint(kind:'cloud'|'local'|'detail', start:number, done:()=>void, validSample=()=>true) {
  if (typeof document === 'undefined' || typeof requestAnimationFrame === 'undefined' || document.hidden) return;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      if (!document.hidden && validSample()) recordTime(kind, performance.now()-start);
      done();
    });
  });
  return () => cancelAnimationFrame(frame);
}
