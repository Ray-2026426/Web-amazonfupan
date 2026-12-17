import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {valueOfAmount} from './sales-checks.mjs';

const cents=n=>Math.round(n*100);
export function reviewSales(runs,from,to,currency='USD') {
    const byDate=new Map();
    for(const run of runs){
        if(run.currency!==currency||run.report?.ok!==true||run.failedShopCalls!==0||
            !Number.isFinite(Date.parse(run.at)))continue;
        for(const r of run.report.reconciliations||[]){
            if(!/^\d{4}-\d\d-\d\d$/.test(r.date)||r.date<from||r.date>to)continue;
            const a=valueOfAmount(r.actualAmount),b=valueOfAmount(r.expectedAmount);
            if(a==null||b==null)continue;
            const date=r.date;
            const at=new Date(run.at).toISOString();
            if(!byDate.has(date))byDate.set(date,new Map());
            const history=byDate.get(date);
            const product=cents(a),orders=cents(b);
            if(history.has(at)&&(history.get(at).product!==product||history.get(at).orders!==orders))
                throw Error(date+' 同一批次存在不同金额，暂停比较');
            history.set(at,{at,product,orders,gap:product-orders});
        }
    }
    return [...byDate.keys()].sort().map(date=>{
        const history=[...byDate.get(date).values()].sort((a,b)=>a.at.localeCompare(b.at));
        const latest=history.at(-1),first=history[0];
        const diff=field=>history.length>1?latest[field]-first[field]:null;
        return {date,history,latest,productChange:diff('product'),orderChange:diff('orders'),gapChange:diff('gap')};
    });
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    const [from='2026-12-13',to='2026-12-15',currency='USD']=process.argv.slice(2);
    const dir=resolve('data','snapshot','runs');
    const runs=[];
    for(const file of (await readdir(dir)).filter(f=>f.endsWith('.json')))
        runs.push(JSON.parse(await readFile(resolve(dir,file),'utf8')));
    const rows=reviewSales(runs,from,to,currency);
    if(!rows.length)throw Error('没有符合条件的双来源对账记录');
    const money=n=>n==null?'—':(n/100).toFixed(2);
    console.log('业务日 | 同步完成时间 UTC | 产品表现 '+currency+' | 订单利润 '+currency+' | 跨表差额 | 相对首批差额变化');
    for(const {date,history} of rows)for(const [i,b] of history.entries())
        console.log([date,b.at,money(b.product),money(b.orders),money(b.gap),i?money(b.gap-history[0].gap):'—'].join(' | '));
    console.log('各业务日仅取最后一批，合计 '+rows.length+' 天，跨表差额 '+money(rows.reduce((n,r)=>n+r.latest.gap,0))+' '+currency);
}
