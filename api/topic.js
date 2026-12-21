import { respond } from '../serverless/supabase.js';
import { fetchTopic } from '../scripts/topic-report.mjs';

export default function handler(req, res) {
  return respond(req, res, async () => {
    const url = new URL(req.url || '/', 'https://localhost');
    try {
      const report = await fetchTopic({
        kind: url.searchParams.get('kind'),
        field: url.searchParams.get('field'),
        value: url.searchParams.get('value'),
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        sid: url.searchParams.get('sid'),
      });
      return res.status(200).json(report);
    } catch (error) {
      if (error.status === 400) return res.status(400).json({ error: 'invalid_topic_query', message: error.publicMessage || error.message });
      throw error;
    }
  });
}
