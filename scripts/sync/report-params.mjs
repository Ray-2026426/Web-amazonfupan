// Same reporting grains and optional fields for local audits and regular sync.
export function productParams(date,currency,sid){
    return {
        start_date:date,end_date:date,date_view_type:'day',date_view_order_type:1,
        summary_field:'asin',sort_field:'asin',sort_type:'asc',turn_on_summary:1,query_order_profit:true,
        currency_code:currency,date_range_type:0,sids:String(sid)
    };
}

export function profitParams(date,currency){
    return {
        start_date:date,end_date:date,currency_type:currency,summary_field:'msku',
        turn_on_summary:'1',sort_type:'desc',source_service:'mcp',external_service_mark:1,
        date_summary_type:1,search_type:2,service_type:1
    };
}

export function stockParams(sid,offset,length){
    return {
        sid:String(sid),offset,length,is_hide_zero_stock:'0',is_parant_asin_merge:'0',
        query_fba_storage_quantity_list:true
    };
}
