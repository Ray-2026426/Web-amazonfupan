import type {DataRow} from '../types';
import {identity,sumRows} from './contribution';
import {productKey} from './workbench';

export const divide=(a:number|null,b:number|null)=>a!=null&&b>0?a/b:null;
export function groupRows<T>(rows:T[],key:(r:T)=>string){
    const groups=new Map<string,T[]>();
    for(const r of rows){
        const id=key(r);
        if(!groups.has(id))groups.set(id,[]);
        groups.get(id).push(r);
    }
    return groups;
}
export const parentParts=(r:DataRow)=>[identity(r,'country'),identity(r,'parent_asin')];
export function productGroups(rows:DataRow[],children:boolean){
    return [...groupRows(rows,children?productKey:r=>JSON.stringify(parentParts(r)))].map(([id,items])=>{
        const row=items.find(r=>r.sessions_status!=='cost_only')||items[0];
        const parts=parentParts(row);
        const parent=row.parent_asin?.trim();
        const child=row.child_asin?.trim();
        return {id,parts,rows:items,name:children?[row.shop_name,child||'未分配'].join(' · '):parts.join(' · '),
            imageAsin:children?child:parent&&parent!==child?parent:child,
            detail:row.product_name,search:items.map(r=>[r.manager,r.child_asin,r.product_name,r.shop_name].join(' ')).join(' ')};
    });
}
export type ProductGroup=ReturnType<typeof productGroups>[number];
const adKeys=['ad_spend','ad_sales','ad_orders','clicks','impressions'];
function total(rows:DataRow[],field:keyof DataRow){
    if(!rows.length)return null;
    let n=0;
    for(const r of rows){
        // 旧快照可能只标注整组广告缺失，没有逐列标记。
        if(r.ads_missing&&adKeys.includes(field)&&!r.missing_fields?.some(k=>adKeys.includes(k)))return null;
        const value=Number(r[field]);
        if(r[field]==null||!Number.isFinite(value)||r.missing_fields?.includes(field)||value<0&&field!=='natural_orders')return null;
        n+=value;
    }
    return n;
}
export function adMetrics(rows:DataRow[]){
    const sales=sumRows(rows,'sales_amount'),profit=sumRows(rows,'gross_profit');
    const spend=total(rows,'ad_spend'),output=total(rows,'ad_sales'),paid=total(rows,'ad_orders');
    const clickRows=rows.filter(r=>r.sessions_status!=='cost_only'&&total([r],'clicks')!=null);
    const clicks=total(clickRows,'clicks'),impressions=total(clickRows,'impressions');
    const clickSpend=total(clickRows,'ad_spend'),clickOrders=total(clickRows,'ad_orders');
    const products=rows.filter(r=>r.sessions_status!=='cost_only');
    const natural=total(products,'natural_orders'),orders=total(products,'order_quantity');
    const negative=products.filter(r=>r.natural_orders<0).length;
    const organicShare=!negative&&natural!=null&&paid!=null?divide(natural,natural+paid):null;
    const usable=products.filter(r=>!r.traffic_conflict&&r.sessions_status!=='pending'&&r.sessions_status!=='missing'&&
        !r.missing_fields?.includes('sessions')&&(r.sessions>0||r.sessions===0&&r.sessions_status==='reported'&&!r.sales_quantity&&!r.order_quantity));
    const visits=total(usable,'sessions'),views=total(usable,'page_views'),matchedOrders=total(usable,'order_quantity');
    return {sales,profit,margin:divide(profit,sales),spend,output,paid,clicks,impressions,orders,natural,negative,organicShare,
        acos:divide(spend,output),roas:divide(output,spend),ctr:divide(clicks,impressions),cpc:divide(clickSpend,clicks),clickSamples:clickRows.length,
        tacos:divide(spend,sales),adCvr:divide(clickOrders,clicks),cpa:divide(spend,paid),
        visits,views,matchedOrders,units:total(usable,'sales_quantity'),cvr:divide(matchedOrders,visits),
        usable:usable.length,samples:products.length};
}
export function channelMix(rows:DataRow[]){
    return (['sp','sb','sbv','sd'] as const).map(k=>{
        const spend=total(rows,`${k}_spend`),output=total(rows,`${k}_sales`);
        return {name:k.toUpperCase(),spend,output,acos:divide(spend,output),roas:divide(output,spend)};
    });
}
export function acosBands(items:ReturnType<typeof adMetrics>[]){
    const bins=['<10%','10–20%','20–30%','30–50%','50–100%','≥100%','无销售','销售缺失'].map(name=>({name,count:0,spend:0}));
    for(const r of items){
        if(!(r.spend>0))continue;
        const bin=bins[r.output==null?7:r.output===0?6:[.1,.2,.3,.5,1,Infinity].findIndex(n=>r.acos<n)];
        bin.count++;bin.spend+=r.spend;
    }
    return bins.filter((b,i)=>i!==7||b.count);
}

export type CampaignLine={
    date:string;asin:string;sid:string;shop:string;country:string;currency:string;campaign:string;
    mode:string;spend:number;output:number|null;orders:number|null;
};
export function matchCampaigns(lines:CampaignLine[],rows:DataRow[],from:string,to:string){
    const index=groupRows(rows.filter(r=>r.child_asin&&r.sessions_status!=='cost_only'),r=>r.child_asin.trim().toUpperCase());
    const matched:(CampaignLine & {row:DataRow;store:string;storeKey:string})[]=[];
    for(const line of lines){
        if(!line.date||line.date<from||line.date>to||line.currency!=='USD')continue;
        const row=index.get(line.asin)?.find(r=>(r.granularity!=='day'||r.date===line.date)&&
            (r.currency||'USD').toUpperCase()===line.currency&&
            (!line.country||line.country===r.country)&&(!line.shop||line.shop===r.shop_name)&&
            (line.sid&&r.sid?line.sid===String(r.sid):line.shop&&line.country));
        if(row)matched.push({...line,row,store:[row.country,row.shop_name].join(' · '),storeKey:String(row.sid||row.shop_name)+'/'+row.country});
    }
    const campaigns=[...groupRows(matched,r=>JSON.stringify([r.storeKey,r.campaign,r.mode]))].map(([id,set])=>{
        const {store,mode,campaign}=set[0];
        return {id,name:campaign,detail:store+' · '+mode,mode,store,...campaignTotals(set)};
    });
    const byProduct=groupRows(matched,r=>productKey(r.row));
    const products=[...byProduct.values()].map(items=>items[0].row);
    return {matched:matched.length,campaigns,byProduct,products};
}
/** 领星活动报告没有商品编号，按店铺和活动汇总，不要求逐日商品行。 */
export function campaignBoard(lines:CampaignLine[]){
    const matched=lines.flatMap(line=>{
        if(!(line.spend>0)&&!(line.output>0))return [];
        const store=[line.country,line.shop].filter(Boolean).join(' · ')||'未识别店铺';
        return [{...line,store,storeKey:String(line.sid||line.shop)+'/'+line.country}];
    });
    const campaigns=[...groupRows(matched,r=>JSON.stringify([r.storeKey,r.campaign,r.mode]))].map(([id,set])=>{
        const {store,mode,campaign}=set[0];
        return {id,name:campaign,detail:store+' · '+mode,mode,store,...campaignTotals(set)};
    });
    return {matched:matched.length,campaigns,byProduct:new Map<string,typeof matched>(),products:[] as DataRow[]};
}
export function campaignTotals(rows:Pick<CampaignLine,'spend'|'output'|'orders'>[]){
    const spend=rows.reduce((s,r)=>s+r.spend,0);
    const output=rows.every(r=>r.output!=null)?rows.reduce((s,r)=>s+(r.output as number),0):null;
    const orders=rows.every(r=>r.orders!=null)?rows.reduce((s,r)=>s+(r.orders as number),0):null;
    return {spend,output,orders,roas:divide(output,spend),acos:divide(spend,output)};
}
