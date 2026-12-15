/**
 * 只读补数。按已有补数包或同步快照的店铺与 ASIN 范围拉取领星日数据。
 * node scripts/sync/traffic-pack.mjs <范围.json> 2026-12-01 2026-12-12
 * 只在 reports 输出，不上传，不写原文件。凭据来自 LINGXING_MCP_KEY。
 */
import fs from 'node:fs';
import { createClient } from '../lingxing-client.mjs';
import { toDataRow } from './mapper.mjs';

const [scope,from,to] = process.argv.slice(2);
const valid = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
if (!scope || !valid(from) || !valid(to) || from>to) throw Error('请提供范围 JSON、开始日期和结束日期，日期格式 YYYY-MM-DD');
const days=1+(Date.parse(to)-Date.parse(from))/86400000;
const src=JSON.parse(fs.readFileSync(scope,'utf8'));
const groups=new Map();
for(const row of src.rows ?? src.daily ?? []){
    const id = row.child_asin || row.asin;
    if(!row.shop_name || !row.country || !/^[0-9A-Z]{10}$/.test(id)) throw Error('输入中存在无效店铺、站点或 ASIN');
    const key=JSON.stringify([row.shop_name,row.country]);
    if(!groups.has(key))groups.set(key,new Set());
    groups.get(key).add(id);
}
const count=[...groups.values()].reduce((s,g)=>s+g.size,0)*days;
if(!count || count>200000 || days>31) throw Error('范围须在 1–31 天内且至多 20 万条有效日记录');
const client=createClient();
const shops=(await client.call('get_my_sids',null)).list.filter(s=>!s.is_concept);
const rows=[];
for(const [key,ids] of groups){
    const candidates=shops.filter(s=>JSON.stringify([s.name,s.country])===key);
    if(candidates.length!==1) throw Error('店铺和站点匹配不唯一，请刷新范围文件');
    const shop=candidates[0];
    // 同销量商品的跨页顺序会漂移，将 ASIN 分组控制在一页内。
    const batch=Math.min(100,Math.floor(500/days));
    const asins=[...ids];
    for(let start=0;start<asins.length;start+=batch){
        const part=asins.slice(start,start+batch);
        const response=await client.call('query_product_performance_asin_lists',{
            start_date:from,end_date:to,date_view_type:'day',date_view_order_type:0,
            summary_field:'asin',turn_on_summary:1,currency_code:'USD',date_range_type:0,
            sids:String(shop.id),search_field:'asin',search_value:part,offset:0,length:500,
        });
        const seen=new Set();
        for(const row of response.list){
            const k=row.rdate+'|'+row.asin;
            if(!part.includes(row.asin)||!valid(row.rdate)||row.rdate<from||row.rdate>to||seen.has(k))
                throw Error('领星返回跨范围或重复的日记录，已终止');
            seen.add(k);
            const r=toDataRow({shop,row,date:row.rdate});
            if(JSON.stringify([r.shop_name,r.country])!==key) throw Error('领星返回的店铺或站点与请求不符');
            if(r.clicks<0){r.clicks=undefined;r.ads_missing=true;}
            const {date,shop_name,country,child_asin,sales_quantity,sessions,sessions_status,page_views,
                bsr_category,bsr_rank,sub_rank_category,sub_rank,rank_date,rating,review_count,ad_spend,ad_sales,ad_orders,clicks,impressions,order_quantity,ads_missing}=r;
            rows.push({date,shop_name,country,child_asin,sales_quantity,sessions,sessions_status,page_views,
                bsr_category,bsr_rank,sub_rank_category,sub_rank,rank_date,rating,review_count,ad_spend,ad_sales,ad_orders,clicks,impressions,order_quantity,ads_missing});
        }
        if(seen.size!==days*part.length || Number(response.total)!==seen.size)
            throw Error('日明细不完整，请核对是否有 ASIN 已下架或店铺变更。未生成补数包。');
    }
    console.log('已验证 '+rows.length+' / '+count+' 行');
}
fs.mkdirSync('reports',{recursive:true});
const file='reports/TELOS-领星MCP补数-'+from+'-'+to+'-'+Date.now()+'.json';
fs.writeFileSync(file,JSON.stringify({source:'lingxing-mcp',rows}),{flag:'wx'});
console.log(file);
