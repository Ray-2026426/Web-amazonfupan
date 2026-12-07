import { respond, fetchTable } from '../serverless/supabase.js';

/** Authenticated, bounded ASIN lookups for visible thumbnails. */
export default function handler(req, res) {
  return respond(req, res, async () => {
    const url = new URL(req.url || '/', 'https://localhost');
    const requested = url.searchParams.get('asins');
    if (requested !== null) {
      const asins = [...new Set(requested.split(',').map(asin => asin.trim().toUpperCase()))];
      if (asins.length > 80 || asins.some(asin => !/^[A-Z0-9]{10}$/.test(asin))) {
        return res.status(400).json({ error: 'invalid_asins' });
      }
      const rows = await fetchTable('rpc/lookup_product_image_urls', {
        p_asins: '{' + asins.join(',') + '}',
        order: 'asin.asc',
      }, 80);
      return res.status(200).json({ count: rows.length, rows });
    }
    const [active] = await fetchTable('product_image_imports', { select: 'id', active: 'eq.true' }, 1);
    if (!active) return res.status(200).json({ count: 0, rows: [] });
    const rows = await fetchTable('product_images', {
      select: 'sku,product_name,image_url,asin',
      import_id: 'eq.' + active.id,
      ...(url.searchParams.get('unmapped') === '1' ? { asin: 'is.null' } : {}),
      order: 'id.asc',
    }, 20000);
    return res.status(200).json({ count: rows.length, rows });
  });
}
