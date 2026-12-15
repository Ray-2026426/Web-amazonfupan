// seller_sku is the seller listing. sku alone may refer to a product shared across listings.
const clean = value => String(value ?? '').trim();
export function inventoryIdentity(item,shop){
    const msku=[item.seller_sku,item.msku,item.sku].map(clean).find(Boolean);
    if(!msku)throw Error('库存明细缺少 MSKU，停止发布');
    return {msku,item_key:JSON.stringify([clean(item.asin),clean(item.fnsku)]),
      country:clean(shop.country)||null,brand:clean(item.product_brand_text)||null};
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
