import {fetchTable, isValidDate} from '../../serverless/supabase.js';
import {restoreInventory} from '../../serverless/inventory-archive.js';
import {isDeepStrictEqual} from 'node:util';

const identity = row => JSON.stringify([row.date,row.sid,row.msku,row.asin,row.fnsku]);
const fields = ['fulfillable','reserved','inbound_shipped','inbound_receiving','inbound_working',
    'researching','unsellable','unit_cost','total_cost','days_of_supply','sell_through'];

export function verifySnapshot(live,archive) {
    if (!archive?.length || live.length!==archive.length) throw Error('库存归档与明细行数不符');
    const byKey = new Map(archive.map(r=>[identity(r),r]));
    for (const row of live) {
        const key=identity(row), saved=byKey.get(key);
        // 旧版 total_onhand 可能是占位零。逐项核对原始分量，历史页按现行规则重算合计。
        if (!saved || fields.some(field=>Number(row[field]??0)!==Number(saved[field]??0)) ||
            (Number(row.total_onhand)>0 && Number(row.total_onhand)!==saved.total_onhand) ||
            !isDeepStrictEqual(row.age_raw,saved.age_raw)) throw Error('库存归档与明细内容不符，保留原快照');
        byKey.delete(key);
    }
    return live.length;
}

async function snapshotCount(date){
    let total=null;
    await fetchTable('fact_inventory',{select:'date',date:'eq.'+date},1,{onTotal:n=>{total=n}});
    if(!Number.isSafeInteger(total))throw Error('无法核实库存行数');
    return total;
}

export async function checkArchive(date) {
    if(!isValidDate(date))throw Error('库存日期无效');
    const archive=await restoreInventory(date,process.env.LINGXING_CURRENCY||'USD');
    if(!archive?.length)throw Error(date+' 没有原始库存快照，禁止用当前库存代填');
    const total=await snapshotCount(date);
    if(total){
        const rows=await fetchTable('fact_inventory',{date:'eq.'+date,select:'*',order:'sid.asc,msku.asc,asin.asc,fnsku.asc'},
            500000,{rejectIfOverflow:true});
        if(rows.length!==total)throw Error('核对时库存总数发生变化');
        verifySnapshot(rows,archive);
    }
    console.log(date+' 私有归档可回读 '+archive.length+' 行，已对比在线明细 '+total+' 行');
    return total;
}

// 最新快照已写齐、旧日可完整回读才精简。归档不在此处删除。
export async function compactPrevious({latest,expected,count=snapshotCount,check=checkArchive,remove,
    previous=async()=> (await fetchTable('fact_inventory',
        {select:'date',date:'lt.'+latest,order:'date.desc'},1))[0]?.date}) {
    if(!isValidDate(latest)||!expected||await count(latest)!==expected)throw Error('新库存未写齐，保留旧库存');
    const date=await previous();
    if(!date)return;
    if(!isValidDate(date)||date>=latest||!(await check(date)))throw Error('旧库存校验未通过');
    await remove(date);
    console.log(date+' 已转为按需读取');
}
