import { archivedRows } from '../serverless/inventory-archive.js';
import { respond, fetchTable } from '../serverless/supabase.js';

/**
 * 每日库存快照（只读）。
 * GET /api/inventory            → 最新一天
 * GET /api/inventory?date=YYYY-MM-DD
 */
export default function handler(req, res) {
  return respond(req, res, async () => {
    const url = new URL(req.url || '/', 'https://localhost');
    let date = url.searchParams.get('date');
    if (!date) {
      const latest = await fetchTable('fact_inventory', { select: 'date', order: 'date.desc' }, 1);
      date = latest[0]?.date || null;
    }
    if (!date) return res.status(200).json({ date: null, count: 0, rows: [] });
    const offset = Number(url.searchParams.get('offset') || 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isSafeInteger(offset) || offset < 0 || (offset && !url.searchParams.has('date'))) {
      return res.status(400).json({ error:'invalid_inventory_page' });
    }
    const size = 1000;
    let total = null;
    const rows = await fetchTable('fact_inventory', {
      select: '*',
      date: `eq.${date}`,
      order: 'sid.asc,msku.asc,asin.asc,fnsku.asc',
    }, size, {offset, onTotal:value=>{ total=value; }});
    if (!rows.length && !total && url.searchParams.has('date')) {
      const snapshot = await archivedRows(date);
      if (snapshot) {
        const page = snapshot.slice(offset,offset+size);
        const next = offset+page.length;
        return res.status(200).json({ date, count:page.length, total:snapshot.length, rows:page,
          nextOffset:next<snapshot.length ? next : null });
      }
    }
    if (rows.some(r=>r.expected_rows!=null && total!=null && Number(r.expected_rows)!==total)) {
      return res.status(503).json({message:'库存快照尚未写完，保留上次完整结果'});
    }
    const next = offset + rows.length;
    const more = total == null ? rows.length === size : next < total;
    if (more && !rows.length) throw Error('库存分页不完整');
    return res.status(200).json({ date, count: rows.length, total, nextOffset:more ? next : null, rows });
  });
}
