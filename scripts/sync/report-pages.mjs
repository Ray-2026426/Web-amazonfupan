import {valueOfAmount} from './sales-checks.mjs';

// A short page is allowed, but the next offset must equal the number of rows received.
export async function fetchReportPages(toolId, params, {call, pageSize=1000, retry=async n=>new Promise(resolve=>setTimeout(resolve,n*3000))}) {
    const orders=toolId==='query_order_profit_list';
    if(!Number.isSafeInteger(pageSize)||pageSize<=0)throw Error('分页大小无效');
    const size=Math.min(pageSize, orders?200:500);
    const format=orders?String:Number;
    const rows=[], seen=new Set();
    let total=null, summary=null, retries=0;
    const fail=reason=>{throw Error(toolId+' 分页不完整：'+reason)};
    while(total==null||rows.length<total){
        const d=await call(toolId,{...params,offset:format(rows.length),length:format(size)});
        const count=d?.total;
        if(!['number','string'].includes(typeof count)||!/^\d+$/.test(String(count))||
            !Number.isSafeInteger(+count)||+count>500000)fail('总行数缺失或无效');
        if(!Array.isArray(d.list))fail('明细缺失');
        if(total===null){
            total=+count;
            summary=d.total_sum??null;
        }
        if(+count!==total)fail('总行数变化');
        for(const k of ['amount','gross_profit','volume']){
            if(summary?.[k]!=null && d.total_sum?.[k]!=null &&
                valueOfAmount(summary[k])!==valueOfAmount(d.total_sum[k]))fail('批次汇总变化');
        }
        const page=d.list;
        if(page.length>size||rows.length+page.length>total)fail('明细超过声明行数');
        if(!page.length&&rows.length<total){
            if(retries>=2)fail(rows.length+'/'+total);
            await retry(++retries);
            continue;
        }
        retries=0;
        for(const row of page){
            if(!row||typeof row!=='object')fail('记录格式无效');
            const key=orders
                ? JSON.stringify([row.sids??row.sid,row.msku||row.local_sku||row.local_sku_name||row,
                    (row.price_list||[]).map(p=>[p.sid,p.asin,p.msku||p.seller_sku]).sort()])
                : String(row.asin||'').trim();
            if(!key||seen.has(key))fail('汇总行标识缺失或重复');
            seen.add(key);
            rows.push(row);
        }
    }
    return {total,total_sum:summary,list:rows};
}

export function validateRunMode({patch,dryRun,fixtures,shopLimit,upload}) {
    if(patch && (fixtures||dryRun||shopLimit>0))throw Error('成本回填需要完整店铺，不能与试跑或离线样本组合');
    if(!dryRun&&upload&&(fixtures||shopLimit>0))throw Error('禁止用离线样本或部分店铺覆盖云端日表，请使用 --dry-run');
}

const TRANSIENT_SHOP_ERROR=/分页不完整|超时|timeout|429|500|504|fetch failed|ECONN/i;
export async function retryTransient(task,{attempts=3,wait=n=>new Promise(resolve=>setTimeout(resolve,n*2000)),retryIf=message=>TRANSIENT_SHOP_ERROR.test(message)}={}) {
    let last;
    for(let attempt=1;attempt<=attempts;attempt++){
        try{return await task(attempt)}
        catch(error){
            last=error;
            if(attempt===attempts||!retryIf(String(error?.message||error)))throw error;
            await wait(attempt);
        }
    }
    throw last;
}


// Cost-only runs rewrite a complete business day. A server-side page cap must never
// be interpreted as the end of the day. Require an exact count and a stable row key.
export async function readPatchDay({date,currency,baseUrl,headers,request=fetch}) {
    const rows=[], seen=new Set();
    let total=null;
    while(total===null||rows.length<total){
        const params=new URLSearchParams({select:'*',date:'eq.'+date,currency:'eq.'+currency,
            order:'sid.asc,asin.asc',limit:'1000',offset:String(rows.length)});
        const res=await request(baseUrl+'/rest/v1/fact_daily?'+params,{headers:{...headers,Prefer:'count=exact'}});
        if(!res.ok)throw Error('日明细读取失败 HTTP '+res.status);
        const page=await res.json();
        const range=/^(?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(res.headers.get('content-range')||'');
        if(!Array.isArray(page)||!range||!Number.isSafeInteger(+range[3]))throw Error('日明细缺少精确总数');
        if(total==null)total=+range[3];
        if(total!==+range[3]||rows.length+page.length>total||
            total>0&&(!page.length||+range[1]!==rows.length||+range[2]!==rows.length+page.length-1))
            throw Error('日明细分页不完整或总数变化');
        for(const r of page){
            const key=JSON.stringify([String(r.sid),r.asin]);
            if(r.date!==date||r.currency!==currency||!r.sid||!r.asin||seen.has(key))
                throw Error('日明细跨范围或商品重复');
            seen.add(key);
            rows.push(r);
        }
    }
    return rows;
}
