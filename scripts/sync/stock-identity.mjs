import {inventorySnapshotFields} from '../../shared/source-fields.mjs';
// seller_sku is the seller listing. sku alone may refer to a product shared across listings.
const clean = value => String(value ?? '').trim();
export function inventoryIdentity(item,shop){
    const msku=[item.seller_sku,item.msku,item.sku].map(clean).find(Boolean);
    if(!msku)throw Error('库存明细缺少 MSKU，停止发布');
    return {msku,item_key:JSON.stringify([clean(item.asin),clean(item.fnsku)]),
      country:clean(shop.country)||null,brand:clean(item.product_brand_text)||null};
}

const qty = (value) => {
    const n = Number(String(value ?? '').replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
};

/** 领星常把 total_onhand_quantity / quantity 留 0，真实在仓数在 total。 */
export function inventoryOnHand(item) {
    for (const key of ['total_onhand_quantity', 'quantity', 'total']) {
        const value = qty(item?.[key]);
        if (value) return value;
    }
    return qty(item?.afn_fulfillable_quantity) + qty(item?.afn_reserved_quantity)
        + qty(item?.afn_inbound_shipped_quantity) + qty(item?.afn_inbound_receiving_quantity)
        + qty(item?.afn_inbound_working_quantity) + qty(item?.afn_researching_quantity)
        + qty(item?.afn_unsellable_quantity);
}

export function distinctInventory(rows,extended){
    const unique=new Map();
    for(const row of rows){
        const key=JSON.stringify([row.date,row.sid,row.msku,extended?row.item_key:null]);
        const previous=unique.get(key);
        if(previous){
            if(JSON.stringify(previous)!==JSON.stringify(row))
                throw Error(extended?'库存同一标识下的数量或属性冲突，保留原快照':'库存存在多个 FNSKU，请先执行 20261215_retention.sql');
            continue;
        }
        unique.set(key,row);
    }
    return Array.from(unique.values(),row=>{
        if(extended)return {...row,expected_rows:unique.size};
        const {item_key,country,brand,...legacy}=row;
        return legacy;
    });
}

const num = qty;
const text = (value) => (value === null || value === undefined ? null : String(value).slice(0, 500));

export function inventoryRow(date,sid,item,shop) {
    return {
        date,
        sid,
        asin: text(item.asin),
        ...inventoryIdentity(item,shop),
        fnsku: text(item.fnsku),
        product_name: text(item.product_name || item.name),
        shop_name: text(item.seller_name || shop.name),
        parent_asin: text(item.parent_asin_real || (Array.isArray(item.parent_asin_arr) ? item.parent_asin_arr[0] : null)),
        fulfillable: num(item.afn_fulfillable_quantity),
        reserved: num(item.afn_reserved_quantity),
        inbound_shipped: num(item.afn_inbound_shipped_quantity),
        inbound_receiving: num(item.afn_inbound_receiving_quantity),
        inbound_working: num(item.afn_inbound_working_quantity),
        researching: num(item.afn_researching_quantity),
        unsellable: num(item.afn_unsellable_quantity),
        total_onhand: inventoryOnHand(item),
        days_of_supply: num(item.historical_days_of_supply),
        sell_through: num(item.sell_through),
        health: text(item.fba_inventory_level_health_status || item.warn_status_name),
        unit_cost: num(item.cg_price ?? item.quantity_price),
        total_cost: num(item.total_cost ?? item.total_amount),
        pic_url: text(item.pic_url || item.small_image_url),
        age_raw: inventorySnapshotFields(item),
    };
}
