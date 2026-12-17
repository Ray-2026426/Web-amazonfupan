// Run old and new rules against the same local inputs. No checkout, file writes or HTTP listener.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const baseline='c0957bba029f0966c7d0d80a72ff16f1717ab966';
const inputs=resolve(process.argv[2]||process.cwd());
const table=k=>JSON.parse(gunzipSync(readFileSync(resolve(inputs,'.tmp-telos',k+'.gz'))));
const pack=JSON.parse(readFileSync(resolve(inputs,'reports/TELOS-领星MCP过程数据-20261201-12.json'),'utf8'));
const inventory=table('inventory'),weekly=table('weekly');
const sources=['utils.ts','utils/workbench.ts','utils/traffic.ts','utils/signals.ts','utils/metrics.ts',
    'components/TableRenderers.tsx','components/InventoryTable.tsx'];
const original=new Map(sources.map(name=>[name,execFileSync('git',['show',baseline+':'+name],{encoding:'utf8'})]));
const end='2026-12-12';
async function evaluate(prior){
    const loaded=new Set();
    const server=await createServer({configFile:false,envFile:false,appType:'custom',esbuild:{jsx:'automatic'},
        server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true,include:[]},
        plugins:[{name:'pinned-report-baseline',enforce:'pre',load(id){
            const name=relative(process.cwd(),id).replaceAll('\\','/');
            if(original.has(name)){
                loaded.add(name);
                return prior?original.get(name):readFileSync(id,'utf8');
            }
        }}]});
    try{
        const [u,w,t,s,,tables,stocks]=await Promise.all(sources.map(name=>server.ssrLoadModule('/'+name)));
        assert.equal(loaded.size,sources.length);
        const enriched=t.enrichTraffic(weekly,t.trafficIndex(pack),'week',end);
        const now=enriched.filter(r=>r.date==='2026-12-06'),last=enriched.filter(r=>r.date==='2026-11-29');
        const totals={current:u.aggregateData(now),last:u.aggregateData(last),year:null};
        const stock=u.aggregateInventoryData(inventory);
        const render=(Comp,props)=>renderToStaticMarkup(React.createElement(Comp,props));
        const reports=[render(tables.PLTable,totals),render(tables.TrafficTable,totals),
            render(stocks.InventoryTable,{data:stock,inventoryRows:inventory,snapshotDate:'2026-12-14'})];
        const summarize=(rows,prev,n)=>new Map(s.queue(w.productList(rows,prev),n,end).map(p=>[
            JSON.stringify([p.row.country,p.row.shop_name,p.row.child_asin||p.row.id]),
            {active:!!p.now.rows,signals:p.signals.map(x=>x.title+'|'+x.level),priority:p.priority,delta:p.delta,refund:p.refund,asin:p.row.child_asin,
             orders:p.trend&&[p.trend.a.orders,p.trend.b.orders]}]));
        return {totals,stock,reports,week:summarize(now,last,7),
            daily:summarize(pack.rows.map(r=>({...r,granularity:'day',stock_missing:true})),[],12)};
    }finally{await server.close()}
}

const before=await evaluate(true),after=await evaluate(false);
assert.deepEqual(after.totals,before.totals);
assert.deepEqual(after.stock,before.stock);
const normalize=html=>html.replaceAll('客单均价','成交均价').replaceAll('客单价','成交均价').replaceAll('会话转化率','每次访问销量');
for(const [i,html] of after.reports.entries()){
    assert.ok(html.length>800&&!/NaN|Infinity/.test(html));
    const prev=normalize(before.reports[i]),next=normalize(html);
    if(prev!==next){
        const pos=[...prev].findIndex((c,j)=>c!==next[j]);
        throw Error('报表 '+i+' 内容不同 '+prev.slice(pos-40,pos+70)+' / '+next.slice(pos-40,pos+70));
    }
}
console.log('Profit, traffic and inventory verified against '+baseline);
for(const key of ['daily','week']){
    const first=before[key],current=after[key],changes={};
    let additional=0,updated=0;
    const bump=key=>changes[key]=(changes[key]??0)+1;
    for(const k of first.keys())assert.ok(current.has(k),'商品在新版中丢失');
    for(const [id,p] of current){
        const old=first.get(id);
        if(!old){
            assert.ok(!p.active&&p.signals.includes('本期缺记录|3'));
            additional++;
            continue;
        }
        const added=p.signals.filter(s=>!old.signals.includes(s));
        const removed=old.signals.filter(s=>!p.signals.includes(s));
        if(added.length||removed.length){
            updated++;
            console.log(key,...JSON.parse(id),added.join(','),removed.join(','),p.orders,'profit change',p.delta?.toFixed(2),'refund',p.refund?.toFixed(4));
        }
        for(const s of added)bump('+'+s);
        for(const s of removed)bump('-'+s);
    }
    assert.deepEqual([first.size,current.size,additional],key==='daily'?[1608,1608,0]:[1457,1579,122]);
    assert.deepEqual(changes,key==='daily'?{'+订单减少待查|2':4}:{'+订单减少待查|2':3,'-转化改善|3':3});
    console.log(key,{old:first.size,current:current.size,additional,updated,changes});
}
