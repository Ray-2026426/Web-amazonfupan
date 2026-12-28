import { retryTransient } from './retry-transient.mjs';

export function valueOfAmount(input) {
    if (typeof input === 'number') return Number.isFinite(input) ? input : null;
    if (typeof input !== 'string' || !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(input.trim())) return null;
    const amount = Number(input.replaceAll(',', ''));
    return Number.isFinite(amount) ? amount : null;
}

import { isPlaceholderAsin } from '../../shared/asin.mjs';

// The profit endpoint can return either a single sid or an array of sids.
// "-" / "—" 是领星的空编号，不能当成真实 ASIN。
export function orderIdentity(row) {
    const values=v=>[v].flat().filter(v=>v!=null&&String(v).trim()).map(v=>String(v).trim());
    const prices=Array.isArray(row.price_list)?row.price_list:[];
    const ids=new Set([...values(row.sid),...values(row.sids),...prices.flatMap(p=>values(p.sid))]);
    const asins=new Set([...values(row.asin),...prices.flatMap(p=>values(p.asin))].filter(v=>!isPlaceholderAsin(v)));
    const sid=ids.size===1?[...ids][0]:null;
    return {sid:sid&&/^\d+$/.test(sid)?sid:null,asin:asins.size===1?[...asins][0]:null,
        shopCount:ids.size,asinCount:asins.size};
}

export async function fetchByShop(shops, fetchOne, retryOptions) {
    const list = [];
    const total_sum = { amount: 0, gross_profit: 0 };
    const seen = new Set();
    for (const shop of shops) {
        const sid = String(shop.id);
        if (!shop.id || seen.has(sid)) throw new Error('订单利润店铺 ID 缺失或重复');
        seen.add(sid);
        // 重取当前店铺的完整报表。只有取齐分页的那次才会进入归档和汇总。
        const part = await retryTransient(() => fetchOne(sid), retryOptions);
        if (!Array.isArray(part.list) || Number(part.total ?? part.list.length) !== part.list.length)
            throw new Error('订单利润逐店明细不完整');
        for(const row of part.list){
            const scope=orderIdentity(row);
            if(scope.shopCount&&scope.sid!==sid)throw Error('订单利润逐店结果包含其他店铺');
            list.push(scope.shopCount?row:{...row,sids:[sid]});
        }
        for (const key of Object.keys(total_sum)) {
            const v = valueOfAmount(part.total_sum?.[key]);
            total_sum[key] = v == null || total_sum[key] == null ? null : total_sum[key] + v;
        }
    }
    return { total: list.length, list, total_sum: seen.size ? total_sum : null };
}

// 仅服务端保存汇总。多店铺 MSKU 和接口总计尾差不下分。
export function salesCheck(date, currency, rows, op, checked_at) {
    const groups = new Map();
    const items = new Map();
    function addItem(sid, asin, field, value) {
        if (!/^\d+$/.test(sid) || !/^[A-Z0-9]{10}$/.test(asin || '')) return;
        if (!items.has(sid)) items.set(sid, new Map());
        const bucket = items.get(sid);
        const item = bucket.get(asin) || { asin, product: null, orders: null };
        item[field] = (item[field] ?? 0) + value;
        bucket.set(asin, item);
    }
    function group(sid) {
        if (!groups.has(sid)) groups.set(sid, { sid, shop: '', product: null, orders: null });
        return groups.get(sid);
    }
    let product_amount = 0;
    for (const row of rows) {
        const g = group(String(row.sid ?? ''));
        g.shop = row.shop_name || g.shop;
        const v = valueOfAmount(row.sales_amount);
        if (v == null) throw new Error('产品表现销售额缺失');
        product_amount += v;
        g.product = (g.product ?? 0) + v;
        if (row.sessions_status !== 'cost_only') addItem(g.sid, row.asin ?? row.child_asin, 'product', v);
    }
    const order_amount = valueOfAmount(op.total_sum?.amount);
    let matched = 0, unknown = 0;
    const invalid = new Set();
    for (const row of op.list) {
        const {sid,asin}=orderIdentity(row);
        const v = valueOfAmount(row.amount);
        if (!sid || v == null) {
            if (v == null && sid) invalid.add(sid);
            unknown++;
            continue;
        }
        const g = group(sid);
        g.orders = (g.orders ?? 0) + v;
        matched += v;
        if (asin) addItem(sid,asin,'orders',v);
    }
    for (const sid of invalid) {
        const g = group(sid);
        matched -= g.orders ?? 0;
        g.orders = null;
    }
    const differences = {};
    for (const [sid, bucket] of items) {
        const g = group(sid);
        const rows = [...bucket.values()];
        if (invalid.has(sid)) for (const row of rows) row.orders = null;
        for (const key of ['product', 'orders']) {
            g[key + '_residual'] = g[key] == null ? null :
                g[key] - rows.reduce((sum, r) => sum + (r[key] ?? 0), 0);
        }
        // 完全相同的金额不再复制到对账表，未匹配单侧记录仍保留。
        differences[sid] = rows.filter(r => r.product == null || r.orders == null || Math.abs(r.product-r.orders) >= .005)
            .sort((a,b) => Math.abs(b.product-b.orders) - Math.abs(a.product-a.orders));
    }
    return { date, currency, checked_at, product_amount, order_amount, differences, detail: {
        shops: [...groups.values()], unknown, residual: order_amount == null ? null : order_amount - matched,
    }};
}
