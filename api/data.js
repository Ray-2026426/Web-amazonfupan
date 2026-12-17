import { asDataRow, dataColumns, fetchTable, respond, isValidDate, rangePage, rowsForRange } from '../serverless/supabase.js';

export default function handler(req, res) {
  return respond(req, res, async () => {
    const url = new URL(req.url || '/', 'https://localhost');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    if (!isValidDate(from) || !isValidDate(to) || from > to) {
      return res.status(400).json({ error: 'invalid_date_range', message: '日期范围无效' });
    }
    const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    if (days > 366) return res.status(400).json({ error: 'range_too_large', message: '单次最多查询 366 天' });
    if (url.searchParams.has('sid') || url.searchParams.has('asin')) {
      const sid = url.searchParams.get('sid'), asin = url.searchParams.get('asin');
      if (days > 31 || !/^\d{1,20}$/.test(sid || '') || !/^[A-Z0-9]{10}$/.test(asin || '')) {
        return res.status(400).json({message:'商品查询范围无效'});
      }
      const rows = await fetchTable('fact_daily', [
        ['select', dataColumns('day')], ['order', 'date.asc'], ['date', 'gte.'+from], ['date', 'lte.'+to],
        ['sid', 'eq.'+sid], ['asin', 'eq.'+asin], ['currency', 'eq.'+(process.env.LINGXING_CURRENCY || 'USD')],
      ], days, {rejectIfOverflow:true});
      return res.status(200).json({rows:rows.map(row=>asDataRow(row,'day'))});
    }
    if (url.searchParams.has('offset')) {
      const page = await rangePage(from, to, Number(url.searchParams.get('part') || 0),
        Number(url.searchParams.get('offset')), url.searchParams.get('grain') === 'day');
      return res.status(200).json(page);
    }
    const rows = await rowsForRange(from, to);
    return res.status(200).json({ rows });
  });
}
