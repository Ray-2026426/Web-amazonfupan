#!/usr/bin/env node
/**
 * 领星 → 看板数据同步（每天定时跑这个）
 *
 * 用法：
 *   node scripts/sync/run.mjs --from 2026-09-16 --to 2026-09-17
 *   node scripts/sync/run.mjs --days 3                      # 从 T-3 到 T-1
 *   node scripts/sync/run.mjs --fixtures --days 1            # 用 .lingxing-probe 里的真实接口快照离线跑
 *   node scripts/sync/run.mjs --days 30 --out data/snapshot  # 首次回补
 *
 * 密钥：环境变量 LINGXING_MCP_KEY（不进仓库、不进浏览器）。--fixtures 模式不需要密钥。
 *
 * 产物（默认写到 data/snapshot/）：
 *   latest.json         —— 前端直接读的快照（daily / monthly / weekly + meta）
 *   manifest.json       —— 已同步过的日期、最近一次同步状态（给前端显示"数据截至日"）
 *   runs/<ts>.json      —— 每次运行的审计日志（调用次数、校验结果、耗时）
 */
import {sourceArchive,writeFieldBundle} from './source-archive.mjs';
import {cleanupSourceArchives} from './cleanup-archives.mjs';
import {productParams,profitParams} from './report-params.mjs';
import {fetchReportPages,readPatchDay,retryTransient,validateRunMode} from './report-pages.mjs';
import { fetchByShop, salesCheck, valueOfAmount, orderIdentity } from './sales-checks.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, getFieldClient } from '../lingxing-client.mjs';
import {
    abs,
    aggregateRows,
    extractProductLinks,
    hasMeaningfulCost,
    isActiveRow,
    mergeOrderProfit,
    num,
    UNASSIGNED_ASIN,
    toCostOnlyRow,
    toDataRow,
    validateSnapshot,
} from './mapper.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CACHE_ROOT = path.join(ROOT, '.lingxing-probe', 'cache');

/* ------------------------------ 参数 ------------------------------ */
const argv = process.argv;
const arg = (name, fallback = null) => {
    const i = argv.indexOf(`--${name}`);
    return i !== -1 && argv[i + 1] ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const CURRENCY = arg('currency', process.env.LINGXING_CURRENCY || 'USD');
const OUT_DIR = path.resolve(arg('out', path.join(ROOT, 'data', 'snapshot')));
const FIXTURES = has('fixtures');
const DRY_RUN = has('dry-run');
/** 补丁模式：只拉订单利润，回填 FBA 国际运费 + 补成本行，不动产品表现 */
const PATCH = has('cost-only');
const FIELDS_ONLY = has('fields-only');
const WITH_STOCK = has('with-inventory');
if(WITH_STOCK && (!FIELDS_ONLY||has('currency')))throw Error('合并三表仅用于本地字段采集，币种由环境配置');
if(FIELDS_ONLY && (PATCH || DRY_RUN || has('upload') || FIXTURES || has('shops-limit')))
    throw Error('字段采集单独运行，仅保存在本地，不能混用上传、局部或试跑参数');
const UPLOAD = !FIELDS_ONLY && (has('upload') || !!process.env.SUPABASE_URL);
const SUPABASE_URL = FIELDS_ONLY ? '' : (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_KEY || '';
const KEEP_ZERO = has('include-zero');
const SHOP_LIMIT = Number(arg('shops-limit', '0')) || 0;
const PAGE = Number(arg('page', '1000')) || 1000;
const CLI_DAYS = Number(arg('days', '0')) || 0;
/** 显式日期列表（补数队列用）：--dates 2026-10-01,2026-10-03 */
const CLI_DATES = String(arg('dates', '') || '').split(',').map((item) => item.trim()).filter(Boolean);

/** 默认同步窗口：T-3 ~ T-1（领星的流量/广告数据有回填延迟，T-1 可能不完整，T-2 已稳定） */
function defaultRange(days) {
    const to = new Date();
    to.setDate(to.getDate() - 1);
    const from = new Date(to);
    from.setDate(from.getDate() - (days - 1));
    return { from: iso(from), to: iso(to) };
}
function iso(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function datesBetween(from, to) {
    const out = [];
    const cur = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T00:00:00`);
    while (cur <= end) {
        out.push(iso(cur));
        cur.setDate(cur.getDate() + 1);
    }
    return out;
}

const log = (msg) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
let calls = 0;
let runContext = null;

/* --------------------------- 取数：MCP --------------------------- */
let client = null;
function getClient() {
    if (!client) client = FIELDS_ONLY ? getFieldClient() : createClient({ intervalMs: 1300 });
    return client;
}

async function fetchPaged(toolId,baseParams) {
    const rawPages=[];
    const result=await fetchReportPages(toolId,baseParams,{pageSize:PAGE,call:async(tool,args)=>{
        calls++;
        const page=await getClient().call(tool,args);
        if(!DRY_RUN)rawPages.push(page);
        return page;
    }});
    return {...result,rawPages};
}
const archiveFor=(source,date)=>DRY_RUN ? null : sourceArchive(source,date,CURRENCY,{upload:UPLOAD});
function keepPages(archive,sid,result){
    if(!archive)return;
    for(const raw of result.rawPages||[result])archive.append(sid,raw);
}
async function publishArchive(archive){
    const m=await archive.publish();
    log(m.date+' '+m.source+' 归档 '+m.rows+' 行 · '+m.fields.length+' 个字段路径');
    if(FIELDS_ONLY)log(path.join('.lingxing-probe','archives',m.source,m.currency,m.date,m.id,'manifest.json'));
    return m;
}

/** 订单利润的公共参数（全量与逐店铺回退共用） */
const orderProfitParams = date => profitParams(date,CURRENCY);

/**
 * 拉某天的订单利润。
 * 大促日单日行数可能超过领星单次可翻页上限（实测出现 1000/1410 分页不完整），
 * 这时退回「逐店铺」查询：每个店铺行数少，能完整取回。
 */
async function fetchOrderProfit(date, shops, archive, allowReconnect = false) {
    // 跨天切回订单利润时，旧会话可能持续缺少 total。只对该异常重建一次会话，
    // 从第一页重取本次查询，失败尝试的原始页不参与归档、汇总或写入。
    async function readProfit(params) {
        try {
            return await fetchPaged('query_order_profit_list', params);
        } catch (error) {
            if (!allowReconnect || !String(error.message).includes('分页不完整：总行数缺失或无效')) throw error;
            allowReconnect = false;
            log(date+' 订单利润缺少分页总数，重新建立领星会话后重取');
            client = null;
            return fetchPaged('query_order_profit_list', params);
        }
    }
    const byShop=()=>fetchByShop(shops,async sid=>{
        const result=await readProfit({...orderProfitParams(date),sids:sid});
        keepPages(archive,sid,result);
        return result;
    });
    if(SHOP_LIMIT>0)return byShop();
    try {
        const result=await readProfit(orderProfitParams(date));
        const ambiguous=result.list.some(row=>{
            const identity=orderIdentity(row);
            return (!identity.sid||identity.asinCount>1)&&(hasMeaningfulCost(row)||abs(row.shared_fba_international_inbound_fee)>0.005);
        });
        if(!ambiguous){keepPages(archive,null,result);return result}
        log(date+' 成本归属不唯一，按店铺重取');
    } catch (error) {
        if (!String(error.message || '').includes('分页不完整')) throw error;
        log(date+' 订单利润分页不完整，按店铺重取');
    }
    return byShop();
}

/* ------------------------ 取数：本地快照 ------------------------ */
function readFixture(date, name) {
    const file = path.join(CACHE_ROOT, date, name);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function fixtureShops() {
    const file = path.join(ROOT, '.lingxing-probe', 'shops.json');
    if (!fs.existsSync(file)) throw new Error('缺少 .lingxing-probe/shops.json，无法离线运行');
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (j.list || j || []).filter((s) => !Number(s.is_concept));
}

/* --------------------------- 上传：Supabase --------------------------- */

const NUMERIC_FIELDS = [
    'sales_quantity', 'order_quantity', 'sales_amount', 'gross_profit', 'fba_sellable_qty', 'sessions',
    'first_mile_cost', 'procurement_cost', 'storage_fee', 'fba_fee', 'refund_cost', 'platform_commission',
    'ad_spend', 'ad_sales', 'ad_orders', 'sp_spend', 'sp_sales', 'sd_spend', 'sd_sales',
    'sb_spend', 'sb_sales', 'sbv_spend', 'sbv_sales', 'impressions', 'clicks',
    'natural_orders', 'natural_clicks', 'rating', 'review_count',
    // FBA 国际运费：已含在头程里，单独存一列供看板「加回毛利」开关使用
    'fba_international_fee',
];
const TEXT_FIELDS = ['country', 'shop_name', 'brand', 'manager', 'sub_category', 'parent_asin', 'product_name'];

/** 只取表里有的列，数值统一成 number（PostgREST 不收 undefined） */
function pickRow(row, extra = {}) {
    const out = { ...extra };
    // Preserve the existing snapshot when updating costs only.
    out.market_metrics = row.market_metrics ?? Object.fromEntries(
        ['ads_missing','stock_missing','sessions_status','page_views','bsr_rank','bsr_category','sub_rank','sub_rank_category','rank_date']
            .filter(k => row[k] != null && row[k] !== '').map(k => [k, row[k]])
    );
    for (const f of TEXT_FIELDS) out[f] = row[f] ?? '';
    for (const f of NUMERIC_FIELDS) out[f] = f === 'order_quantity' && row[f] == null ? null : Number(row[f] ?? 0);
    return out;
}

async function postgrest(pathname, body, onConflict) {
    const url = `${SUPABASE_URL}/rest/v1/${pathname}${onConflict ? `?on_conflict=${onConflict}` : ''}`;
    const res = await fetch(url, {
        method: 'POST',
        headers: {
            apikey: SUPABASE_KEY,
            ...(SUPABASE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SUPABASE_KEY}` } : {}),
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal',
        },
        body: JSON.stringify(body),
    });
    if (!res.ok) {
        throw new Error(`Supabase ${pathname} → HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
}

async function readControlTable(table) {
    const rows = [];
    for (let offset = 0; offset <= 10000; offset += 1000) {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/${table}?select=*&limit=1000&offset=${offset}`, {
            headers: {
                apikey: SUPABASE_KEY,
                ...(SUPABASE_KEY.startsWith('eyJ') ? { Authorization: `Bearer ${SUPABASE_KEY}` } : {}),
            },
        });
        if (!response.ok) throw new Error(`读取 ${table} 失败：HTTP ${response.status}`);
        const page = await response.json();
        if (!Array.isArray(page)) throw new Error(`读取 ${table} 返回格式错误`);
        rows.push(...page);
        if (page.length < 1000) return rows;
    }
    throw new Error(`${table} 规则超过 10000 条，请先清理`);
}

async function loadControls() {
    if (!SUPABASE_URL || !SUPABASE_KEY) return { settings: { enabled: true, lookback_days: 3 }, fieldMappings: new Map() };
    const [settingsRows, mappingRows] = await Promise.all([
        readControlTable('sync_settings'),
        // 映射表允许不存在（老库还没建表）：读失败就全用默认路径
        readControlTable('field_mappings').catch(() => []),
    ]);
    return {
        settings: settingsRows.find((item) => item.id === 1) || { enabled: true, lookback_days: 3 },
        fieldMappings: new Map(mappingRows.map((r) => [r.web_field, r.lingxing_field])),
    };
}

async function uploadToSupabase({ dailyRows, currency, startedAt, range, dates, report }) {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
        log('未配置 SUPABASE_URL / SUPABASE_SECRET_KEY，跳过上传（只写本地文件）');
        return false;
    }
    log(`上传 Supabase：日明细 ${dailyRows.length} 行，按天原子替换`);

    const dailyPayload = dailyRows.map((r) => pickRow(r, { date: r.date, sid: r.sid, asin: r.asin, currency }));

    for (const date of dates) {
        const dayRows = dailyPayload.filter((row) => row.date === date);
        if (dayRows.length === 0) throw new Error(`${date} 没有可发布的日明细，已停止上传，保留数据库旧数据`);
        await postgrest('rpc/replace_fact_daily', { p_date: date, p_currency: currency, p_rows: dayRows });
        log(`  ${date} 已原子替换 ${dayRows.length} 行`);
    }

    // 刷新涉事月/周汇总表（含未过完的当月/本周），由数据库的保留策略清理旧日明细
    try {
        const rollup = await postgrest('rpc/refresh_fact_rollups', { p_dates: dates, p_currency: currency });
        if (rollup?.skipped_months || rollup?.skipped_weeks)
            log('归档缺日，保留旧汇总：月 '+rollup.skipped_months+'，周 '+rollup.skipped_weeks);
        log(`  月/周汇总已刷新：月 ${rollup?.month_rows ?? '?'} 行、周 ${rollup?.week_rows ?? '?'} 行、清理旧日明细 ${rollup?.pruned_daily ?? 0} 行`);
    } catch (error) {
        log(`⚠ 刷新月/周汇总失败（不影响日明细已入库；请确认已在 Supabase 执行最新 db/schema.sql）：${String(error.message || error).slice(0, 160)}`);
    }

    await postgrest('sync_runs', [
        {
            started_at: startedAt,
            finished_at: new Date().toISOString(),
            range_from: range.from,
            range_to: range.to,
            status: 'ok',
            rows_daily: dailyRows.length,
            rows_period: 0,
            cost_match_rate: Number(report.costMatchRate.toFixed(3)),
            mcp_calls: calls,
            duration_ms: Date.now() - Date.parse(startedAt),
            warnings: report.warnings,
        },
    ]);
    log('Supabase 上传完成');
    return true;
}

/* --------------------------- 主流程 --------------------------- */
/** 对账结果 → daily_checks 行（差异率保留 4 位小数） */
function reconciliationRows(list) {
    return (list || [])
        .filter((item) => item.expectedGrossProfit !== null && item.expectedGrossProfit !== undefined)
        .map((item) => ({
            date: item.date,
            expected_gross_profit: Number(item.expectedGrossProfit),
            actual_gross_profit: Number(item.actualGrossProfit),
            diff_ratio: Number(item.expectedGrossProfit) === 0
                ? null
                : Number(((Number(item.actualGrossProfit) - Number(item.expectedGrossProfit)) / Math.abs(Number(item.expectedGrossProfit))).toFixed(4)),
            checked_at: new Date().toISOString(),
        }));
}

async function saveDailyChecks(list) {
    if (!SUPABASE_URL || !SUPABASE_KEY) return;
    const rows = reconciliationRows(list);
    if (!rows.length) return;
    await postgrest('daily_checks', rows, 'date');
    log(`已写入 ${rows.length} 天对账结果（daily_checks）`);
}

/**
 * MSKU ↔ ASIN 对照落库。
 * 用途：用户的商品图片表是按本地 SKU 导出的，看板的行是按 ASIN 组织的，
 * 存下这张对照表就能在上传图片时自动把 SKU 翻译成 ASIN。
 */
async function saveProductLinks(linkMap) {
    if (!SUPABASE_URL || !SUPABASE_KEY || !linkMap || !linkMap.size) return;
    const rows = [...linkMap.values()].map((item) => ({ ...item, updated_at: new Date().toISOString() }));
    for (let i = 0; i < rows.length; i += 500) {
        await postgrest('product_links', rows.slice(i, i + 500), 'msku,asin')
            .catch((error) => log(`⚠ 写入 SKU↔ASIN 对照失败：${String(error.message || error)}`));
    }
    log(`已写入 ${rows.length} 条 SKU↔ASIN 对照（product_links）`);
}

/**
 * 补丁模式（--cost-only）：
 * 只重拉「订单利润」，把两件事补进已有数据，不动产品表现（省 80% 时间）：
 *   1. 回填 fba_international_fee（FBA 国际运费），供看板「毛利修正」开关使用
 *   2. 补上「只有成本、当天无销量」的 ASIN 行，修正毛利偏高
 * 逐日「读出当天整行 → 改完 → 原子替换」，失败只影响当天。
 */
function readFactDaily(date) {
    return readPatchDay({date,currency:CURRENCY,baseUrl:SUPABASE_URL,headers:{
        apikey:SUPABASE_KEY,...(SUPABASE_KEY.startsWith('eyJ')?{Authorization:'Bearer '+SUPABASE_KEY}:{})
    }});
}

async function runPatch({ dates, usedShops, startedAt, range }) {
    if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('补丁模式需要 SUPABASE_URL / SUPABASE_SECRET_KEY');
    const shopById = new Map(usedShops.map((shop) => [String(shop.id), shop]));
    let patchedDays = 0;
    let patchedRows = 0;
    let addedCostRows = 0;
    let skippedDays = 0;
    const failures = [];
    const checks = [];
    const links = new Map();

    for (const date of dates) {
        try {
            const existing = await readFactDaily(date);
            if (!existing.length) {
                skippedDays += 1;
                log(`${date} 云端还没有数据，跳过（先用回补任务把这天补上）`);
                continue;
            }
            const archive=archiveFor('op',date);
            const op = await fetchOrderProfit(date, usedShops,archive);
            const costMap = mergeOrderProfit(op.list);
            for (const [key, value] of extractProductLinks(op.list)) links.set(key, value);
            const present = new Set(existing.map((row) => `${row.sid}|${row.asin}`));

            const rows = existing.map((row) => {
                const cost = costMap.get(`${row.sid}|${row.asin}`);
                return { ...row, fba_international_fee: cost ? abs(cost.fba_international_inbound_fee) : 0 };
            });
            let added = 0;
            for (const [key, cost] of costMap) {
                if (present.has(key) || !hasMeaningfulCost(cost)) continue;
                const [sid, asin] = key.split('|');
                const shop = shopById.get(sid);
                if (!shop || !asin) continue;
                rows.push(toCostOnlyRow({ shop, asin, cost, date }));
                added += 1;
            }

            const expected = valueOfAmount(op.total_sum?.gross_profit);
            const actual = rows.reduce((sum, row) => sum + num(row.gross_profit), 0);
            await publishArchive(archive);
            await postgrest('rpc/replace_fact_daily', {
                p_date: date,
                p_currency: CURRENCY,
                p_rows: rows.map((row) => pickRow(row, { date, sid: row.sid, asin: row.asin, currency: CURRENCY })),
            });
            patchedDays += 1;
            patchedRows += rows.length;
            addedCostRows += added;
            checks.push({ date, expectedGrossProfit: expected, actualGrossProfit: actual });
            log(
                `${date} 补丁完成 ${existing.length} → ${rows.length} 行（新增成本行 ${added}），毛利 ${actual.toFixed(2)}` +
                    `${expected === null ? '' : ` vs 领星 ${expected.toFixed(2)}`}`
            );
        } catch (error) {
            failures.push(`${date}: ${error.message.slice(0, 120)}`);
            log(`✗ ${date} 补丁失败：${error.message.slice(0, 160)}`);
        }
    }

    await saveDailyChecks(checks).catch((error) => log(`⚠ 对账结果写入失败：${String(error.message || error)}`));
    await saveProductLinks(links);

    if (patchedDays > 0) {
        try {
            const rollup = await postgrest('rpc/refresh_fact_rollups', { p_dates: dates, p_currency: CURRENCY });
            log(`月/周汇总已刷新：月 ${rollup?.month_rows ?? '?'} 行、周 ${rollup?.week_rows ?? '?'} 行`);
        } catch (error) {
            log(`⚠ 刷新月/周汇总失败：${String(error.message || error).slice(0, 160)}`);
        }
    }

    await postgrest('sync_runs', [{
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        range_from: range.from,
        range_to: range.to,
        status: failures.length ? 'failed' : 'ok',
        rows_daily: patchedRows,
        rows_period: 0,
        cost_match_rate: null,
        mcp_calls: calls,
        duration_ms: Date.now() - Date.parse(startedAt),
        warnings: [
            `补丁模式：${patchedDays} 天已修正，新增成本行 ${addedCostRows}，跳过 ${skippedDays} 天`,
            ...failures.slice(0, 50),
        ],
    }]);

    log(`补丁汇总：${patchedDays} 天修正、${patchedRows} 行、新增成本行 ${addedCostRows}、跳过 ${skippedDays} 天、失败 ${failures.length} 天`);
    if (failures.length) throw new Error(`${failures.length} 天补丁失败：${failures.slice(0, 5).join('；')}`);
}

async function main() {
    validateRunMode({patch:PATCH,dryRun:DRY_RUN,fixtures:FIXTURES,shopLimit:SHOP_LIMIT,upload:UPLOAD});
    const startedAt = new Date().toISOString();
    const controls = FIXTURES ? { settings: { enabled: true, lookback_days: 3 }, fieldMappings: new Map() } : await loadControls();
    const explicitRange = arg('from') && arg('to');
    if (!controls.settings.enabled && !explicitRange && !CLI_DAYS && !CLI_DATES.length) {
        log('管理后台已暂停自动同步，本次定时任务跳过');
        return;
    }
    const range = CLI_DATES.length
        ? { from: CLI_DATES.slice().sort()[0], to: CLI_DATES.slice().sort().slice(-1)[0] }
        : explicitRange ? { from: arg('from'), to: arg('to') } : defaultRange(CLI_DAYS || controls.settings.lookback_days || 3);
    const dates = CLI_DATES.length ? [...new Set(CLI_DATES)].sort() : datesBetween(range.from, range.to);
    if(WITH_STOCK && dates.length!==1)throw Error('合并字段目录需要单个业绩日期');
    if (!dates.length || dates.length > (PATCH ? 400 : 90)) throw new Error(`同步日期范围必须是 1–${PATCH ? 400 : 90} 天`);
    runContext = { startedAt, range };
    log(`范围 ${range.from} ~ ${range.to}（${dates.length} 天${CLI_DATES.length ? '，按指定日期列表' : ''}），币种 ${CURRENCY}${FIXTURES ? '，离线模式' : ''}${PATCH ? '，补丁模式（只回填运费与成本行）' : ''}`);
    if (UPLOAD && !FIXTURES && SUPABASE_URL && SUPABASE_KEY) {
        try {
            const cleaned = await cleanupSourceArchives();
            log(`归档清理：删除 ${cleaned.removed} 个旧文件，约 ${(cleaned.removedBytes / 1e6).toFixed(1)} MB`);
        } catch (error) {
            if (!error?.bucketMissing) log(`⚠ 归档清理未完成：${String(error.message || error).slice(0, 160)}`);
        }
    }

    const catalog=FIXTURES?{list:fixtureShops()}:await getClient().call('get_my_sids',null);
    const shops=catalog.list;
    if(!Array.isArray(shops)||!shops.length||(catalog.total!=null&&Number(catalog.total)!==shops.length))
        throw Error('店铺目录为空或未完整返回');
    if(shops.some(r=>!r.id)||new Set(shops.map(r=>String(r.id))).size!==shops.length)
        throw Error('店铺目录存在缺失或重复店铺 ID');
    const activeShops = shops.filter((s) => !Number(s.is_concept));
    const usedShops = SHOP_LIMIT > 0 ? activeShops.slice(0, SHOP_LIMIT) : activeShops;
    log(`店铺 ${usedShops.length} 个（总计 ${shops.length}，概念店铺已排除 ${shops.length - activeShops.length}）`);

    if (!usedShops.length) throw Error('没有可同步店铺');
    if (PATCH) {
        await runPatch({ dates, usedShops, startedAt, range });
        return;
    }

    const allRows = [];
    let rawPPRows = 0;
    let failedShopCalls = 0;
    const costByDate = new Map();
    /** MSKU ↔ ASIN 对照（供商品图片表按本地 SKU 匹配） */
    const productLinks = new Map();
    /** 每天拿「我算的毛利合计」和「领星自己返回的 total_sum」对账 */
    const reconciliations = [];
    const audits = [];
    const archives=[];

    for (const date of dates) {
        const performance=archiveFor('pp',date),profit=archiveFor('op',date);
        if(!DRY_RUN)archives.push(performance,profit);
        // 1) 订单利润 → 成本
        let op;
        if (FIXTURES) {
            op = readFixture(date, 'order-profit-msku.json') || { list: [] };
            keepPages(profit,null,op);
        } else {
            op = await fetchOrderProfit(date, usedShops, profit, !FIELDS_ONLY && date !== dates[0]);
        }
        const costMap = mergeOrderProfit(op.list);
        for (const [key, value] of extractProductLinks(op.list)) productLinks.set(key, value);
        costByDate.set(date, costMap);
        const expectedGrossProfit = valueOfAmount(op.total_sum?.gross_profit);
        const expectedAmount = valueOfAmount(op.total_sum?.amount);
        log(`${date} 订单利润 ${op.list.length} 行 → ${costMap.size} 个 (店铺,ASIN) 成本`);
        const rowsBefore = allRows.length;

        // 2) 产品表现（逐店铺）
        let done = 0;
        for (const shop of usedShops) {
            const sid = String(shop.id);
            let payload;
            if (FIXTURES) {
                payload = readFixture(date, `pp-${sid}.json`) || { list: [] };
            } else {
                try {
                    payload = await retryTransient(async (attempt) => {
                        if (attempt > 1) log(`  ${date} 店铺 ${sid} 第 ${attempt} 次重取`);
                        return fetchPaged('query_product_performance_asin_lists', productParams(date,CURRENCY,sid));
                    });
                } catch (e) {
                    failedShopCalls += 1;
                    log(`  ${date} 店铺 ${sid} 失败：${e.message.slice(0, 120)}`);
                    continue;
                }
            }
            keepPages(performance,sid,payload);
            rawPPRows += (payload.list || []).length;
            if (payload.total_sum?.amount !== undefined) {
                const amount = (payload.list || []).reduce((sum, row) => sum + num(row.amount), 0);
                const expectedAmount = num(payload.total_sum.amount);
                /*
                 * 容差 0.05 元对「单店整天上千行」太严：
                 * 每行金额保留两位小数，上千行累加后的舍入漂移就可能超过 5 分钱（实测踩过一次）。
                 * 改成「绝对 5 分钱 或 千分之二」取大者——丢一页数据通常是几个百分点，仍能拦住。
                 */
                const tolerance = Math.max(0.05, Math.abs(expectedAmount) * 0.002);
                if (Math.abs(amount - expectedAmount) > tolerance) {
                    throw new Error(`${date} 店铺 ${sid} 销售额与领星汇总不一致：明细 ${amount.toFixed(2)} vs 汇总 ${expectedAmount.toFixed(2)}`);
                }
            }
            if (payload.total_sum?.volume !== undefined) {
                const volume = (payload.list || []).reduce((sum, row) => sum + num(row.volume), 0);
                if (volume !== num(payload.total_sum.volume)) throw new Error(`${date} 店铺 ${sid} 销量与领星汇总不一致`);
            }
            for (const row of payload.list || []) {
                if(row.rdate&&row.rdate!==date)throw Error('产品表现业务日期与请求不符');
                if(row.sid!=null&&String(row.sid)!==sid)throw Error('产品表现店铺与请求不符');
                if (!KEEP_ZERO && !isActiveRow(row)) continue;
                allRows.push(
                    toDataRow({
                        shop,
                        row,
                        cost: costMap.get(`${sid}|${row.asin}`),
                        date,
                        fieldMap: controls.fieldMappings,
                    })
                );
            }
            done += 1;
            if (done % 20 === 0) log(`  ${date} 进度 ${done}/${usedShops.length}，累计 ${allRows.length} 行`);
        }
        // 2.5) 补「只有成本、当天无销量」的 ASIN
        // 产品表现里没有这些行（没销量就没记录），丢掉会让日毛利偏高（实测 1~18%）。
        // 补成「有成本、无销量」的行后，日合计才能和领星订单利润对上。
        const usedKeys = new Set();
        for (let index = rowsBefore; index < allRows.length; index += 1) {
            usedKeys.add(`${allRows[index].sid}|${allRows[index].asin}`);
        }
        const shopById = new Map(usedShops.map((shop) => [String(shop.id), shop]));
        const opMeta = new Map();
        for (const row of op.list || []) {
            const price = (row.price_list || [])[0] || {};
            const {sid,asin}=orderIdentity(row);
            if (!sid || !asin) continue;
            const key = sid+'|'+asin;
            if (!opMeta.has(key)) opMeta.set(key, {
                product_name: price.local_name || '',
                sku: price.local_sku || '',
                msku: price.seller_sku || row.msku || '',
            });
        }
        let costOnlyAdded = 0;
        let unassignedAdded = 0;
        for (const [key, cost] of costMap) {
            if (usedKeys.has(key) || !hasMeaningfulCost(cost)) continue;
            const [sid, asin] = key.split('|');
            if (!sid || !asin) continue;
            const shop = shopById.get(sid);
            if (!shop) continue;
            allRows.push(toCostOnlyRow({ shop, asin, cost, date, meta: opMeta.get(key) }));
            costOnlyAdded += 1;
            if (asin === UNASSIGNED_ASIN) unassignedAdded += 1;
        }
        if (costOnlyAdded) log(`${date} 补入 ${costOnlyAdded} 行「只有成本、无销量」的 ASIN`);
        if (unassignedAdded) log(`${date} 其中 ${unassignedAdded} 行是没有真实 ASIN 的店铺级成本，记为未归属成本`);

        log(`${date} 完成，累计 ${allRows.length} 行`);

        // 当日对账：与领星自己的合计比较（而不是看「负毛利行占比」，那个会误报）
        const dateRows = allRows.slice(rowsBefore);
        const actualGrossProfit = dateRows.reduce((sum, r) => sum + num(r.gross_profit), 0);
        const actualAmount = dateRows.reduce((sum, r) => sum + num(r.sales_amount), 0);
        audits.push(salesCheck(date, CURRENCY, dateRows, op, startedAt));
        reconciliations.push({ date, expectedGrossProfit, actualGrossProfit, expectedAmount, actualAmount });
        if (expectedGrossProfit !== null) {
            const diff = actualGrossProfit - expectedGrossProfit;
            const pct = expectedGrossProfit !== 0 ? (diff / Math.abs(expectedGrossProfit)) * 100 : 0;
            log(
                `${date} 对账：毛利 ${actualGrossProfit.toFixed(2)} vs 领星 ${expectedGrossProfit.toFixed(2)}` +
                    `（差 ${diff.toFixed(2)}，${pct.toFixed(1)}%）；销售额 ${actualAmount.toFixed(2)} vs ${expectedAmount === null ? 'n/a' : expectedAmount.toFixed(2)}`
            );
        }
    }

    // 3) 校验（失败即中止，不写半份数据）
    const report = validateSnapshot({
        dailyRows: allRows,
        rawPPRows,
        shops: usedShops,
        dates,
        currency: CURRENCY,
        failedShopCalls,
        reconciliations,
    });
    report.warnings.forEach((w) => log(`⚠ ${w}`));
    if (!report.ok) {
        report.errors.forEach((e) => log(`✗ ${e}`));
        throw new Error(`校验失败：${report.errors.join('；')}`);
    }

    // 4) 聚合
    const monthly = aggregateRows(allRows, 'month').rows;
    const weekly = aggregateRows(allRows, 'week').rows;
    const shopSet = new Set(allRows.map((r) => `${r.country}|${r.shop_name}`));
    const snapshot = {
        version: 1,
        generatedAt: new Date().toISOString(),
        source: 'lingxing-mcp',
        range,
        currency: CURRENCY,
        meta: {
            dataStartDate: dates[0],
            dataEndDate: dates[dates.length - 1],
            shops: shopSet.size,
            dailyRows: allRows.length,
            monthlyRows: monthly.length,
            weeklyRows: weekly.length,
            costMatchRate: Number(report.costMatchRate.toFixed(3)),
            filteredZeroRows: report.zeroFiltered,
            failedShopCalls,
            /** 负毛利行占比：仅作参考（领星按 MSKU/天 粒度会因一次性成本出现大量负值，不代表错） */
            negativeRowShare: Number((report.negativeShare || 0).toFixed(3)),
            /** 与领星 total_sum 的对账结果，跑完可在 manifest.json 里核对 */
            reconciliations: (report.reconciliations || []).map((c) => ({
                date: c.date,
                grossProfitMine: Number(Number(c.actualGrossProfit).toFixed(2)),
                grossProfitLingxing: c.expectedGrossProfit === null ? null : Number(Number(c.expectedGrossProfit).toFixed(2)),
                salesMine: Number(Number(c.actualAmount).toFixed(2)),
                salesLingxing: c.expectedAmount === null ? null : Number(Number(c.expectedAmount).toFixed(2)),
            })),
        },
        daily: allRows,
        monthly,
        weekly,
    };

    const sizeMB = (Buffer.byteLength(JSON.stringify(snapshot)) / 1024 / 1024).toFixed(2);
    log(`产物：日 ${allRows.length} 行 / 月 ${monthly.length} 行 / 周 ${weekly.length} 行，约 ${sizeMB} MB`);

    if (DRY_RUN) {
        log('--dry-run：不写文件');
        return { snapshot, report, sizeMB };
    }

    const publishArchives = async () => {
        const catalogs=[];
        for(const archive of archives){
            const m=await publishArchive(archive);
            if(WITH_STOCK)catalogs.push(m);
        }
        if(WITH_STOCK){
            const {inventoryArchive}=await import('./inventory.mjs');
            const output=writeFieldBundle([...catalogs,inventoryArchive]);
            log('三表字段目录 '+path.relative(ROOT,output));
        }
    };
    if(FIELDS_ONLY){
        await publishArchives();
        return;
    }

    // 5) 落盘。云端上传成功前不改 manifest 日期，避免失败任务把仓库摘要写成“已同步”。
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const runsDir = path.join(OUT_DIR, 'runs');
    fs.mkdirSync(runsDir, { recursive: true });

    const latestFile = path.join(OUT_DIR, 'latest.json');
    const prev = fs.existsSync(latestFile) ? JSON.parse(fs.readFileSync(latestFile, 'utf8')) : null;

    // 合并历史：按 (date|sid|asin) 去重，新数据覆盖旧数据
    const merged = new Map();
    for (const r of prev?.daily || []) merged.set(r.id, r);
    for (const r of allRows) merged.set(r.id, r);
    const dailyAll = [...merged.values()].sort((a, b) => (a.date < b.date ? -1 : 1));

    const mergedSnapshot = {
        ...snapshot,
        meta: {
            ...snapshot.meta,
            dataStartDate: dailyAll[0]?.date || snapshot.meta.dataStartDate,
            dataEndDate: dailyAll[dailyAll.length - 1]?.date || snapshot.meta.dataEndDate,
            dailyRows: dailyAll.length,
        },
        daily: dailyAll,
        monthly: aggregateRows(dailyAll, 'month').rows,
        weekly: aggregateRows(dailyAll, 'week').rows,
    };

    fs.writeFileSync(latestFile, JSON.stringify(mergedSnapshot));
    const mergedSizeMB = (fs.statSync(latestFile).size / 1024 / 1024).toFixed(2);
    log(`已写入 ${path.relative(ROOT, latestFile)}（累加后 ${mergedSizeMB} MB，共 ${dailyAll.length} 行）`);

    // 6) 先写入看板真正读取的日表，再归档原始回包。归档失败不应挡住已校验的业绩。
    if (UPLOAD) {
        await uploadToSupabase({
            dailyRows: allRows,
            currency: CURRENCY,
            startedAt,
            range,
            dates,
            report,
        });
        // 每日对账结果单独落库，数据质量页据此标出「与领星差异过大」的日期
        await postgrest('sales_checks', audits, 'date,currency')
            .catch(() => log('⚠ 销售额跨表对账未保存，请检查 sales_checks 表及写入权限'));
        await saveDailyChecks(reconciliations).catch((error) => log(`⚠ 对账结果写入失败：${String(error.message || error)}`));
        await saveProductLinks(productLinks);
        try { await publishArchives(); }
        catch (error) { log(`⚠ 原始归档未完成：${String(error.message || error).slice(0, 160)}`); }
    } else {
        await publishArchives();
    }

    const manifestFile = path.join(OUT_DIR, 'manifest.json');
    const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : { dates: [] };
    manifest.dates = [...new Set([...(manifest.dates || []), ...dates])].sort();
    manifest.lastRun = {
        at: snapshot.generatedAt,
        range,
        days: dates.length,
        rowsAdded: allRows.length,
        rowsTotal: dailyAll.length,
        bytes: fs.statSync(latestFile).size,
        costMatchRate: snapshot.meta.costMatchRate,
        failedShopCalls,
        warnings: report.warnings,
        mcpCalls: calls,
        durationMs: Date.now() - Date.parse(startedAt),
    };
    manifest.currency = CURRENCY;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

    fs.writeFileSync(
        path.join(runsDir, `${startedAt.replace(/[:.]/g, '-')}.json`),
        JSON.stringify({ ...manifest.lastRun, range, currency: CURRENCY, report }, null, 2)
    );
    log(`已写入 ${path.relative(ROOT, manifestFile)}（已同步日期 ${manifest.dates.length} 天）`);

    return { snapshot: mergedSnapshot, report };
}

main().catch(async (e) => {
    console.error(`✗ 同步失败：${e.message}`);
    if (!DRY_RUN && !FIXTURES && runContext && SUPABASE_URL && SUPABASE_KEY) {
        try {
            await postgrest('sync_runs', [{
                started_at: runContext.startedAt,
                finished_at: new Date().toISOString(),
                range_from: runContext.range.from,
                range_to: runContext.range.to,
                status: 'failed',
                mcp_calls: calls,
                duration_ms: Date.now() - Date.parse(runContext.startedAt),
                error: String(e.message).slice(0, 300),
            }]);
        } catch (writeError) {
            console.error(`✗ 写入失败记录也失败：${writeError.message}`);
        }
    }
    process.exit(1);
});
