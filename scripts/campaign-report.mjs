/**
 * 投放方式：从领星广告活动报告取手动/自动，再按本期美元广告费拆开。
 * 活动报告里欧洲等站点是当地货币，只用来算比例，不直接加进美元。
 */
import { createClient } from './lingxing-client.mjs';

const COUNTRY = {
    US: '美国', CA: '加拿大', MX: '墨西哥', UK: '英国', GB: '英国', DE: '德国', FR: '法国',
    IT: '意大利', ES: '西班牙', JP: '日本', AU: '澳大利亚', NL: '荷兰', SE: '瑞典', PL: '波兰',
    BE: '比利时', BR: '巴西', IE: '爱尔兰', SG: '新加坡', AE: '阿联酋', SA: '沙特', TR: '土耳其',
};

const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;
let shopCache = { at: 0, shops: [] };
let client;
let tail = Promise.resolve();

function fail(message, status = 502) {
    const error = new Error(message);
    error.status = status;
    error.publicMessage = message;
    return error;
}

function serial(fn) {
    const run = tail.then(fn, fn);
    tail = run.then(() => {}, () => {});
    return run;
}

function listOf(result) {
    if (Array.isArray(result)) return result;
    if (Array.isArray(result?.data)) return result.data;
    if (Array.isArray(result?.list)) return result.list;
    return [];
}

function money(value) {
    if (value == null || value === '' || value === '--') return null;
    const n = Number(String(value).replace(/[$,€£¥,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
}

function count(value) {
    const n = money(value);
    return n == null ? null : n;
}

function modeOf(value) {
    const text = String(value ?? '').trim().toLowerCase();
    if (text === 'auto' || text === 'automatic' || text === '自动') return '自动';
    if (text === 'manual' || text === '手动') return '手动';
    return '未标注';
}

function countryName(value) {
    const text = String(value || '').trim();
    return COUNTRY[text.toUpperCase()] || text;
}

function validDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(value + 'T00:00:00Z'));
}

export function parseShopSpend(raw) {
    const spendBySid = new Map();
    const text = String(raw || '').trim();
    if (!text) return spendBySid;
    const parts = text.split(',');
    if (parts.length > 200) throw fail('店铺数量过多，请缩小筛选范围', 400);
    for (const part of parts) {
        const cut = part.lastIndexOf(':');
        const sid = part.slice(0, cut).trim();
        const spend = Number(part.slice(cut + 1));
        if (!/^\d{1,20}$/.test(sid) || !Number.isFinite(spend) || spend < 0 || spend > 1e9) {
            throw fail('店铺广告费参数无效', 400);
        }
        spendBySid.set(sid, (spendBySid.get(sid) || 0) + spend);
    }
    return spendBySid;
}

export function allocateCampaignUsd({ shops, campaigns, spendBySid, to }) {
    const sidByProfile = new Map();
    const shopBySid = new Map();
    for (const shop of shops || []) {
        if (shop?.profile_id == null || shop?.sid == null) continue;
        const sid = String(shop.sid);
        sidByProfile.set(String(shop.profile_id), sid);
        shopBySid.set(sid, shop);
    }
    const bySid = new Map();
    for (const row of campaigns || []) {
        if (row?.campaign_id == null || row?.name == null || row.name === '') continue;
        const sid = sidByProfile.get(String(row.profile_id));
        if (!sid || !spendBySid.has(sid)) continue;
        const localSpend = money(row.spends);
        if (!(localSpend > 0)) continue;
        const id = String(row.profile_id) + '/' + String(row.campaign_id);
        if (!bySid.has(sid)) bySid.set(sid, new Map());
        if (!bySid.get(sid).has(id)) bySid.get(sid).set(id, row);
    }
    const lines = [];
    for (const [sid, usd] of spendBySid) {
        if (!(usd > 0)) continue;
        const list = [...(bySid.get(sid)?.values() || [])];
        const meta = shopBySid.get(sid) || {};
        const shopName = list[0]?.store_name || meta.alias || meta.store_name || meta.name || '';
        const country = countryName(list[0]?.store_country || meta.country || '');
        const localTotal = list.reduce((sum, row) => sum + (money(row.spends) || 0), 0);
        if (!(localTotal > 0)) {
            lines.push({
                date: to, asin: '', sid, shop: shopName, country, currency: 'USD',
                campaign: '领星未返回活动', mode: '未标注', spend: usd, output: null, orders: null,
            });
            continue;
        }
        for (const row of list) {
            const localSpend = money(row.spends);
            const localSales = money(row.sales);
            const spend = usd * (localSpend / localTotal);
            const output = localSales == null ? null : spend * (localSales / localSpend);
            lines.push({
                date: to,
                asin: '',
                sid,
                shop: row.store_name || shopName,
                country: countryName(row.store_country || country),
                currency: 'USD',
                campaign: String(row.name),
                mode: modeOf(row.targeting_type),
                spend,
                output,
                orders: count(row.orders),
            });
        }
    }
    return lines;
}

async function lingxing() {
    if (!client) client = createClient({ intervalMs: 1200 });
    return client;
}

async function authShops(api) {
    if (shopCache.shops.length && Date.now() - shopCache.at < CACHE_MS) return shopCache.shops;
    const shops = listOf(await api.call('ad_auth_shops'));
    if (!shops.length) throw fail('领星没有返回已授权的广告店铺');
    shopCache = { at: Date.now(), shops };
    return shops;
}

async function readCampaigns(api, profiles, from, to) {
    const campaigns = [];
    const seen = new Set();
    let page = 1;
    let filtered = Infinity;
    while (page <= 40) {
        const data = await api.call('ad_campaign_report', {
            report_date: `${from} - ${to}`,
            profile_ids: profiles,
            page,
            length: 1000,
            sort_field: 'spends',
            sort_type: 'desc',
        });
        const rows = listOf(data);
        const total = Number(data?.recordsFiltered);
        if (Number.isFinite(total) && total >= 0) filtered = total;
        let added = 0;
        for (const row of rows) {
            if (row?.campaign_id == null || row?.name == null) continue;
            const id = String(row.profile_id) + '/' + String(row.campaign_id);
            if (seen.has(id)) continue;
            seen.add(id);
            campaigns.push(row);
            added += 1;
        }
        if (!rows.length || rows.length < 1000 || added === 0 || campaigns.length >= filtered) break;
        page += 1;
    }
    if (page > 40) throw fail('这段时间的广告活动太多，请改成更短的日期', 400);
    return campaigns;
}

export async function fetchCampaignLines({ from, to, shops }) {
    if (!validDate(from) || !validDate(to) || from > to) throw fail('日期范围无效', 400);
    const days = (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000 + 1;
    if (days > 92) throw fail('投放方式一次最多看 92 天，请缩短日期', 400);
    const spendBySid = parseShopSpend(shops);
    if (!spendBySid.size) return [];
    const key = `${from}|${to}|${[...spendBySid].map(([sid, spend]) => sid + ':' + spend.toFixed(2)).sort().join(',')}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.lines;
    const lines = await serial(async () => {
        const again = cache.get(key);
        if (again && Date.now() - again.at < CACHE_MS) return again.lines;
        const api = await lingxing();
        const auth = await authShops(api);
        const wanted = new Set(spendBySid.keys());
        const profiles = [...new Set(auth.filter(shop => wanted.has(String(shop.sid))).map(shop => String(shop.profile_id)).filter(Boolean))];
        if (!profiles.length) throw fail('当前店铺没有对应的领星广告授权');
        const campaigns = await readCampaigns(api, profiles, from, to);
        if (!campaigns.length) throw fail('领星没有返回这段时间的广告活动');
        const allocated = allocateCampaignUsd({ shops: auth, campaigns, spendBySid, to });
        cache.set(key, { at: Date.now(), lines: allocated });
        return allocated;
    });
    return lines;
}
