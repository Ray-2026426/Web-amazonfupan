/**
 * 专题分析：按商品和日期从领星读取退货、评论、搜索词。
 * 结果只返回给当前浏览器，不写入云端。
 */
import { createClient } from './lingxing-client.mjs';

const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;
let shopCache = { at: 0, shops: [] };
let client;
let tail = Promise.resolve();

const REASONS = {
    UNWANTED_ITEM: '不想要 / 改变主意',
    NOT_AS_DESCRIBED: '与描述不符',
    UNDELIVERABLE_UNKNOWN: '无法投递（物流）',
    UNDELIVERABLE_REFUSED: '买家拒收',
    ORDERED_WRONG_ITEM: '买家拍错商品',
    DEFECTIVE: '产品存在缺陷',
    QUALITY_UNACCEPTABLE: '质量不达预期',
    UNAUTHORIZED_PURCHASE: '未授权购买',
    MISSED_ESTIMATED_DELIVERY: '物流配送延迟',
    FOUND_BETTER_PRICE: '找到更低价格',
    NO_REASON_GIVEN: '未填写官方原因',
    NEVER_ARRIVED: '包裹未送达',
    DAMAGED_BY_FC: 'FBA 仓库损坏',
    DAMAGED_BY_CARRIER: '承运商运输损坏',
    APPAREL_TOO_SMALL: '尺寸偏小',
    APPAREL_TOO_LARGE: '尺寸偏大',
    STYLE_NOT_AS_EXPECTED: '款式与预期不符',
    MISSING_PARTS: '缺少配件',
    POOR_FIT: '穿戴或适配不合适',
    WRONG_ITEM: '收到错误商品',
    NOT_COMPATIBLE: '型号或接口不兼容',
    DAMAGED_BY_VENDOR: '供货环节损坏',
    DAMAGED_BY_CUSTOMER: '买家损坏',
    DEAD_ON_ARRIVAL: '到货即无法使用',
    EXCESSIVE_INSTALLATION: '安装/使用太复杂',
    REFUND_WITHOUT_RETURN: '仅退款未退货',
};

const NOTE_RULES = [
    ['尺寸偏小', /too small|runs? small|smaller than|偏小|太小|比预期小/i],
    ['尺寸偏大', /too (?:big|large)|runs? large|larger than|偏大|太大|比预期大/i],
    ['型号或接口不兼容', /incompatible|not compatible|doesn.t fit|不兼容|装不上|型号不匹配/i],
    ['实物与图片色差', /colou?r.{0,22}(?:different|darker|lighter|not as)|色差|颜色不[对符同]/i],
    ['材质与预期不符', /plastic instead of|材质不符|以为是(?:金属|实木|纯棉)/i],
    ['缺少配件或零件', /missing (?:the |a |some )?(?:parts?|pieces?|screws?)|缺件|少件|配件不全/i],
    ['组装困难', /(?:hard|difficult|impossible) to (?:assemble|install)|安装困难|难安装/i],
    ['密封不严或漏水', /\bleaks?\b|leaking|漏水|渗水|密封不严/i],
    ['断裂或开裂', /\b(?:cracked|snapped|broke)\b|断裂|裂开|开裂/i],
    ['生锈或腐蚀', /\b(?:rusted|rusty|rusting)\b|生锈|锈斑/i],
    ['刺鼻气味或异味', /smells? (?:bad|awful|terrible)|异味|刺鼻/i],
    ['到货有污渍或使用痕迹', /arrived (?:dirty|used|stained)|有污渍|收到旧货|二手货/i],
    ['实收款式或商品错误', /wrong (?:item|product|size)|发错货|收到的型号不对/i],
    ['无法充电或开机', /won.t charg|无法充电|不开机|无法开机/i],
    ['功能失效', /doesn.t work|stopped working|无法使用|不能用/i],
    ['商品破损', /\b(?:broken|damaged)\b|破损|坏了/i],
    ['实物与详情描述不符', /not as described|描述不符|货不对板/i],
    ['找到更低价格', /found (?:a )?(?:better price|cheaper)|价格更低/i],
    ['改变主意或不再需要', /changed (?:my )?mind|no longer need|不需要|改变主意/i],
    ['买家误选款式或规格', /ordered (?:the )?wrong|买错|拍错/i],
];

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

function validDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !Number.isNaN(Date.parse(value + 'T00:00:00Z'));
}

function addDays(iso, delta) {
    return new Date(Date.parse(iso + 'T00:00:00Z') + delta * 86400000).toISOString().slice(0, 10);
}

function dayCount(from, to) {
    return (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000 + 1;
}

function text(value) {
    return String(value ?? '').trim();
}

function asinOf(value) {
    const raw = text(value).toUpperCase();
    return /^[A-Z0-9]{10}$/.test(raw) ? raw : '';
}

function num(value) {
    if (value == null || value === '' || value === '--') return null;
    const n = Number(String(value).replace(/[$,€£¥,\s%]/g, ''));
    return Number.isFinite(n) ? n : null;
}

function listOf(result) {
    if (Array.isArray(result)) return result;
    if (Array.isArray(result?.list)) return result.list;
    if (Array.isArray(result?.data)) return result.data;
    if (Array.isArray(result?.data?.list)) return result.data.list;
    if (Array.isArray(result?.data?.data)) return result.data.data;
    return [];
}

function imageUrl(raw) {
    const url = text(raw);
    if (!url) return '';
    return url.replace(/\._SL\d+_\./i, '._SL500_.').replace(/\._SS\d+_\./i, '._SL500_.');
}

function reasonLabel(code) {
    const key = text(code).toUpperCase();
    return REASONS[key] || (key ? key : '未填写官方原因');
}

function themesOf(raw) {
    const note = text(raw);
    if (!note) return [];
    return NOTE_RULES.filter(([, pattern]) => pattern.test(note)).map(([label]) => label);
}

function groupThemes(items, pick) {
    const map = new Map();
    for (const item of items) {
        const labels = themesOf(pick(item));
        const used = labels.length ? labels : (text(pick(item)) ? ['其他原话'] : []);
        for (const label of used) {
            if (!map.has(label)) map.set(label, { theme: label, count: 0, samples: [] });
            const row = map.get(label);
            row.count += 1;
            if (row.samples.length < 3 && text(pick(item))) row.samples.push(text(pick(item)));
        }
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
}

function median(values) {
    const list = values.filter(n => Number.isFinite(n)).sort((a, b) => a - b);
    if (!list.length) return null;
    const mid = Math.floor(list.length / 2);
    return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

function rate(part, whole) {
    if (!(whole > 0) || part == null) return null;
    return Math.round((part / whole) * 10000) / 100;
}

function sumRange(byDate, start, days) {
    let sum = 0;
    let covered = 0;
    for (let i = 0; i < days; i += 1) {
        const date = addDays(start, i);
        if (byDate.has(date)) {
            sum += byDate.get(date);
            covered += 1;
        }
    }
    return { sum, covered };
}

export function parseTopicQuery(input = {}) {
    const kind = text(input.kind);
    if (kind === 'shops') return { kind };
    if (!['returns', 'reviews', 'terms'].includes(kind)) throw fail('请选择退货、评论或搜索词', 400);
    const field = text(input.field) || 'parent_asin';
    if (!['parent_asin', 'asin', 'local_name'].includes(field)) throw fail('请按父体、子体或品名查询', 400);
    const value = text(input.value);
    if (!value) throw fail('请填写父体 ASIN、子体 ASIN 或品名', 400);
    if ((field === 'parent_asin' || field === 'asin') && !asinOf(value)) throw fail('ASIN 需为 10 位字母或数字', 400);
    const from = text(input.from);
    const to = text(input.to);
    if (!validDate(from) || !validDate(to) || from > to) throw fail('日期范围无效', 400);
    const days = dayCount(from, to);
    if (kind === 'terms' && days > 31) throw fail('搜索词一次最多看 31 天，请缩短日期', 400);
    if (kind !== 'terms' && days > 92) throw fail('一次最多看 92 天，请缩短日期', 400);
    const sid = text(input.sid);
    if (kind === 'terms' && !/^\d{1,20}$/.test(sid)) throw fail('搜索词需要先选店铺', 400);
    return { kind, field, value: field === 'local_name' ? value : asinOf(value), from, to, sid };
}

export function mapAfterSales(orders, wanted) {
    const allow = wanted?.size ? wanted : null;
    const rows = [];
    const seen = new Set();
    for (const order of orders || []) {
        const items = Array.isArray(order.itemList) ? order.itemList : Array.isArray(order.item_list) ? order.item_list : [];
        const purchase = text(order.purchaseTime || order.purchase_time).slice(0, 10);
        const interval = num(order.intervalDays ?? order.interval_days);
        for (const item of items) {
            const asin = asinOf(item.asin);
            if (allow && asin && !allow.has(asin)) continue;
            const date = text(item.afterTime || item.after_time || order.dealTime || order.afterTime).slice(0, 10);
            const kindText = text(item.afterType || item.after_type);
            const kind = /换货|exchange/i.test(kindText) ? 'exchange' : /退款|refund/i.test(kindText) && !/退货|return/i.test(kindText) ? 'refund_only' : 'return';
            const qty = Math.max(1, num(item.afterQuantity ?? item.after_quantity) || 1);
            const id = text(item.md5New || item.md5 || item.fid) || [order.amazonOrderId, asin, date, kind, qty].join('|');
            if (seen.has(id)) continue;
            seen.add(id);
            rows.push({
                date,
                purchaseDate: /^\d{4}-\d{2}-\d{2}$/.test(purchase) ? purchase : '',
                intervalDays: interval,
                asin,
                msku: text(item.msku),
                name: text(item.localName || item.itemName || item.title),
                quantity: qty,
                reason: text(item.afterReason) || (kind === 'refund_only' ? 'REFUND_WITHOUT_RETURN' : 'NO_REASON_GIVEN'),
                note: text(item.buyersNote || item.buyers_note),
                kind,
                shop: text(order.sellerCountry || order.seller_country),
            });
        }
    }
    return rows;
}

export function mapReviews(list) {
    const rows = [];
    const seen = new Set();
    for (const item of list || []) {
        const id = text(item.review_id || item.id) || [item.asin, item.review_date, item.last_title, item.last_content].join('|');
        if (seen.has(id)) continue;
        seen.add(id);
        const star = num(item.last_star ?? item.star);
        rows.push({
            id,
            asin: asinOf(item.asin),
            star,
            title: text(item.last_title || item.title),
            content: text(item.last_content || item.content),
            date: text(item.review_date || item.review_time || item.create_time).slice(0, 10),
        });
    }
    return rows;
}

export function mapTerms(list, type) {
    const rows = [];
    for (const item of list || []) {
        const query = text(item.key || item.query || item.search_term || item.keyword);
        if (!query) continue;
        const spend = num(item.spends ?? item.spend ?? item.cost);
        const orders = num(item.direct_orders ?? item.orders ?? item.ad_units);
        const sales = num(item.sales ?? item.attributed_sales);
        const clicks = num(item.clicks);
        rows.push({
            query,
            type,
            spend,
            orders,
            sales,
            clicks,
            acos: spend != null && sales > 0 ? Math.round((spend / sales) * 10000) / 100 : null,
        });
    }
    return rows;
}

export function analyzeReturns({ records, dailySales, children, from, to, gaps = [] }) {
    const returns = records.filter(row => row.kind !== 'exchange');
    const returnUnits = returns.filter(row => row.kind === 'return').reduce((sum, row) => sum + row.quantity, 0);
    const refundOnlyUnits = returns.filter(row => row.kind === 'refund_only').reduce((sum, row) => sum + row.quantity, 0);
    const salesByDate = new Map();
    const salesByAsin = new Map();
    for (const point of dailySales || []) {
        if (point.date >= from && point.date <= to) {
            salesByDate.set(point.date, (salesByDate.get(point.date) || 0) + (point.units || 0));
            if (point.asin) salesByAsin.set(point.asin, (salesByAsin.get(point.asin) || 0) + (point.units || 0));
        }
    }
    const salesUnits = [...salesByDate.values()].reduce((sum, n) => sum + n, 0);
    const salesKnown = (dailySales || []).length > 0;
    const intervals = returns.map(row => row.intervalDays).filter(n => n != null && n >= 0);
    const medianDays = median(intervals);
    const lagDays = medianDays == null ? null : Math.round(medianDays);
    let lagSales = null;
    if (lagDays != null && salesKnown) {
        const allSales = new Map();
        for (const point of dailySales) allSales.set(point.date, (allSales.get(point.date) || 0) + (point.units || 0));
        const lagged = sumRange(allSales, addDays(from, -lagDays), dayCount(from, to));
        lagSales = lagged.covered ? lagged.sum : null;
    }
    const naiveRate = salesKnown ? rate(returnUnits, salesUnits) : null;
    const lagRate = lagSales != null ? rate(returnUnits, lagSales) : null;

    const span = dayCount(from, to);
    const half = Math.max(1, Math.floor(span / 2));
    const recentStart = addDays(from, half);
    const countUnits = (start, end, kind) => returns.filter(row => row.date >= start && row.date <= end && (!kind || row.kind === kind)).reduce((sum, row) => sum + row.quantity, 0);
    const salesIn = (start, end) => {
        let sum = 0;
        for (const [date, units] of salesByDate) if (date >= start && date <= end) sum += units;
        return sum;
    };
    const priorSales = salesIn(from, addDays(recentStart, -1));
    const recentSales = salesIn(recentStart, to);
    const priorReturns = countUnits(from, addDays(recentStart, -1), 'return');
    const recentReturns = countUnits(recentStart, to, 'return');
    const priorNaive = priorSales > 0 ? priorReturns / priorSales : 0;
    const recentNaive = recentSales > 0 ? recentReturns / recentSales : 0;
    let priorLagSales = priorSales;
    let recentLagSales = recentSales;
    if (lagDays != null && salesKnown) {
        const allSales = new Map();
        for (const point of dailySales) allSales.set(point.date, (allSales.get(point.date) || 0) + (point.units || 0));
        priorLagSales = sumRange(allSales, addDays(from, -lagDays), half).sum || priorSales;
        recentLagSales = sumRange(allSales, addDays(recentStart, -lagDays), span - half).sum || recentSales;
    }
    const priorLag = priorLagSales > 0 ? priorReturns / priorLagSales : priorNaive;
    const recentLag = recentLagSales > 0 ? recentReturns / recentLagSales : recentNaive;
    const salesChange = priorSales > 0 ? (recentSales / Math.max(1, span - half) - priorSales / half) / (priorSales / half) : 0;
    let verdict = { code: 'stable', label: '退货率和销量大体匹配', explanation: '按当前记录看，退货率没有被销量涨跌明显带偏。' };
    if (salesKnown && lagDays != null && salesChange <= -0.18 && recentNaive > recentLag * 1.22 && recentLag <= Math.max(priorLag * 1.22, priorLag + 0.008)) {
        verdict = {
            code: 'illusion',
            label: '销量下降把退货率抬高了',
            explanation: `后半段销量比前半段少，当期退货率看起来升到 ${rate(recentReturns, recentSales) ?? '—'}%。这些退货多半对应约 ${lagDays} 天前卖出的货，按那时的销量对齐后约为 ${rate(recentReturns, recentLagSales) ?? '—'}%，不能直接当成退货变差。`,
        };
    } else if (salesKnown && recentLag - priorLag >= 0.01 && recentLag >= priorLag * 1.22) {
        verdict = {
            code: 'worse',
            label: '对齐销量后，退货率仍在升高',
            explanation: `按约 ${lagDays ?? '若干'} 天退货周期对齐后，后半段退货率仍高于前半段。需要核对近期到货批次、差评和页面改动。`,
        };
    }

    const reasonMap = new Map();
    for (const row of returns) {
        const label = reasonLabel(row.reason);
        reasonMap.set(label, (reasonMap.get(label) || 0) + row.quantity);
    }
    const reasons = [...reasonMap].map(([reason, units]) => ({ reason, units, share: rate(units, returnUnits + refundOnlyUnits) })).sort((a, b) => b.units - a.units);

    const childSalesTotal = [...salesByAsin.values()].reduce((sum, n) => sum + n, 0) || salesUnits;
    const childReturn = new Map();
    for (const row of returns.filter(item => item.kind === 'return')) childReturn.set(row.asin, (childReturn.get(row.asin) || 0) + row.quantity);
    const childRows = (children || []).map(child => {
        const sales = salesByAsin.get(child.asin) ?? child.salesUnits ?? null;
        const units = childReturn.get(child.asin) || 0;
        const salesShare = sales != null && childSalesTotal > 0 ? sales / childSalesTotal : null;
        const returnShare = returnUnits > 0 ? units / returnUnits : null;
        return {
            asin: child.asin,
            name: child.name,
            imageUrl: child.imageUrl,
            salesUnits: sales,
            returnUnits: units,
            salesShare: salesShare == null ? null : Math.round(salesShare * 1000) / 10,
            returnShare: returnShare == null ? null : Math.round(returnShare * 1000) / 10,
            disparity: salesShare && returnShare != null ? Math.round((returnShare / salesShare) * 100) / 100 : null,
        };
    }).sort((a, b) => (b.returnUnits || 0) - (a.returnUnits || 0));

    return {
        totals: {
            returnUnits,
            refundOnlyUnits,
            salesUnits: salesKnown ? salesUnits : null,
            naiveRate,
            lagRate,
            medianDays: lagDays,
            lagSales,
        },
        verdict,
        reasons,
        notes: groupThemes(returns.filter(row => row.note), row => row.note),
        noteLines: returns.filter(row => row.note).slice(0, 40).map(row => ({ date: row.date, asin: row.asin, note: row.note })),
        children: childRows,
        gaps,
    };
}

export function analyzeReviews(reviews) {
    const good = reviews.filter(row => row.star >= 4);
    const mid = reviews.filter(row => row.star === 3);
    const bad = reviews.filter(row => row.star > 0 && row.star <= 2);
    const stars = reviews.map(row => row.star).filter(n => n > 0);
    return {
        totals: {
            count: reviews.length,
            good: good.length,
            mid: mid.length,
            bad: bad.length,
            avgStar: stars.length ? Math.round((stars.reduce((sum, n) => sum + n, 0) / stars.length) * 10) / 10 : null,
        },
        problems: groupThemes(bad, row => [row.title, row.content].filter(Boolean).join(' ')),
        good: good.slice(0, 20),
        bad: bad.slice(0, 30),
        mid: mid.slice(0, 10),
    };
}

export function analyzeTerms(rows) {
    const merged = new Map();
    for (const row of rows) {
        const key = row.query.toLowerCase();
        const current = merged.get(key) || { query: row.query, spend: 0, orders: 0, sales: 0, clicks: 0, spendMissing: false, ordersMissing: false, types: new Set() };
        if (row.spend == null) current.spendMissing = true;
        else current.spend += row.spend;
        if (row.orders == null) current.ordersMissing = true;
        else current.orders += row.orders;
        if (row.sales != null) current.sales += row.sales;
        if (row.clicks != null) current.clicks += row.clicks;
        current.types.add(row.type);
        merged.set(key, current);
    }
    const terms = [...merged.values()].map(row => ({
        query: row.query,
        type: [...row.types].join('/'),
        spend: row.spendMissing ? null : row.spend,
        orders: row.ordersMissing ? null : row.orders,
        sales: row.sales,
        clicks: row.clicks,
        acos: !row.spendMissing && row.sales > 0 ? Math.round((row.spend / row.sales) * 10000) / 100 : null,
    })).sort((a, b) => (b.spend || 0) - (a.spend || 0));
    const waste = terms.filter(row => row.spend > 0 && row.orders === 0);
    const spend = terms.every(row => row.spend == null) ? null : terms.reduce((sum, row) => sum + (row.spend || 0), 0);
    const orders = terms.every(row => row.orders == null) ? null : terms.reduce((sum, row) => sum + (row.orders || 0), 0);
    return {
        totals: {
            spend,
            orders,
            sales: terms.reduce((sum, row) => sum + (row.sales || 0), 0),
            wasteSpend: waste.reduce((sum, row) => sum + (row.spend || 0), 0),
            wasteCount: waste.length,
        },
        terms: terms.slice(0, 80),
        waste: waste.slice(0, 40),
    };
}

async function lingxing() {
    if (!client) client = createClient({ intervalMs: 1200 });
    return client;
}

async function listingRows(api, field, value) {
    const data = await api.call('erp_listing', {
        offset: 0,
        length: 100,
        pvi_ids: '',
        search_field: field,
        search_value: [value],
        exact_search: field === 'local_name' ? '0' : '1',
    });
    return listOf(data);
}

function childFromListing(row) {
    const asin = asinOf(row.asin);
    if (!asin) return null;
    const variants = Array.isArray(row.variant_text) ? row.variant_text.map(item => text(item.attr_value)).filter(Boolean) : [];
    const localName = text(row.local_name);
    return {
        asin,
        parentAsin: asinOf(row.parent_asin),
        name: variants.length ? variants.join(' / ') : (localName || text(row.item_name) || asin),
        title: text(row.item_name),
        imageUrl: imageUrl(row.small_image_url),
        sid: text(row.store_id || row.sid),
        volume: num(row.thirty_volume) || 0,
        salesUnits: null,
    };
}

async function resolveProduct(api, query) {
    let field = query.field;
    let value = query.value;
    let rows = await listingRows(api, field, value);
    if (field === 'parent_asin' && !rows.length) {
        const probe = await listingRows(api, 'asin', value);
        const parent = asinOf(probe[0]?.parent_asin);
        if (parent) {
            field = 'parent_asin';
            value = parent;
            rows = await listingRows(api, 'parent_asin', parent);
        } else {
            rows = probe;
        }
    }
    const children = [];
    const seen = new Set();
    for (const row of rows) {
        const child = childFromListing(row);
        if (!child || seen.has(child.asin)) continue;
        seen.add(child.asin);
        children.push(child);
    }
    if (field === 'asin' && !children.length) children.push({ asin: value, parentAsin: '', name: value, title: '', imageUrl: '', sid: '', volume: 0, salesUnits: null });
    const parentAsin = field === 'parent_asin' ? value : (children.find(child => child.parentAsin)?.parentAsin || '');
    const hottest = [...children].sort((a, b) => b.volume - a.volume)[0];
    return {
        field,
        value,
        parentAsin,
        title: hottest?.title || children[0]?.title || value,
        imageUrl: hottest?.imageUrl || '',
        sid: hottest?.sid || children.find(child => child.sid)?.sid || '',
        children,
    };
}

function salesPoints(list) {
    const points = [];
    for (const row of list || []) {
        const asinArr = Array.isArray(row.asin) ? row.asin : [];
        const asin = asinOf(asinArr[0]?.asin || row.asin);
        const trend = row.trend_data?.main || row.trendData?.main || {};
        for (const [date, cell] of Object.entries(trend)) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
            const units = num(cell?.value ?? cell);
            if (units == null) continue;
            points.push({ date, asin, units });
        }
    }
    return points;
}

async function readSales(api, product, from, to) {
    const searchField = product.parentAsin && product.field !== 'asin' ? 'parent_asin' : (product.field === 'local_name' ? 'local_name' : product.field);
    const searchValue = searchField === 'parent_asin' ? product.parentAsin : product.value;
    const data = await api.call('amazon_sales_stat_product_list', {
        queryType: 'volume',
        groupType: 'asin',
        filterDateType: 'day',
        startDate: addDays(from, -30),
        endDate: to,
        page: 1,
        pageSize: 200,
        searchField,
        searchValue,
    });
    return salesPoints(listOf(data));
}

async function readAfterSales(api, product, from, to) {
    const asins = product.children.map(child => child.asin).filter(Boolean);
    const searchField = asins.length ? 'asin' : (product.field === 'local_name' ? 'localName' : 'asin');
    const searchValue = asins.length ? asins.slice(0, 30).join(',') : product.value;
    const orders = [];
    let incomplete = false;
    for (let pageNo = 1; pageNo <= 6; pageNo += 1) {
        const data = await api.call('amazon_after_sales_order_list', {
            startDate: from,
            endDate: to,
            searchFieldTime: '1',
            afterType: '1,2',
            deliveryType: '',
            pageNo,
            pageSize: 200,
            searchField,
            searchValue,
            multiple: searchValue.includes(','),
        });
        const page = listOf(data);
        orders.push(...page);
        const last = data?.isLast === true || data?.data?.isLast === true || page.length < 200;
        if (last) break;
        if (pageNo === 6) incomplete = true;
    }
    return { records: mapAfterSales(orders, new Set(asins)), incomplete };
}

async function readReviews(api, product, query) {
    const searchField = query.field === 'local_name' ? 'local_name' : (product.parentAsin && query.field !== 'asin' ? 'parent_asin' : 'asin');
    const searchValue = searchField === 'parent_asin' ? product.parentAsin : (searchField === 'asin' ? (product.children[0]?.asin || query.value) : query.value);
    const reviews = [];
    let incomplete = false;
    for (let page = 0; page < 4; page += 1) {
        const data = await api.call('customer_review_detail_list', {
            search_field: searchField,
            search_value: searchValue,
            start_date: query.from,
            end_date: query.to,
            date_field: 'review_time',
            offset: page * 200,
            length: 200,
        });
        const list = listOf(data);
        reviews.push(...mapReviews(list));
        const total = num(data?.total);
        if (!list.length || list.length < 200 || (total != null && reviews.length >= total)) break;
        if (page === 3) incomplete = true;
    }
    return { reviews, incomplete };
}

async function authShops(api) {
    if (shopCache.shops.length && Date.now() - shopCache.at < CACHE_MS) return shopCache.shops;
    const shops = listOf(await api.call('ad_auth_shops')).map(shop => ({
        sid: text(shop.sid),
        name: text(shop.alias || shop.store_name || shop.name || shop.seller_simple_name),
        country: text(shop.country || shop.country_code),
        profileId: text(shop.profile_id),
    })).filter(shop => shop.sid);
    if (!shops.length) throw fail('领星没有返回已授权的广告店铺');
    shopCache = { at: Date.now(), shops };
    return shops;
}

async function readTerms(api, product, query) {
    const asins = [...product.children].sort((a, b) => b.volume - a.volume).map(child => child.asin).filter(Boolean).slice(0, 10);
    if (!asins.length) throw fail('没有找到可查询的子体 ASIN，请改填子体或核对品名', 400);
    const gaps = [];
    if (product.children.length > 10) gaps.push('这个父体超过 10 个子体，搜索词先看近 30 天销量最高的 10 个。');
    const rows = [];
    for (const type of ['sp', 'sb']) {
        for (let page = 1; page <= 3; page += 1) {
            const data = await api.call('advertising_ad_analyze_keyword', {
                sid: query.sid,
                asin: asins,
                sponsored_type: type,
                start_date: query.from,
                end_date: query.to,
                page,
                limit: 200,
            });
            const list = listOf(data);
            rows.push(...mapTerms(list, type.toUpperCase()));
            if (list.length < 200) break;
        }
    }
    return { rows, gaps, asins };
}

export async function fetchTopicShops() {
    return serial(async () => authShops(await lingxing()));
}

export async function fetchTopic(input) {
    const query = parseTopicQuery(input);
    if (query.kind === 'shops') return { shops: await fetchTopicShops() };
    const key = [query.kind, query.field, query.value, query.from, query.to, query.sid || ''].join('|');
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.report;
    const report = await serial(async () => {
        const again = cache.get(key);
        if (again && Date.now() - again.at < CACHE_MS) return again.report;
        const api = await lingxing();
        const product = await resolveProduct(api, query);
        if (query.kind === 'returns') {
            if (query.field === 'parent_asin' && !product.children.length) throw fail('领星没有找到这个父体下的子体，请核对 ASIN', 400);
            const gaps = [];
            if (product.children.length > 30) gaps.push('子体超过 30 个，退货先按前 30 个子体读取。');
            let dailySales = [];
            try { dailySales = await readSales(api, { ...product, field: query.field, value: query.value }, query.from, query.to); }
            catch { gaps.push('这段时间的销量暂时读不到，退货率先不计算。'); }
            const after = await readAfterSales(api, product, query.from, query.to);
            if (after.incomplete) gaps.push('退货记录较多，本次只读了前几页。');
            const salesByAsin = new Map();
            for (const point of dailySales) {
                if (point.date >= query.from && point.date <= query.to && point.asin) {
                    salesByAsin.set(point.asin, (salesByAsin.get(point.asin) || 0) + point.units);
                }
            }
            const children = product.children.map(child => ({ ...child, salesUnits: salesByAsin.has(child.asin) ? salesByAsin.get(child.asin) : child.salesUnits }));
            const hottest = [...children].sort((a, b) => (b.salesUnits || b.volume || 0) - (a.salesUnits || a.volume || 0))[0];
            const analysis = analyzeReturns({ records: after.records, dailySales, children, from: query.from, to: query.to, gaps });
            return {
                kind: 'returns',
                fetchedAt: new Date().toISOString(),
                query,
                product: { ...product, imageUrl: hottest?.imageUrl || product.imageUrl, children },
                ...analysis,
            };
        }
        if (query.kind === 'reviews') {
            const packed = await readReviews(api, product, query);
            return {
                kind: 'reviews',
                fetchedAt: new Date().toISOString(),
                query,
                product,
                incomplete: packed.incomplete,
                gaps: packed.incomplete ? ['评论较多，本次只读了前几页。'] : [],
                ...analyzeReviews(packed.reviews),
            };
        }
        const packed = await readTerms(api, product, query);
        const shops = await authShops(api);
        const shop = shops.find(item => item.sid === query.sid) || { sid: query.sid, name: '', country: '' };
        return {
            kind: 'terms',
            fetchedAt: new Date().toISOString(),
            query,
            product,
            shop,
            gaps: packed.gaps,
            ...analyzeTerms(packed.rows),
        };
    });
    cache.set(key, { at: Date.now(), report });
    return report;
}
