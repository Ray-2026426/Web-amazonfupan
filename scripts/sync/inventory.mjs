#!/usr/bin/env node
/**
 * 每日库存快照（领星 get_fba_stock_list → Supabase fact_inventory）。
 *
 * 每天跑一次，按「日期 + 店铺 + MSKU + ASIN + FNSKU」存一行，字段直接对齐领星库存报表：
 *   可售 / 预留 / 在途(已发/收货中/处理中) / 不可售 / 在库合计 / 可售天数 / 售罄率 / 总成本 / 图片
 */
import {inventoryIdentity,distinctInventory} from './stock-identity.mjs';
import {sourceArchive} from './source-archive.mjs';
import {cleanupSourceArchives} from './cleanup-archives.mjs';
import {stockParams} from './report-params.mjs';
import { createClient, getFieldClient } from '../lingxing-client.mjs';

const BASE = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || '';
const DAY = process.argv.includes('--date') ? process.argv[process.argv.indexOf('--date') + 1] : null;
const FIELDS_ONLY=process.argv.includes('--fields-only');
if(FIELDS_ONLY && process.argv.includes('--upload'))throw Error('字段采集仅写本地，不能指定上传');
const DATE = DAY || new Date(Date.now() - (FIELDS_ONLY?0:86400000)).toISOString().slice(0, 10);
const PAGE = 200;

const num = (value) => {
    const n = Number(String(value ?? '').replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
};
const text = (value) => (value === null || value === undefined ? null : String(value).slice(0, 500));

function headers() {
    return {
        apikey: KEY,
        'Content-Type': 'application/json',
        ...(KEY.startsWith('eyJ') ? { Authorization: `Bearer ${KEY}` } : {}),
    };
}

let ageColumnReady = true;
let extended = false;
async function checkInventorySchema(){
    const r=await fetch(BASE+'/rest/v1/fact_inventory?select=item_key,expected_rows,brand,country&limit=0',{headers:headers()});
    if(r.ok)return true;
    if(r.status===400 && /42703|PGRST204/.test(await r.text()))return false;
    throw Error('库存表校验失败 HTTP '+r.status);
}

const withoutAge = (list) => list.map(({ age_raw: _ignored, ...rest }) => rest);
const postRows = (list) => fetch(`${BASE}/rest/v1/fact_inventory?on_conflict=date,sid,msku${extended?',item_key':''}`, {
    method: 'POST',
    headers: { ...headers(), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(list),
});

async function insertBatch(rows) {
    let response = await postRows(ageColumnReady ? rows : withoutAge(rows));
    if (response.ok) return;
    const detail = (await response.text()).slice(0, 300);
    // 还没跑最新 schema 时没有 age_raw 列：降级写入，别让整次快照失败
    if (ageColumnReady && /age_raw/.test(detail)) {
        ageColumnReady = false;
        console.log('  表里还没有 age_raw 列（跑一次 db/schema.sql 即可启用库龄），本次先跳过库龄');
        response = await postRows(withoutAge(rows));
        if (response.ok) return;
        throw new Error(`写入失败 HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
    }
    throw new Error(`写入失败 HTTP ${response.status}: ${detail}`);
}

async function clearDate() {
    const response = await fetch(`${BASE}/rest/v1/fact_inventory?date=eq.${DATE}`, { method: 'DELETE', headers: headers() });
    if (!response.ok) throw new Error(`清理旧数据失败 HTTP ${response.status}`);
}

const client = FIELDS_ONLY ? getFieldClient() : createClient({ intervalMs: 1300, verbose: true });

import {inventorySnapshotFields} from '../../shared/source-fields.mjs';

/** 领星库存接口偶发 code=500 内部错误：退避重试 3 次 */
async function fetchStockPage(params, attempt = 1) {
    try {
        return await client.call('get_fba_stock_list', params);
    } catch (error) {
        const message = String(error?.message || error);
        if (!/code=500|code=504|超时|timeout|429/i.test(message) || attempt >= 3) throw error;
        const waitMs = 8000 * attempt;
        console.log(`  接口报错「${message.slice(0, 60)}」，${waitMs / 1000}s 后重试（第 ${attempt + 1} 次）`);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        return fetchStockPage(params, attempt + 1);
    }
}

const catalog = await client.call('get_my_sids', null);
const shops = catalog.list;
if(!Array.isArray(shops)||(catalog.total!=null&&Number(catalog.total)!==shops.length)||shops.some(s=>!s.id))
    throw Error('库存店铺目录不完整，保留原快照');
const active = shops.filter((shop) => !Number(shop.is_concept));
if(!active.length || new Set(active.map(s=>String(s.id))).size!==active.length)throw Error('店铺范围无效，保留原库存');
extended=FIELDS_ONLY||await checkInventorySchema();
console.log(`日期 ${DATE}，店铺 ${active.length} 个`);
if(!FIELDS_ONLY && BASE && KEY){
    try{
        const cleaned=await cleanupSourceArchives();
        console.log(`归档清理：删除 ${cleaned.removed} 个旧文件，约 ${(cleaned.removedBytes/1e6).toFixed(1)} MB`);
    }catch(error){
        if(!error?.bucketMissing)console.log(`⚠ 归档清理未完成：${String(error.message||error).slice(0,160)}`);
    }
}

const rawSource=sourceArchive('inv',DATE,process.env.LINGXING_CURRENCY||'USD',{upload:!FIELDS_ONLY});
const rows = [];
let calls = 0;
for (const shop of active) {
    const sid = String(shop.id);
    let offset = 0;
    let total = null;
    while (total === null || offset < total) {
        const data = await fetchStockPage(stockParams(sid,offset,PAGE));
        calls += 1;
        const list = data?.list || [];
        if (total === null) total = Number(data?.total);
        if (!Array.isArray(data?.list) || !Number.isSafeInteger(total) || total<0 || Number(data.total)!==total ||
            (!list.length && offset<total) || offset+list.length>total) throw Error('店铺 '+sid+' 库存分页不完整，保留原快照');
        rawSource.append(sid,data);
        for (const item of list) {
            rows.push({
                date: DATE,
                sid,
                asin: text(item.asin),
                ...inventoryIdentity(item,shop),
                fnsku: text(item.fnsku),
                product_name: text(item.product_name || item.name),
                shop_name: text(item.seller_name || shop.name),
                parent_asin: text(item.parent_asin_real || (Array.isArray(item.parent_asin_arr) ? item.parent_asin_arr[0] : null)),
                fulfillable: num(item.afn_fulfillable_quantity),
                reserved: num(item.afn_reserved_quantity),
                inbound_shipped: num(item.afn_inbound_shipped_quantity),
                inbound_receiving: num(item.afn_inbound_receiving_quantity),
                inbound_working: num(item.afn_inbound_working_quantity),
                researching: num(item.afn_researching_quantity),
                unsellable: num(item.afn_unsellable_quantity),
                total_onhand: num(item.total_onhand_quantity ?? item.quantity),
                days_of_supply: num(item.historical_days_of_supply),
                sell_through: num(item.sell_through),
                health: text(item.fba_inventory_level_health_status || item.warn_status_name),
                unit_cost: num(item.cg_price ?? item.quantity_price),
                total_cost: num(item.total_cost ?? item.total_amount),
                pic_url: text(item.pic_url || item.small_image_url),
                age_raw: inventorySnapshotFields(item),
            });
        }
        offset += list.length;
    }
    console.log(`  店铺 ${sid}（${shop.name || ''}）：${total ?? '?'} 行`);
}

const uniqueRows=distinctInventory(rows,extended);
console.log('库存原始行 '+rows.length+'，完全重复 '+(rows.length-uniqueRows.length)+'，扩展字段 '+extended);
console.log(`共 ${uniqueRows.length} 行，调用 ${calls} 次`);
if (!uniqueRows.length) {
    throw Error('没有库存数据，保留原快照');
}

const archive=await rawSource.publish();
export {archive as inventoryArchive};
console.log('库存原始字段 '+archive.fields.length+' 个路径，'+archive.rows+' 行');
if(FIELDS_ONLY){
    console.log(['.lingxing-probe','archives',archive.source,archive.currency,archive.date,archive.id,'manifest.json'].join('/'));
}else await publishInventory();

async function publishInventory(){
    await clearDate();
    for (let i = 0; i < uniqueRows.length; i += 500) {
        await insertBatch(uniqueRows.slice(i, i + 500));
    }
    console.log(`已写入 fact_inventory：${uniqueRows.length} 行（${DATE}）`);

    // 只保留最近 7 天库存快照，避免历史快照把免费数据库撑满
    const keepAfter = new Date(Date.parse(`${DATE}T00:00:00Z`) - 6 * 86400000).toISOString().slice(0, 10);
    const pruneRes = await fetch(`${BASE}/rest/v1/fact_inventory?date=lt.${keepAfter}`, { method: 'DELETE', headers: headers() });
    if (pruneRes.ok) {
        console.log(`已清理 ${keepAfter} 之前的旧库存快照`);
    } else {
        console.log(`⚠ 旧库存快照清理失败 HTTP ${pruneRes.status}（不影响本次写入）`);
    }
}
