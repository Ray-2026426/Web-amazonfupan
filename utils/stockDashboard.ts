import type {DataRow,FilterState,InventoryRow} from '../types';
import {inventoryShops,isPanEuWarehouse} from '../utils';
import {productKey} from './workbench';
import {hasScope,scopeMatcher} from './workbenchScope';

const key=(shop:string,asin:string)=>JSON.stringify([shop?.trim().toUpperCase(),asin?.trim().toUpperCase()]);
export const inventoryMember=(s:InventoryRow)=>({
    ...s,date:'',child_asin:s.asin,sub_category:s.category_2,
    country:inventoryShops(s.shop_name).length>1?(isPanEuWarehouse(s)?'德国':'共享仓'):s.country
});
export function inventoryScope(stock:InventoryRow[],rows:DataRow[],filters:FilterState) {
    if(!hasScope(filters))return stock;
    const ids=new Set(rows.filter(r=>r.sessions_status!=='cost_only'&&r.shop_name&&r.child_asin)
        .map(r=>key(r.shop_name,r.child_asin)));
    const match=scopeMatcher(filters);
    return stock.filter(s=>{
        const shops=inventoryShops(s.shop_name);
        if(s.asin&&shops.some(shop=>ids.has(key(shop,s.asin))))return true;
        // 库存有货但本期无动销时用快照归属。共享仓只匹配一次，不拆分到站点。
        if(match(inventoryMember(s)))return true;
        // 筛法国等小站点时，仍要带上共用的德国仓库存。
        const countries=(filters.countries||[]).filter(c=>c && c!=='__NONE__');
        return !!countries.length && isPanEuWarehouse(s) && countries.some(c=>['德国','法国','意大利','西班牙','荷兰','比利时','瑞典','波兰','爱尔兰','奥地利'].includes(c))
            && match({...inventoryMember(s),country:countries.find(c=>['德国','法国','意大利','西班牙','荷兰','比利时','瑞典','波兰','爱尔兰','奥地利'].includes(c))||inventoryMember(s).country});
    });
}

export const bands=['不足 7 天','7 至不足 14 天','14–90 天','超过 90 天','有货无销量','无货无销量'] as const;
export function stockHealth(rows:DataRow[],days:number) {
    const items=new Map<string,{latest:DataRow;units:number;missing:boolean}>();
    for(const r of rows){
        if(r.sessions_status==='cost_only'||!r.child_asin||['-','—','Unknown','__UNASSIGNED__'].includes(r.child_asin))continue;
        const id=productKey(r);
        const entry=items.get(id)||{latest:r,units:0,missing:false};
        if(r.date>=entry.latest.date)entry.latest=r;
        entry.units+=r.sales_quantity;
        entry.missing ||= !Number.isFinite(r.sales_quantity)||!!r.missing_fields?.includes('sales_quantity');
        items.set(id,entry);
    }
    let qty=0,known=0,pooled=0,unknown=0,units=0,comparableStock=0,unrated=0;
    const counts=bands.map(()=>0),seen=new Set<string>();
    for(const {latest:r,units:sales,missing} of items.values()){
        const q=r.fba_sellable_qty;
        if(!Number.isFinite(q)||q<0||r.stock_missing||(!r.stockFromInventory&&r.missing_fields?.includes('fba_sellable_qty'))){unknown++;continue}
        known++;qty+=q;
        if(r.stockPools?.length){
            for(const pool of r.stockPools){
                if(seen.has(pool.key))qty-=pool.qty;
                seen.add(pool.key);
            }
            pooled++;continue;
        }
        if(!days||missing||sales<0){unrated++;continue}
        const cover=sales>0?q*days/sales:null;
        if(cover!=null){units+=sales;comparableStock+=q}
        counts[cover==null?(q>0?4:5):cover<7?0:cover<14?1:cover<=90?2:3]++;
    }
    const rated=counts.reduce((n,v)=>n+v,0);
    return {qty:known?qty:null,cover:units>0?comparableStock*days/units:null,counts,rated,unknown,unrated,pooled,
        low:rated?counts[0]+counts[1]:null,slow:rated?counts[3]+counts[4]:null};
}
export const ageKeys=['age_0_30_qty','age_31_60_qty','age_61_90_qty','age_91_180_qty','age_181_270_qty','age_271_330_qty','age_331_365_qty','age_365_plus_qty'] as const;

export const stockDimensions={
    brand:'品牌',country:'站点',category_2:'二级类目',parent_asin:'父体',asin:'子体',
    shop_name:'店铺',manager:'负责人',categorySite:'二级类目 × 站点',siteParent:'站点 × 父体'
};
export type StockDimension=keyof typeof stockDimensions;
export type StockUnit='cost'|'qty';
export const stockMetrics={
    total:'FBA 总库存',sellable:'可售',shipped:'实际在途',receiving:'入库中',unsellable:'不可售',aged:'超 180 天'
};
export type StockMetric=keyof typeof stockMetrics;
export const stockFields=Object.keys(stockMetrics) as StockMetric[];
const statusKeys=['fba_total_qty','fba_sellable_qty','fba_inbound_shipped_qty','fba_inbound_receiving_qty','fba_unsellable_qty'] as const;
type Quantity=typeof statusKeys[number]|typeof ageKeys[number];

function amount(r:InventoryRow,k:Quantity,unit:StockUnit){
    const qty=r.missing_fields?.includes(k)||!Number.isFinite(r[k])?null:r[k];
    if(unit==='qty')return qty;
    const costKey=k.replace(/_qty$/,'_cost') as keyof InventoryRow;
    const value=r[costKey];
    if(!r.missing_fields?.includes(costKey)&&typeof value==='number'&&Number.isFinite(value)&&value>0)return value;
    if(qty===0)return 0;
    // 旧快照把缺失单价写成了 0。有货但无法定价时只计数量。
    return qty>0&&r.fba_total_qty>0&&r.fba_total_cost>0&&!r.missing_fields?.includes('fba_total_cost')
        ? qty*r.fba_total_cost/r.fba_total_qty : null;
}
export function stockSnapshot(rows:InventoryRow[],unit:StockUnit='qty'){
    const sums=new Map<Quantity,number>();
    let priced=0,shared=0,ageRows=0;
    const missing=new Set<Quantity>();
    for(const r of rows){
        if(inventoryShops(r.shop_name).length>1)shared++;
        for(const k of statusKeys){
            const value=amount(r,k,unit);
            if(value==null){missing.add(k);continue}
            if(k==='fba_total_qty')priced++;
            sums.set(k,(sums.get(k)||0)+value);
        }
        if(r.missing_fields?.includes('age')&&unit==='qty')continue;
        if(!ageKeys.some(k=>r[k]>0||(unit==='cost'&&Number(r[k.replace(/_qty$/,'_cost')])>0)))continue;
        const age=ageKeys.map(k=>amount(r,k,unit));
        if(!age.some(v=>v>0))continue;
        ageRows++;
        age.forEach((v,i)=>{if(v!=null)sums.set(ageKeys[i],(sums.get(ageKeys[i])||0)+v)});
    }
    const [total,sellable,shipped,receiving,unsellable]=statusKeys.map(k=>{
        const sum=sums.get(k);
        return sum===0&&missing.has(k)?null:sum??null;
    });
    const ages=ageKeys.map(k=>sums.get(k)??null);
    const older=ages.slice(4);
    const aged=older.some(v=>v!=null)?older.reduce((s,n)=>s+(n??0),0):null;
    return {total,sellable,shipped,receiving,unsellable,ages,aged,ageRows,shared,priced};
}

const clean=(s:string)=>s?.trim()&&!/^(Unknown|未归属|—|-)$/i.test(s.trim())?s.trim():'未分配';
type StockIdentity=Pick<InventoryRow,'asin'|'parent_asin'|'shop_name'|'country'|'brand'|'category_2'|'manager'>;
export function stockParts(r:StockIdentity,dimension:StockDimension){
    const parent=clean(r.parent_asin)==='未分配'&&clean(r.asin)!=='未分配'?'单品 · '+r.asin:clean(r.parent_asin);
    const shops=inventoryShops(r.shop_name);
    const shop=shops.sort().join('、')||'未分配';
    const country=shops.length>1?(isPanEuWarehouse(r)?'德国':'共享仓'):clean(r.country);
    switch(dimension){
        case 'parent_asin':return [parent];
        case 'country':return [country];
        case 'shop_name':return [shop];
        case 'asin':return [clean(r.asin),shop];
        case 'categorySite':return [clean(r.category_2),country];
        case 'siteParent':return [country,parent];
        default:return [clean(r[dimension])];
    }
}
export type StockStep={dimension:StockDimension;id:string;name:string};
export const stockConditions={
    '全部记录':(_r:InventoryRow)=>true,
    '有库存':(r:InventoryRow)=>r.fba_total_qty>0||r.fba_total_cost>0,
    '有在途':(r:InventoryRow)=>r.fba_inbound_shipped_qty>0,
    '有不可售':(r:InventoryRow)=>r.fba_unsellable_qty>0,
    '有超 180 天库存':(r:InventoryRow)=>ageKeys.slice(4).some(k=>r[k]>0),
    '有货缺成本':(r:InventoryRow)=>r.fba_total_qty>0&&amount(r,'fba_total_qty','cost')==null
};
export type StockCondition=keyof typeof stockConditions;
export function selectStock(rows:InventoryRow[],path:StockStep[],query:string,condition:StockCondition='全部记录'){
    const needle=query.trim().toLowerCase();
    return rows.filter(r=>stockConditions[condition](r)&&path.every(p=>JSON.stringify(stockParts(r,p.dimension))===p.id)&&
        (!needle||[r.brand,r.country,r.category_2,r.manager,r.shop_name,r.parent_asin,r.asin,r.msku,r.sku,r.product_name]
            .some(s=>s?.toLowerCase().includes(needle))));
}
export function groupStock(rows:InventoryRow[],dimension:StockDimension,unit:StockUnit){
    const grouped=new Map<string,InventoryRow[]>();
    for(const r of rows){
        const id=JSON.stringify(stockParts(r,dimension));
        if(!grouped.has(id))grouped.set(id,[]);
        grouped.get(id).push(r);
    }
    const summary=stockSnapshot(rows,unit);
    const groups=Array.from(grouped,([id,items])=>{
        const stats=stockSnapshot(items,unit);
        const name=stockParts(items[0],dimension).join(' · ');
        const detail=dimension==='asin'||dimension==='parent_asin'||dimension==='siteParent'?items[0].product_name:'';
        const imageAsin=dimension==='asin'?items[0].asin:dimension==='parent_asin'||dimension==='siteParent'?items[0].parent_asin||items[0].asin:undefined;
        const share=summary.total>0&&stats.total!=null?stats.total/summary.total:null;
        return {id,name,detail,imageAsin,share,...stats};
    });
    return {summary,groups};
}

// 无库存快照时仍可用业绩末次可售量分析。不从销售额推算成本。
export function groupCoverage(rows:DataRow[],days:number,dimension:StockDimension){
    const products=new Map<string,{last:DataRow;records:DataRow[]}>();
    for(const row of rows){
        if(row.sessions_status==='cost_only'||!row.child_asin)continue;
        const id=productKey(row);
        const item=products.get(id)||{last:row,records:[]};
        if(item.last.date<=row.date)item.last=row;
        item.records.push(row);
        products.set(id,item);
    }
    const groups=new Map<string,{name:string;rows:DataRow[];imageAsin?:string}>();
    for(const {last,records} of products.values()){
        const parts=stockParts({...last,asin:last.child_asin,category_2:last.sub_category},dimension);
        const id=JSON.stringify(parts);
        const imageAsin=dimension==='asin'?last.child_asin:dimension==='parent_asin'||dimension==='siteParent'?last.parent_asin||last.child_asin:undefined;
        if(!groups.has(id))groups.set(id,{name:parts.join(' · '),rows:[],imageAsin});
        groups.get(id).rows.push(...records);
    }
    return Array.from(groups,([id,g])=>({id,name:g.name,imageAsin:g.imageAsin,...stockHealth(g.rows,days)}))
        .filter(g=>g.qty!=null).sort((a,b)=>b.qty-a.qty);
}
