import {FIELD_MAPPINGS} from './field-mapping.mjs';

export const sourceNames={pp:'产品表现表',op:'订单利润表',inv:'库存表'};
export const sourceTools={pp:'query_product_performance_asin_lists',op:'query_order_profit_list',inv:'get_fba_stock_list'};
// Accept a single sync manifest or an exported group of reports. Only keep field
// names and counts, never raw pages, the storage object list or row values.
export function readFieldCatalogs(input){
    const sources=Array.isArray(input?.sources)?input.sources:[input];
    if(!sources.length||sources.length>Object.keys(sourceTools).length)throw Error('目录来源无效');
    const result={};
    const date=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
    for(const c of sources){
        const source=c?.source;
        if(typeof source!=='string'||!Object.hasOwn(sourceTools,source)||result[source]||
           !date(c.date)||(c.fromDate!=null&&(!date(c.fromDate)||c.fromDate>c.date))||
           !Number.isSafeInteger(c.rows)||c.rows<0||!Array.isArray(c.fields))throw Error('目录批次无效');
        const seen=new Set();
        const fields=c.fields.map(f=>{
            if(typeof f?.path!=='string'||!f.path.trim()||seen.has(f.path)||!Number.isSafeInteger(f.nonempty)||
               f.nonempty<0||f.nonempty>c.rows||(f.present!=null&&(!Number.isSafeInteger(f.present)||f.present<f.nonempty||f.present>c.rows)))
                throw Error('字段统计无效');
            seen.add(f.path);
            return {path:f.path,nonempty:f.nonempty,...(f.present==null?{}:{present:f.present})};
        });
        result[source]={source,date:c.date,...(c.fromDate?{fromDate:c.fromDate}:{}),rows:c.rows,fields};
    }
    return result;
}
export const ageFields={
    age_0_30:'inv_age_0_to_30_days',age_31_60:'inv_age_31_to_60_days',age_61_90:'inv_age_61_to_90_days',
    age_91_180:'inv_age_91_to_180_days',age_181_270:'inv_age_181_to_270_days',age_271_330:'inv_age_271_to_330_days',
    age_331_365:'inv_age_331_to_365_days',age_365_plus:'inv_age_365_plus_days',
};
export const inventoryPrices={
    fba_sellable_cost:'afn_fulfillable_quantity_price',fba_reserved_cost:'afn_reserved_quantity_price',
    fba_inbound_shipped_cost:'afn_inbound_shipped_quantity_price',fba_inbound_receiving_cost:'afn_inbound_receiving_quantity_price',
    fba_unsellable_cost:'afn_unsellable_quantity_price',
    ...Object.fromEntries(Object.entries(ageFields).map(([k,v])=>[k+'_cost',v.replace(/_days$/,'_price')]))
};
// 同一份 JSON 快照附带本行的分类和分项金额，旧快照仍可按原有库龄键读取。
export function inventorySnapshotFields(item){
    const result={},detail={};
    const category=String(item.category_level2??'').trim();
    if(category)detail.category_2=category;
    for(const [k,source] of Object.entries({...ageFields,...inventoryPrices})){
        const n=Number(String(item[source]??'').replace(/,/g,''));
        if(!Number.isFinite(n)||!n)continue;
        if(k.endsWith('_cost'))detail[k]=n;
        else result[k]=n;
    }
    if(Object.keys(detail).length)result.detail=detail;
    return Object.keys(result).length?result:null;
}
const inventory=[
    ['库存 ASIN','asin','asin'],['卖家 SKU','msku','seller_sku | msku | sku'],['FNSKU','fnsku','fnsku'],
    ['品牌','brand','product_brand_text'],['商品名','product_name','product_name | name'],
    ['库存店铺','shop_name','seller_name'],['父 ASIN','parent_asin','parent_asin_real | parent_asin_arr[0]'],
    ['FBA 可售','fulfillable','afn_fulfillable_quantity'],['预留','reserved','afn_reserved_quantity'],
    ['实际在途','inbound_shipped','afn_inbound_shipped_quantity'],['入库中','inbound_receiving','afn_inbound_receiving_quantity'],
    ['待发货','inbound_working','afn_inbound_working_quantity'],['调查中','researching','afn_researching_quantity'],
    ['不可售','unsellable','afn_unsellable_quantity'],['在仓合计','total_onhand','total_onhand_quantity | quantity | total'],
    ['历史供应天数','days_of_supply','historical_days_of_supply'],['售罄率','sell_through','sell_through'],
    ['库存健康','health','fba_inventory_level_health_status | warn_status_name'],
    ['单位成本','unit_cost','cg_price | quantity_price'],['库存总成本','total_cost','total_cost | total_amount'],
    ['商品图片','pic_url','pic_url | small_image_url'],
    ['二级类目','age_raw.detail.category_2','category_level2'],
    ...Object.entries(inventoryPrices).map(([field,key])=>[field.startsWith('age_')?
        '库龄 '+field.slice(4,-5).replace('_plus',' 以上').replace('_','–')+' 天金额':
        ({fba_sellable_cost:'可售金额',fba_reserved_cost:'预留金额',fba_inbound_shipped_cost:'实际在途金额',
        fba_inbound_receiving_cost:'入库中金额',fba_unsellable_cost:'不可售金额'})[field],'age_raw.detail.'+field,key]),
    ...Object.entries(ageFields).map(([field,key])=>['库龄 '+field.slice(4).replace('_plus',' 以上').replace('_','–')+' 天','age_raw.'+field,key])
];
const extra=[
    ['op','FBA 国际运费','fba_international_fee','shared_fba_international_inbound_fee'],
    ['op','跨表销售核对','order_amount','amount'],['op','店铺归属','sid','sid | sids | sids[] | price_list[].sid'],
    ['op','商品归属','asin','asin | price_list[].asin'],
    ['op','商品图片关联 SKU','msku','msku | local_sku | local_sku_name | price_list[0].msku | price_list[0].local_sku | price_list[0].seller_sku | price_list[0].sku'],
    ['op','商品图片关联品名','local_name','price_list[0].local_name | local_name | price_list[0].item_name'],
    ['pp','排名日期','rank_date','rdate'],['pp','父体回退','parent_asin','parent_asin'],
    ['pp','品名回退','product_name','local_name'],
    ['pp','SKU','sku','price_list[].local_sku'],['pp','MSKU','msku','price_list[].seller_sku'],
    ['pp','访问量分端回退','sessions','sessions + sessions_mobile'],['pp','浏览量分端回退','page_views','page_views + page_views_mobile'],
    ...inventory.map(row=>['inv',...row])
];
const formula=[
    ['pp','订单转化率','CVR','订单量 ÷ 访问量','order_items / sessions_total'],
    ['pp','点击率','CTR','点击 ÷ 曝光','clicks / impressions'],['pp','点击成本','CPC','广告费 ÷ 点击','spend / clicks'],
    ['pp','广告转化率','广告 CVR','广告单 ÷ 点击','ad_order_quantity / clicks'],
    ['pp','广告销售成本比','ACOS','广告费 ÷ 广告销售额','spend / ad_sales_amount'],
    ['pp','广告占比','TACOS','广告费 ÷ 销售额','spend / amount'],
    ['pp','广告回报','ROAS','广告销售额 ÷ 广告费','ad_sales_amount / spend'],
    ['op','加回国际运费后毛利','adjusted_gross_profit','按总控设置启用','op.gross_profit + abs(op.shared_fba_international_inbound_fee)'],
    ['op','毛利率','gross_margin','所选毛利 ÷ 产品表现销售额','(gross_profit 或 adjusted_gross_profit) / pp.amount'],
    ['op','退款金额占比','refund_share','退款绝对额 ÷ 产品表现销售额','abs(op.refund_amount) / pp.amount'],
    ['inv','库存店铺与国家','sid / country','按店铺请求范围关联','get_my_sids.id / get_my_sids.country'],
    ['inv','可售天数','cover','可售库存 ÷ 区间日均销量','inv.afn_fulfillable_quantity / (pp.volume / 天数)']
];
const normalize=p=>p.split('@')[0].replace(/\[\d+\]/g,'[]');
// Search hints for the original report only. These never opt a field into the
// financial mapper or replace a ratio calculated from aggregate amounts.
const rawLabels={
    sid:'店铺 ID',sids:'店铺 ID 列表',sku:'SKU',spu:'SPU',asin:'ASIN',msku:'卖家 SKU',fnsku:'FNSKU',
    currency_code:'币种',currency_icon:'币种符号',item_name:'商品标题',small_image_url:'商品缩略图',
    product_create_time:'商品创建时间',product_tags:'商品标签',developer_names:'开发人员',suppliers:'供应商',
    gross_profit:'毛利额',gross_margin:'毛利率',predict_gross_profit:'预估毛利额',predict_gross_margin:'预估毛利率',
    avg_gross_profit:'平均毛利',volume:'销量',net_amount:'净额',tax_amount:'税相关金额（口径待核）',
    ctr:'点击率 CTR',acos:'广告销售成本比 ACOS',roas:'广告回报 ROAS',tacos:'广告占比 TACOS',
    cpc:'点击成本 CPC',cpm:'千次曝光成本 CPM',cvr:'转化率 CVR',ad_cvr:'广告转化率',
    volume_cvr:'销量转化率',nature_cvr:'自然转化率',nature_order_rate:'自然订单占比',
    ad_direct_sales_amount:'广告直接销售额',ad_direct_order_quantity:'广告直接订单量',
    shared_cost_of_advertising:'分摊广告费',ad_sales_amount:'广告销售额',ad_volume:'广告销量',
    buy_box_percentage:'购物车占比 Buy Box',buy_box_percentage_b2b:'B2B 购物车占比 Buy Box',
    sessions_b2b:'B2B 访问量',b2b_amount:'B2B 销售额',b2b_order_items:'B2B 订单量',b2b_volume:'B2B 销量',
    promotion_amount:'促销金额',promotion_discount:'促销折扣',promotion_order_items:'促销订单量',promotion_volume:'促销销量',
    prev_cate_rank:'上期大类排名',prev_star:'上期评分',ranking_update_time:'排名更新时间',
    return_goods_count:'退货数量',return_goods_rate:'退货率',fba_refunds_quantity:'FBA 退款数量',fbm_refunds_quantity:'FBM 退款数量',
    reserved_customerorders:'客户订单预留',reserved_fc_processing:'仓库处理中预留',reserved_fc_transfers:'仓库调拨预留',
    local_quantity:'本地库存',oversea_quantity:'海外库存',available_inventory:'可用库存',
    available_inventory_available_days:'可用库存可售天数',afn_total_inbound_available_days:'FBA 在途可售天数',
    afn_inbound_shipped_available_days:'已发在途可售天数',afn_total_inbound:'FBA 总在途',
    afn_inbound_shipped_quantity:'FBA 已发在途',afn_inbound_receiving_quantity:'FBA 接收中',
    afn_inbound_working_quantity:'FBA 待发货',afn_reserved_quantity:'FBA 预留',afn_unsellable_quantity:'FBA 不可售',
    fba_storage_quantity_list:'欧洲共享仓明细',total_onhand_quantity:'在仓合计',total_stock_fee:'仓储费合计',
    shared_awd_storage_fee:'AWD 仓储费分摊',shared_awd_transportation_fee:'AWD 运输费分摊',shared_awd_processing_fee:'AWD 处理费分摊',
    shared_fba_removal_fee:'FBA 移除费分摊',shared_fba_disposal_fee:'FBA 弃置费分摊',shared_long_term_storage_fee:'长期仓储费分摊',
    selling_fee_rate:'佣金费率',fulfillment_fee_rate:'配送费率',total_costs:'成本合计',
    estimated_excess_quantity:'预估冗余库存',estimated_storage_cost_next_month:'下月预估仓储成本',
    fba_minimum_inventory_level:'FBA 最低库存水平',low_inventory_level_fee_applied:'低库存水平费适用状态',
    long_term_historical_days_of_supply:'长期历史供应天数',short_term_historical_days_of_supply:'短期历史供应天数',
    recommended_action:'库存建议操作',total_unfulfillable_quantity:'不可售总数',total_fulfillable_quantity:'可售总数',
    carrier_damaged_quantity:'运输损坏数量',customer_damaged_quantity:'客户损坏数量',warehouse_damaged_quantity:'仓库损坏数量',
    defective_quantity:'缺陷品数量',expired_quantity:'过期数量',real_transit_quantity:'实际在途量',
    share_type:'共享库存类型',fulfillment_channel_name:'配送渠道',storage_type_name:'仓储类型',
    afn_fulfillable_quantity_price:'FBA 可售库存金额',afn_reserved_quantity_price:'FBA 预留库存金额',
    afn_inbound_shipped_quantity_price:'FBA 已发在途金额',afn_inbound_receiving_quantity_price:'FBA 接收中金额',
    afn_unsellable_quantity_price:'FBA 不可售库存金额',total_onhand_quantity_price:'在仓合计金额'
};
for(const [range,key] of Object.entries(ageFields)){
    rawLabels[key.replace(/_days$/,'_price')]='库龄 '+range.slice(4).replace('_plus',' 以上').replace('_','–')+' 天金额';
}
for(const days of [7,14,30]){
    rawLabels['volume_'+days+'d']='近 '+days+' 天销量';
    rawLabels['volume_avg_'+days+'d']='近 '+days+' 天日均销量';
}
for(const channel of ['sp','sd','sb','sbv']){
    const prefix=channel==='sb'||channel==='sbv'?'shared_':'';
    const label=channel.toUpperCase()+' ';
    for(const [key,title] of Object.entries({ad_clicks:'点击',ad_impressions:'曝光',ad_order_quantity:'广告订单量',
        ad_direct_order_quantity:'直接广告订单量',ad_direct_sales_amount:'直接广告销售额'})){
        rawLabels[prefix+key+'_'+channel]=label+title;
    }
    rawLabels['ads_'+channel+'_cost']=label+'广告费';
    rawLabels['ad_sales_amount_'+channel]=label+'广告销售额';
}
/** @returns {{label:string,field:string,path:string,kind:string,coverage:string,status?:string,detail?:string}[]} */
export function fieldRows(source,mappings=[],report){
    const overrides=new Map((mappings||[]).map(m=>[m.web_field,m]));
    const paths=new Map((report?.fields||[]).map(f=>[f.path,f]));
    const rows=[],used=new Set();
    function coverage(f){
        if(!f||!report?.rows)return {coverage:report?.rows>0&&report.fields?'未返回':'—'};
        const status=f.nonempty===0?'全部为空':f.nonempty<report.rows?'部分缺失':'覆盖完整';
        const detail=Number.isSafeInteger(f.present)
            ?'未返回 '+(report.rows-f.present)+' 行，返回空值 '+(f.present-f.nonempty)+' 行':undefined;
        return {coverage:f.nonempty+' / '+report.rows,status,detail};
    }
    function add(label,field,path,kind){
        for(const key of path.split(/ [|+] /)){
            const name=normalize(key);
            used.add(name);
            const f=paths.get(name);
            rows.push({label,field,path:key,kind,...coverage(f)});
        }
    }
    for(const m of FIELD_MAPPINGS){
        const config=overrides.get(m.web_field),raw=config?.lingxing_field?.trim()||m.lingxing_field;
        const key=/^(pp|op)\./.test(raw)?raw:'pp.'+raw;
        if(key.startsWith(source+'.'))add(m.web_label,m.web_field,key.slice(source.length+1),key===m.lingxing_field?'默认映射':'自定义映射');
    }
    for(const [s,label,field,path] of extra){
        if(s!==source)continue;
        if(label.includes('分端回退')&&overrides.get(field)?.lingxing_field&&
            overrides.get(field).lingxing_field!==FIELD_MAPPINGS.find(m=>m.web_field===field)?.lingxing_field)continue;
        add(label,field,path,label.includes('回退')?'缺值回退':'固定取值');
    }
    // Expose a requested optional field even when the service omits it on every page.
    if(source==='inv'&&!paths.has('fba_storage_quantity_list'))
        add(rawLabels.fba_storage_quantity_list,'—','fba_storage_quantity_list','可选字段');
    const pathsByName=new Map(FIELD_MAPPINGS.map(m=>[m.lingxing_field,overrides.get(m.web_field)?.lingxing_field||m.lingxing_field]));
    const resolve=path=>path.replace(/(?:pp\.|op\.)?\b[a-z_]+\b/g,key=>{
        const result=pathsByName.get(key.includes('.')?key:source+'.'+key);
        if(!result)return key;
        if(!result.includes('.'))return 'pp.'+result;
        return result===source+'.'+key?key:result;
    });
    for(const [s,label,field,kind,path] of formula)if(s===source)rows.push({label,field,path:resolve(path),kind,coverage:'计算项'});
    for(const [key,f] of paths)if(!used.has(key))rows.push({label:Object.hasOwn(rawLabels,key)?rawLabels[key]:'原始字段',field:'—',path:key,kind:'已归档',...coverage(f)});
    return rows;
}
