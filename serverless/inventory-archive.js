import {createGunzip} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import {sourceStore} from './source-store.js';
import {inventoryRow,distinctInventory} from '../scripts/sync/stock-identity.mjs';

function requireValid(ok) {
    if (!ok) throw Object.assign(Error('库存归档校验失败'), {
        status:503, publicMessage:'库存归档不完整，请稍后重试',
    });
}

// 只接受指定日期的提交索引。分片边界与 gzip、UTF-8 和报表页边界都可能不同。
export async function restoreInventory(date,currency,store=sourceStore()) {
    requireValid(/^\d{4}-\d\d-\d\d$/.test(date) && /^[A-Z]{3}$/.test(currency));
    const folder='inv/'+currency+'/'+date;
    let meta;
    try { meta=await store.readPath('index/'+folder+'.json'); }
    catch(e) { if(e.notFound) return null; throw e; }
    requireValid(meta?.source==='inv' && meta.currency===currency && meta.date===date &&
        /^[a-f0-9-]{36}$/.test(meta.id) && Number.isSafeInteger(meta.pages) && meta.pages>0 &&
        Number.isSafeInteger(meta.rows) && meta.rows>0 && meta.rows<=500000 &&
        Array.isArray(meta.parts) && meta.parts.length>0 && meta.parts.length<=64);
    async function* parts() {
        for (const [i,part] of meta.parts.entries()) {
            requireValid(part.name==='raw/'+folder+'/'+meta.id+'/'+i+'.gzpart' &&
                Number.isSafeInteger(part.bytes) && part.bytes>0 && part.bytes<=4*1024*1024);
            const bytes=await store.readPart(part.name);
            requireValid(bytes.length===part.bytes);
            yield bytes;
        }
    }
    const rows=[],shops=new Map();
    let pages=0;
    function append(line) {
        const page=JSON.parse(line), sid=String(page.sid), data=page.payload;
        requireValid(++pages<=meta.pages && page.source==='inv' && page.date===date &&
            page.currency===currency && /^\d+$/.test(sid) && Array.isArray(data?.list) &&
            /^\d+$/.test(String(data.total)) && rows.length+data.list.length<=meta.rows);
        const shop=shops.get(sid) || {total:Number(data.total),seen:0};
        shop.seen+=data.list.length;
        requireValid(shop.total===Number(data.total) && shop.seen<=shop.total);
        shops.set(sid,shop);
        for(const item of data.list) rows.push(inventoryRow(date,sid,item,data.snapshotShop||{}));
    }
    await pipeline(parts(),createGunzip(),async source=>{
        source.setEncoding('utf8');
        let line='';
        for await (const chunk of source) {
            const lines=(line+chunk).split('\n');
            line=lines.pop();
            requireValid(line.length<=32*1024*1024);
            for(const record of lines) if(record) append(record);
        }
        if(line) append(line);
    });
    requireValid(pages===meta.pages && rows.length===meta.rows &&
        [...shops.values()].every(shop=>shop.seen===shop.total));
    return distinctInventory(rows,true);
}

// 同一实例只缓存一天的白名单字段。鉴权后才能进入这里，避免 46 页重复解压。
let cache;
export function archivedRows(date) {
    const currency=process.env.LINGXING_CURRENCY||'USD';
    const key=[process.env.SUPABASE_URL,currency,date].join('|');
    if(cache?.key===key && cache.until>Date.now()) return cache.promise;
    const promise=restoreInventory(date,currency);
    cache={key,promise,until:Date.now()+120000};
    promise.catch(()=>{if(cache?.promise===promise)cache=undefined});
    return promise;
}
