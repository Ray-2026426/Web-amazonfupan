import { fetchPage, fetchTable, respond } from '../serverless/supabase.js';

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export default function handler(req, res) {
  return respond(req, res, async () => {
    const url = new URL(req.url || '/', 'https://localhost');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const offset = Number(url.searchParams.get('offset') || '0');
    if (!monthPattern.test(from || '') || !monthPattern.test(to || '') || from > to ||
        !Number.isInteger(offset) || offset < 0 || offset > 100000) {
      return res.status(400).json({ error: 'invalid_target_range' });
    }
    const active = await fetchTable('target_imports', {
      select: 'id,source_filename,expected_rows,activated_at', active: 'eq.true',
    }, 1);
    if (!active.length) return res.status(200).json({ active: false, rows: [], nextOffset: null });
    let total = null;
    const page = await fetchPage('target_rows', [
      ['select', 'row_no,payload'], ['import_id', `eq.${active[0].id}`],
      ['month', `gte.${from}`], ['month', `lte.${to}`], ['order', 'row_no.asc'],
    ], 1000, offset, count => { total = count; });
    if (total == null || offset > total || page.length !== Math.min(1000,total-offset) ||
        page.some((item,i)=>!Number.isSafeInteger(item.row_no) || item.row_no<0 || (i>0 && item.row_no<=page[i-1].row_no))) {
      return res.status(502).json({ error:'target_page_incomplete', message:'目标表分页不完整，请刷新后重试' });
    }
    return res.status(200).json({
      active: true, batch: active[0].id, total,
      firstRow: page[0]?.row_no, lastRow: page.at(-1)?.row_no,
      rows: page.map((item) => item.payload),
      nextOffset: offset + page.length < total ? offset + page.length : null,
      source: active[0].source_filename,
    });
  });
}
