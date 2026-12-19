import type {DataRow,FilterState,InventoryRow} from '../types';
import {inventoryShops} from '../utils';
import {productKey} from './workbench';
import {activeFields,scopeMatcher} from './workbenchScope';

const key=(shop:string,asin:string)=>JSON.stringify([shop?.trim().toUpperCase(),asin?.trim().toUpperCase()]);
export function inventoryScope(stock:InventoryRow[],rows:DataRow[],filters:FilterState) {
    if(!activeFields(filters).length)return stock;
    const ids=new Set(rows.filter(r=>r.sessions_status!=='cost_only'&&r.shop_name&&r.child_asin)
        .map(r=>key(r.shop_name,r.child_asin)));
    const match=scopeMatcher(filters);
    return stock.filter(s=>{
        const shops=inventoryShops(s.shop_name);
        if(s.asin&&shops.some(shop=>ids.has(key(shop,s.asin))))return true;
        // 库存有货但本期无动销时用快照归属。共享仓只匹配一次，不拆分到站点。
        return shops.length<=1&&match({...s,date:'',child_asin:s.asin,sub_category:s.category_2});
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
export function stockSnapshot(rows:InventoryRow[]){
    function sum(k:keyof InventoryRow){
        return rows.length&&rows.every(r=>!r.missing_fields?.includes(k)&&Number.isFinite(r[k]))?
            rows.reduce((s,r)=>s+Number(r[k]),0):null;
    }
    const withAge=rows.filter(r=>!r.missing_fields?.includes('age')&&ageKeys.some(k=>r[k]>0));
    const ages=ageKeys.map(k=>withAge.reduce((s,r)=>s+(r[k]||0),0));
    const aged=withAge.length?ages.slice(4).reduce((s,n)=>s+n,0):null;
    return {total:sum('fba_total_qty'),sellable:sum('fba_sellable_qty'),shipped:sum('fba_inbound_shipped_qty'),
        receiving:sum('fba_inbound_receiving_qty'),unsellable:sum('fba_unsellable_qty'),ages,aged,
        ageRows:withAge.length,shared:rows.filter(r=>inventoryShops(r.shop_name).length>1).length};
}
