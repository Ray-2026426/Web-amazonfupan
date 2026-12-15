-- TELOS 领星流量与排名增量迁移，仅适用于已建表环境。
begin;
alter table fact_daily add column if not exists market_metrics jsonb;
alter table fact_month add column if not exists market_metrics jsonb;
alter table fact_week add column if not exists market_metrics jsonb;

-- 兼容视图：api/trend.js、api/export.js、serverless/supabase.js 继续读取 v_fact_month / v_fact_week
create or replace view v_fact_month as
select
    period, sid, asin, country, shop_name, brand, manager, sub_category, parent_asin, product_name, currency,
    sales_quantity, sales_amount, gross_profit, sessions, first_mile_cost, procurement_cost, storage_fee,
    fba_fee, refund_cost, platform_commission, ad_spend, ad_sales, ad_orders,
    sp_spend, sp_sales, sd_spend, sd_sales, sb_spend, sb_sales, sbv_spend, sbv_sales,
    impressions, clicks, natural_orders, natural_clicks, review_count, fba_sellable_qty, rating,
    order_quantity, fba_international_fee, market_metrics
from fact_month;

create or replace view v_fact_week as
select
    period, week_start, sid, asin, country, shop_name, brand, manager, sub_category, parent_asin, product_name, currency,
    sales_quantity, sales_amount, gross_profit, sessions, first_mile_cost, procurement_cost, storage_fee,
    fba_fee, refund_cost, platform_commission, ad_spend, ad_sales, ad_orders,
    sp_spend, sp_sales, sd_spend, sd_sales, sb_spend, sb_sales, sbv_spend, sbv_sales,
    impressions, clicks, natural_orders, natural_clicks, review_count, fba_sellable_qty, rating,
    order_quantity, fba_international_fee, market_metrics
from fact_week;

create or replace function public.replace_fact_daily(p_date date, p_currency text, p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
    inserted_count integer;
begin
    if p_date is null or p_currency is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
        raise exception 'invalid daily sync payload';
    end if;
    if exists (select 1 from jsonb_array_elements(p_rows) item where item->>'date' is distinct from p_date::text) then
        raise exception 'daily sync date mismatch';
    end if;
    delete from fact_daily where date = p_date and currency = p_currency;
    insert into fact_daily (
        date, sid, asin, currency, country, shop_name, brand, manager, sub_category,
        parent_asin, product_name, sales_quantity, order_quantity, sales_amount, gross_profit,
        fba_sellable_qty, sessions, first_mile_cost, procurement_cost, storage_fee,
        fba_fee, refund_cost, platform_commission, ad_spend, ad_sales, ad_orders,
        sp_spend, sp_sales, sd_spend, sd_sales, sb_spend, sb_sales, sbv_spend, sbv_sales,
        impressions, clicks, natural_orders, natural_clicks, rating, review_count, fba_international_fee, market_metrics
    )
    select
        p_date, r.sid, r.asin, p_currency, r.country, r.shop_name, r.brand, r.manager, r.sub_category,
        r.parent_asin, r.product_name, r.sales_quantity, r.order_quantity, r.sales_amount, r.gross_profit,
        r.fba_sellable_qty, r.sessions, r.first_mile_cost, r.procurement_cost, r.storage_fee,
        r.fba_fee, r.refund_cost, r.platform_commission, r.ad_spend, r.ad_sales, r.ad_orders,
        r.sp_spend, r.sp_sales, r.sd_spend, r.sd_sales, r.sb_spend, r.sb_sales, r.sbv_spend, r.sbv_sales,
        r.impressions, r.clicks, r.natural_orders, r.natural_clicks, r.rating, r.review_count, r.fba_international_fee, r.market_metrics
    from jsonb_to_recordset(p_rows) as r (
        date date, sid text, asin text, country text, shop_name text, brand text,
        manager text, sub_category text, parent_asin text, product_name text,
        sales_quantity numeric, order_quantity numeric, sales_amount numeric, gross_profit numeric,
        fba_sellable_qty numeric, sessions numeric, first_mile_cost numeric,
        procurement_cost numeric, storage_fee numeric, fba_fee numeric,
        refund_cost numeric, platform_commission numeric, ad_spend numeric,
        ad_sales numeric, ad_orders numeric, sp_spend numeric, sp_sales numeric,
        sd_spend numeric, sd_sales numeric, sb_spend numeric, sb_sales numeric,
        sbv_spend numeric, sbv_sales numeric, impressions numeric, clicks numeric,
        natural_orders numeric, natural_clicks numeric, rating numeric, review_count numeric,
        fba_international_fee numeric, market_metrics jsonb
    );
    get diagnostics inserted_count = row_count;
    if inserted_count <> jsonb_array_length(p_rows) then
        raise exception 'daily sync row count mismatch';
    end if;
    return inserted_count;
end;
$$;

revoke all on function public.replace_fact_daily(date, text, jsonb) from public, anon, authenticated;
grant execute on function public.replace_fact_daily(date, text, jsonb) to service_role;

-- 每次日明细同步后调用：
--   1. 重新汇总本次涉及到的月份（含未过完的当月）写入 fact_month
--   2. 重新汇总本次涉及到的自然周（周日~周六，含未过完的本周）写入 fact_week
--   3. 清理 fact_daily 里超过 p_keep_days（默认 35 天）的旧日明细，控制容量
create or replace function public.refresh_fact_rollups(
    p_dates date[],
    p_currency text default 'USD',
    p_keep_days integer default 35
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
    v_months text[];
    v_week_starts date[];
    v_month_rows integer := 0;
    v_week_rows integer := 0;
    v_pruned_rows integer := 0;
    v_max_date date;
begin
    if p_dates is null or array_length(p_dates, 1) is null then
        return jsonb_build_object('months', 0, 'weeks', 0, 'pruned_daily', 0);
    end if;

    select array_agg(distinct to_char(d, 'YYYY-MM')) into v_months from unnest(p_dates) d;
    select array_agg(distinct (d - extract(dow from d)::int)) into v_week_starts from unnest(p_dates) d;

    -- 1. 刷新涉及的月份（整月重算）
    if v_months is not null and array_length(v_months, 1) > 0 then
        delete from fact_month
        where currency = p_currency and period = any(v_months);

        insert into fact_month (
            period, sid, asin, country, shop_name, brand, manager, sub_category, parent_asin, product_name, currency,
            sales_quantity, order_quantity, sales_amount, gross_profit, sessions, first_mile_cost, procurement_cost,
            storage_fee, fba_fee, refund_cost, platform_commission, ad_spend, ad_sales, ad_orders,
            sp_spend, sp_sales, sd_spend, sd_sales, sb_spend, sb_sales, sbv_spend, sbv_sales,
            impressions, clicks, natural_orders, natural_clicks, review_count, fba_sellable_qty, rating,
            fba_international_fee, market_metrics, updated_at
        )
        select
            to_char(date, 'YYYY-MM') as period,
            sid, asin,
            (array_agg(country order by date desc))[1],
            (array_agg(shop_name order by date desc))[1],
            (array_agg(brand order by date desc))[1],
            (array_agg(manager order by date desc))[1],
            (array_agg(sub_category order by date desc))[1],
            (array_agg(parent_asin order by date desc))[1],
            (array_agg(product_name order by date desc))[1],
            currency,
            sum(sales_quantity), sum(order_quantity), sum(sales_amount), sum(gross_profit), sum(sessions),
            sum(first_mile_cost), sum(procurement_cost), sum(storage_fee), sum(fba_fee), sum(refund_cost),
            sum(platform_commission), sum(ad_spend), sum(ad_sales), sum(ad_orders),
            sum(sp_spend), sum(sp_sales), sum(sd_spend), sum(sd_sales),
            sum(sb_spend), sum(sb_sales), sum(sbv_spend), sum(sbv_sales),
            sum(impressions), sum(clicks), sum(natural_orders), sum(natural_clicks),
            (array_agg(review_count order by date desc))[1],
            (array_agg(fba_sellable_qty order by date desc))[1],
            (array_agg(rating order by date desc))[1],
            sum(fba_international_fee),
            jsonb_strip_nulls(jsonb_build_object(
                'ads_missing', bool_or((market_metrics->>'ads_missing')::boolean),
                'stock_missing', (array_agg(market_metrics->'stock_missing' order by date desc))[1],
                'bsr_rank', (array_agg(market_metrics->'bsr_rank' order by date desc) filter (where market_metrics ? 'bsr_rank'))[1],
                'bsr_category', (array_agg(market_metrics->'bsr_category' order by date desc) filter (where market_metrics ? 'bsr_rank'))[1],
                'rank_date', max(date) filter (where market_metrics ? 'bsr_rank'),
                'sub_rank', (array_agg(market_metrics->'sub_rank' order by date desc) filter (where market_metrics ? 'sub_rank'))[1],
                'sub_rank_category', (array_agg(market_metrics->'sub_rank_category' order by date desc) filter (where market_metrics ? 'sub_rank'))[1],
                'sub_rank_date', max(date) filter (where market_metrics ? 'sub_rank'),
                'page_views', case when bool_and(coalesce(market_metrics ? 'page_views',false)
                    or coalesce(market_metrics->>'sessions_status'='cost_only',false))
                    then sum((market_metrics->>'page_views')::numeric) end,
                'sessions_status', case
                    when bool_or(market_metrics->>'sessions_status' in ('missing','pending')
                        or (coalesce(sessions,0)=0 and sales_quantity>0)) then 'pending'
                    when bool_and(coalesce(market_metrics->>'sessions_status'='cost_only',false)) then 'cost_only'
                    else 'reported' end)),
            now()
        from fact_daily
        where currency = p_currency and to_char(date, 'YYYY-MM') = any(v_months)
        group by 1, sid, asin, currency;
        get diagnostics v_month_rows = row_count;
    end if;

    -- 2. 刷新涉及的周（周日~周六，含未过完的本周）
    if v_week_starts is not null and array_length(v_week_starts, 1) > 0 then
        delete from fact_week
        where currency = p_currency and week_start = any(v_week_starts);

        insert into fact_week (
            period, week_start, sid, asin, country, shop_name, brand, manager, sub_category, parent_asin, product_name, currency,
            sales_quantity, order_quantity, sales_amount, gross_profit, sessions, first_mile_cost, procurement_cost,
            storage_fee, fba_fee, refund_cost, platform_commission, ad_spend, ad_sales, ad_orders,
            sp_spend, sp_sales, sd_spend, sd_sales, sb_spend, sb_sales, sbv_spend, sbv_sales,
            impressions, clicks, natural_orders, natural_clicks, review_count, fba_sellable_qty, rating,
            fba_international_fee, market_metrics, updated_at
        )
        select
            bw.period, bw.week_start,
            f.sid, f.asin,
            (array_agg(f.country order by f.date desc))[1],
            (array_agg(f.shop_name order by f.date desc))[1],
            (array_agg(f.brand order by f.date desc))[1],
            (array_agg(f.manager order by f.date desc))[1],
            (array_agg(f.sub_category order by f.date desc))[1],
            (array_agg(f.parent_asin order by f.date desc))[1],
            (array_agg(f.product_name order by f.date desc))[1],
            f.currency,
            sum(f.sales_quantity), sum(f.order_quantity), sum(f.sales_amount), sum(f.gross_profit), sum(f.sessions),
            sum(f.first_mile_cost), sum(f.procurement_cost), sum(f.storage_fee), sum(f.fba_fee), sum(f.refund_cost),
            sum(f.platform_commission), sum(f.ad_spend), sum(f.ad_sales), sum(f.ad_orders),
            sum(f.sp_spend), sum(f.sp_sales), sum(f.sd_spend), sum(f.sd_sales),
            sum(f.sb_spend), sum(f.sb_sales), sum(f.sbv_spend), sum(f.sbv_sales),
            sum(f.impressions), sum(f.clicks), sum(f.natural_orders), sum(f.natural_clicks),
            (array_agg(f.review_count order by f.date desc))[1],
            (array_agg(f.fba_sellable_qty order by f.date desc))[1],
            (array_agg(f.rating order by f.date desc))[1],
            sum(f.fba_international_fee),
            jsonb_strip_nulls(jsonb_build_object(
                'ads_missing', bool_or((f.market_metrics->>'ads_missing')::boolean),
                'stock_missing', (array_agg(f.market_metrics->'stock_missing' order by f.date desc))[1],
                'bsr_rank', (array_agg(f.market_metrics->'bsr_rank' order by f.date desc) filter (where f.market_metrics ? 'bsr_rank'))[1],
                'bsr_category', (array_agg(f.market_metrics->'bsr_category' order by f.date desc) filter (where f.market_metrics ? 'bsr_rank'))[1],
                'rank_date', max(f.date) filter (where f.market_metrics ? 'bsr_rank'),
                'sub_rank', (array_agg(f.market_metrics->'sub_rank' order by f.date desc) filter (where f.market_metrics ? 'sub_rank'))[1],
                'sub_rank_category', (array_agg(f.market_metrics->'sub_rank_category' order by f.date desc) filter (where f.market_metrics ? 'sub_rank'))[1],
                'sub_rank_date', max(f.date) filter (where f.market_metrics ? 'sub_rank'),
                'page_views', case when bool_and(coalesce(f.market_metrics ? 'page_views',false)
                    or coalesce(f.market_metrics->>'sessions_status'='cost_only',false))
                    then sum((f.market_metrics->>'page_views')::numeric) end,
                'sessions_status', case
                    when bool_or(f.market_metrics->>'sessions_status' in ('missing','pending')
                        or (coalesce(f.sessions,0)=0 and f.sales_quantity>0)) then 'pending'
                    when bool_and(coalesce(f.market_metrics->>'sessions_status'='cost_only',false)) then 'cost_only'
                    else 'reported' end)),
            now()
        from fact_daily f
        cross join lateral public.business_week_info(f.date) bw
        where f.currency = p_currency and bw.week_start = any(v_week_starts)
        group by bw.period, bw.week_start, f.sid, f.asin, f.currency;
        get diagnostics v_week_rows = row_count;
    end if;

    -- 3. 滚动清理超过 p_keep_days 的日明细（只删早于最新日期 p_keep_days 天的）
    if p_keep_days is not null and p_keep_days > 0 then
        select max(date) into v_max_date from fact_daily where currency = p_currency;
        if v_max_date is not null then
            delete from fact_daily
            where currency = p_currency and date < (v_max_date - (p_keep_days - 1));
            get diagnostics v_pruned_rows = row_count;
        end if;
    end if;

    return jsonb_build_object('month_rows', v_month_rows, 'week_rows', v_week_rows, 'pruned_daily', v_pruned_rows);
end;
$$;

revoke all on function public.refresh_fact_rollups(date[], text, integer) from public, anon, authenticated;
grant execute on function public.refresh_fact_rollups(date[], text, integer) to service_role;

insert into field_mappings (web_field, export_label, lingxing_field) values
    ('page_views', '浏览量', 'pp.page_views_total'),
    ('bsr_rank', '大类排名', 'pp.cate_rank'),
    ('bsr_category', '大类名称', 'pp.rank_category'),
    ('sub_rank', '小类排名', 'pp.small_cate_rank[0].rank'),
    ('sub_rank_category', '小类名称', 'pp.small_cate_rank[0].category')
on conflict (web_field) do nothing;
commit;
