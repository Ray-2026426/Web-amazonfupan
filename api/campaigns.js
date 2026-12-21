import { respond } from '../serverless/supabase.js';
import { fetchCampaignLines } from '../scripts/campaign-report.mjs';

export default function handler(req, res) {
  return respond(req, res, async () => {
    const url = new URL(req.url || '/', 'https://localhost');
    try {
      const lines = await fetchCampaignLines({
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        shops: url.searchParams.get('shops') || '',
      });
      return res.status(200).json({ lines });
    } catch (error) {
      if (error.status === 400) return res.status(400).json({ error: 'invalid_campaign_query', message: error.publicMessage || error.message });
      throw error;
    }
  });
}
