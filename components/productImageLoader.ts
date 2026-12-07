type ImageRow = { asin: string; image_url: string };

export const normalizeImageAsin = (value?: string | null): string | null => {
    const asin = value?.trim().toUpperCase() || '';
    return /^[A-Z0-9]{10}$/.test(asin) ? asin : null;
};

export const httpsImageUrl = (value?: string | null): string | null => {
    if (!value || value.length > 2000) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch {
        return null;
    }
};

export function createProductImageLoader(apiUrl: string, token: string) {
    const batchSize = 80;
    const cache = new Map<string, { result: Promise<string | null>; expires: number }>();
    const pending = new Map<string, (url: string | null) => void>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;

    const flush = async () => {
        timer = undefined;
        busy = true;
        const current = [...pending].slice(0, batchSize);
        current.forEach(([asin]) => pending.delete(asin));
        const images = new Map<string, string>();
        let ok = false;
        try {
            const response = await fetch(apiUrl + '/api/product-images?asins=' + current.map(([asin]) => asin).join(','), {
                headers: { Authorization: 'Bearer ' + token },
                signal: AbortSignal.timeout(5000),
            });
            if (response.ok) {
                const payload = await response.json() as { rows: ImageRow[] };
                for (const row of payload.rows) {
                    const asin = normalizeImageAsin(row.asin), url = httpsImageUrl(row.image_url);
                    if (asin && url) images.set(asin, url);
                }
                ok = true;
            }
        } catch { /* The thumbnail can continue with its external fallback. */ }
        for (const [asin, resolve] of current) {
            const entry = cache.get(asin);
            if (!ok) cache.delete(asin);
            else if (entry) entry.expires = Date.now() + 5 * 60 * 1000;
            resolve(images.get(asin) ?? null);
        }
        busy = false;
        if (pending.size) schedule();
    };

    function schedule() {
        if (!busy && timer === undefined) timer = setTimeout(() => { void flush(); }, 35);
    }

    return (value: string): Promise<string | null> => {
        const asin = normalizeImageAsin(value);
        if (!asin) return Promise.resolve(null);
        const cached = cache.get(asin);
        if (cached && cached.expires > Date.now()) return cached.result;
        const result = new Promise<string | null>(resolve => pending.set(asin, resolve));
        if (cache.size >= 2000) {
            for (const [older, entry] of cache) {
                if (Number.isFinite(entry.expires)) { cache.delete(older); break; }
            }
        }
        cache.set(asin, { result, expires: Infinity });
        schedule();
        return result;
    };
}
