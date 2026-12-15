-- 先执行 20261214_traffic.sql，再应用本迁移。提交迁移本身不清理业务数据。
-- 新保留策略从下次刷新开始生效。先使用 capacity_audit.sql 确认容量及归档完整性。
begin;
alter table fact_inventory add column if not exists brand text;
alter table fact_inventory add column if not exists country text;
alter table fact_inventory add column if not exists item_key text not null default '';
alter table fact_inventory add column if not exists expected_rows integer;
alter table fact_inventory drop constraint if exists fact_inventory_pkey;
alter table fact_inventory add primary key (date,sid,msku,item_key);
create or replace function public.refresh_fact_rollups(
    p_dates date[],
    p_currency text default 'USD',
    p_keep_days integer default 31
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
    v_skipped_months integer;
    v_skipped_weeks integer;
    v_pruned_months integer := 0;
    v_pruned_weeks integer := 0;
begin
    if p_dates is null or array_length(p_dates, 1) is null then
        return jsonb_build_object('months', 0, 'weeks', 0, 'pruned_daily', 0);
    end if;

    perform pg_advisory_xact_lock(hashtext('telos_rollup_' || p_currency));
    select max(date) into v_max_date from fact_daily where currency=p_currency;
    if v_max_date is null then raise exception 'No daily rows for %', p_currency; end if;

    -- 重跑单日时，如果旧日明细已被清理，禁止以残月或残周覆盖已有归档。
    with requested as (
      select distinct date_trunc('month',d)::date as first_day from unnest(p_dates) d
    ), checks as (
      select first_day, least((first_day + interval '1 month')::date-1,v_max_date) as last_day from requested
    ), periods as (
      select *, last_day>=first_day and (select count(distinct f.date) from fact_daily f
        where f.currency=p_currency and f.date between first_day and last_day)=last_day-first_day+1 as ok
      from checks
    ) select array_agg(to_char(first_day,'YYYY-MM')) filter(where ok),count(*) filter(where not ok)
      into v_months,v_skipped_months from periods;
    with requested as (
      select distinct d-extract(dow from d)::int as first_day from unnest(p_dates) d
    ), checks as (
      select first_day,least(first_day+6,v_max_date) as last_day from requested
    ), periods as (
      select *, last_day>=first_day and (select count(distinct f.date) from fact_daily f
        where f.currency=p_currency and f.date between first_day and last_day)=last_day-first_day+1 as ok
      from checks
    ) select array_agg(first_day) filter(where ok),count(*) filter(where not ok)
      into v_week_starts,v_skipped_weeks from periods;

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

    -- 以最新业务日为锚，窗口包含当月、当周及当天。保留暂停开关。
    if p_keep_days > 0 and v_max_date <= current_date+1 then
        delete from fact_month where currency=p_currency
          and period<to_char(date_trunc('month',v_max_date)-interval '23 months','YYYY-MM');
        get diagnostics v_pruned_months = row_count;
        delete from fact_week where currency=p_currency
          and week_start < v_max_date-extract(dow from v_max_date)::int-77;
        get diagnostics v_pruned_weeks = row_count;
        -- 旧月/周尚未完整归档时保留原始日明细，避免补拉分批期间被清理。
        delete from fact_daily d where d.currency=p_currency and d.date < v_max_date-(greatest(p_keep_days,31)-1)
          and (d.date < (date_trunc('month',v_max_date)-interval '23 months')::date
               or exists(select 1 from fact_month m where m.currency=p_currency and m.period=to_char(d.date,'YYYY-MM')))
          and (d.date < v_max_date-extract(dow from v_max_date)::int-77
               or exists(select 1 from fact_week w where w.currency=p_currency and w.week_start=d.date-extract(dow from d.date)::int));
        get diagnostics v_pruned_rows = row_count;
    end if;
    return jsonb_build_object('month_rows',v_month_rows,'week_rows',v_week_rows,'pruned_daily',v_pruned_rows,
       'pruned_months',v_pruned_months,'pruned_weeks',v_pruned_weeks,
       'skipped_months',v_skipped_months,'skipped_weeks',v_skipped_weeks);
end;
$$;

revoke all on function public.refresh_fact_rollups(date[], text, integer) from public, anon, authenticated;
grant execute on function public.refresh_fact_rollups(date[], text, integer) to service_role;
commit;
