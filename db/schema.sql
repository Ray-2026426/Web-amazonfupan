-- 领星自动同步数据库（Supabase / 任意 PostgreSQL 14+）
--
-- 设计原则：
--   · 事实表只存数字和必要维度，嵌套数组（品类/品牌/价格列表）在入库前拍平成文本
--   · 日明细保留 31 天，月、周归档分别保留 24 个月和 12 周
--   · 同一天重跑时在事务内整体替换，避免重复累加或留下半份数据
--   · RLS：业务数据不允许匿名读取；仅服务端 secret key 对应的 service_role 访问

create table if not exists fact_daily (
    date                date        not null,
    sid                 text        not null,
    asin                text        not null,
    country             text,
    shop_name           text,
    brand               text,
    manager             text,
    sub_category        text,
    parent_asin         text,
    product_name        text,
    sales_quantity      numeric,
    order_quantity      numeric,
    sales_amount        numeric,
    gross_profit        numeric,
    fba_sellable_qty    numeric,
    sessions            numeric,
    first_mile_cost     numeric,
    procurement_cost    numeric,
    storage_fee         numeric,
    fba_fee             numeric,
    refund_cost         numeric,
    platform_commission numeric,
    ad_spend            numeric,
    ad_sales            numeric,
    ad_orders           numeric,
    sp_spend            numeric,
    sp_sales            numeric,
    sd_spend            numeric,
    sd_sales            numeric,
    sb_spend            numeric,
    sb_sales            numeric,
    sbv_spend           numeric,
    sbv_sales           numeric,
    impressions         numeric,
    clicks              numeric,
    natural_orders      numeric,
    natural_clicks      numeric,
    rating              numeric,
    review_count        numeric,
    -- FBA 国际运费：领星把它算进了头程，又在毛利里扣了一次；单独存下来，看板可选择加回
    fba_international_fee numeric,
    currency            text        not null default 'USD',
    updated_at          timestamptz not null default now(),
    primary key (date, sid, asin, currency)
);
alter table fact_daily add column if not exists order_quantity numeric;
alter table fact_daily add column if not exists fba_international_fee numeric;

-- 周定义：周日~周六为完整一周（如 2026-11-15 ~ 2026-11-21 为 2026-W47），与前端 utils.ts 完全一致
create or replace function public.business_week_info(d date)
returns table (period text, week_start date)
language sql
immutable
as $$
    select
        w.week_year::text || '-W' || lpad((((w.sun - w.first_sun) / 7) + 1)::text, 2, '0') as period,
        w.sun as week_start
    from (
        select
            sun,
            extract(year from (sun + 6))::int as week_year,
            (make_date(extract(year from (sun + 6))::int, 1, 1)
             - extract(dow from make_date(extract(year from (sun + 6))::int, 1, 1))::int) as first_sun
        from (select (d - extract(dow from d)::int) as sun) s
    ) w;
$$;

-- 月汇总实体表（2025-01 至今及未来每月，含未过完的当月；每次同步后自动刷新）
create table if not exists fact_month (
    period                text        not null,
    sid                   text        not null,
    asin                  text        not null,
    country               text,
    shop_name             text,
    brand                 text,
    manager               text,
    sub_category          text,
    parent_asin           text,
    product_name          text,
    currency              text        not null default 'USD',
    sales_quantity        numeric,
    order_quantity        numeric,
    sales_amount          numeric,
    gross_profit          numeric,
    sessions              numeric,
    first_mile_cost       numeric,
    procurement_cost      numeric,
    storage_fee           numeric,
    fba_fee               numeric,
    refund_cost           numeric,
    platform_commission   numeric,
    ad_spend              numeric,
    ad_sales              numeric,
    ad_orders             numeric,
    sp_spend              numeric,
    sp_sales              numeric,
    sd_spend              numeric,
    sd_sales              numeric,
    sb_spend              numeric,
    sb_sales              numeric,
    sbv_spend             numeric,
    sbv_sales             numeric,
    impressions           numeric,
    clicks                numeric,
    natural_orders        numeric,
    natural_clicks        numeric,
    review_count          numeric,
    fba_sellable_qty      numeric,
    rating                numeric,
    fba_international_fee numeric,
    updated_at            timestamptz not null default now(),
    primary key (period, sid, asin, currency)
);
create index if not exists idx_fact_month_period on fact_month (period);
alter table fact_month enable row level security;
revoke all on table fact_month from anon, authenticated;
grant select, insert, update, delete on table fact_month to service_role;

-- 周汇总实体表（2026-W01 至今及未来每周，含未过完的本周；周日~周六）
create table if not exists fact_week (
    period                text        not null,
    week_start            date        not null,
    sid                   text        not null,
    asin                  text        not null,
    country               text,
    shop_name             text,
    brand                 text,
    manager               text,
    sub_category          text,
    parent_asin           text,
    product_name          text,
    currency              text        not null default 'USD',
    sales_quantity        numeric,
    order_quantity        numeric,
    sales_amount          numeric,
    gross_profit          numeric,
    sessions              numeric,
    first_mile_cost       numeric,
    procurement_cost      numeric,
    storage_fee           numeric,
    fba_fee               numeric,
    refund_cost           numeric,
    platform_commission   numeric,
    ad_spend              numeric,
    ad_sales              numeric,
    ad_orders             numeric,
    sp_spend              numeric,
    sp_sales              numeric,
    sd_spend              numeric,
    sd_sales              numeric,
    sb_spend              numeric,
    sb_sales              numeric,
    sbv_spend             numeric,
    sbv_sales             numeric,
    impressions           numeric,
    clicks                numeric,
    natural_orders        numeric,
    natural_clicks        numeric,
    review_count          numeric,
    fba_sellable_qty      numeric,
    rating                numeric,
    fba_international_fee numeric,
    updated_at            timestamptz not null default now(),
    primary key (period, sid, asin, currency)
);
create index if not exists idx_fact_week_start on fact_week (week_start);
alter table fact_week enable row level security;
revoke all on table fact_week from anon, authenticated;
grant select, insert, update, delete on table fact_week to service_role;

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

-- 每次同步的审计记录（前端据此显示「数据截至日 / 上次同步」
create table if not exists sync_runs (
    id              bigserial primary key,
    started_at      timestamptz not null,
    finished_at     timestamptz,
    range_from      date,
    range_to        date,
    status          text not null check (status in ('running', 'ok', 'failed')),
    rows_daily      integer default 0,
    rows_period     integer default 0,
    cost_match_rate numeric,
    failed_shops    integer default 0,
    mcp_calls       integer default 0,
    duration_ms     integer,
    warnings        jsonb default '[]'::jsonb,
    error           text
);

create index if not exists idx_fact_daily_date on fact_daily (date);
create index if not exists idx_fact_daily_date_sid on fact_daily (date, sid);
create index if not exists idx_fact_daily_asin on fact_daily (asin);

-- 每日覆盖：数据质量页用，一天一行，方便一次看清哪些日期缺数据、哪些数字异常
create or replace view v_fact_daily_coverage as
select
    date,
    count(*)::int as rows,
    coalesce(sum(sales_amount), 0) as sales_amount,
    coalesce(sum(gross_profit), 0) as gross_profit,
    max(updated_at) as updated_at
from fact_daily
group by date;

-- ---------------------------------------------------------------------------
-- 区间聚合：首屏 KPI / 利润表只需要的合计值，在数据库里算完再返回（几十字节 vs 十几万行）
-- ---------------------------------------------------------------------------
create or replace function public.aggregate_range(p_from date, p_to date)
returns jsonb
language sql
security invoker
set search_path = public
as $$
    select to_jsonb(t) from (
        select
            count(*)::int as rows,
            coalesce(sum(sales_quantity), 0) as sales_quantity,
            coalesce(sum(order_quantity), 0) as order_quantity,
            coalesce(sum(sales_amount), 0) as sales_amount,
            coalesce(sum(gross_profit), 0) as gross_profit,
            coalesce(sum(sessions), 0) as sessions,
            coalesce(sum(first_mile_cost), 0) as first_mile_cost,
            coalesce(sum(procurement_cost), 0) as procurement_cost,
            coalesce(sum(storage_fee), 0) as storage_fee,
            coalesce(sum(fba_fee), 0) as fba_fee,
            coalesce(sum(refund_cost), 0) as refund_cost,
            coalesce(sum(platform_commission), 0) as platform_commission,
            coalesce(sum(ad_spend), 0) as ad_spend,
            coalesce(sum(ad_sales), 0) as ad_sales,
            coalesce(sum(ad_orders), 0) as ad_orders,
            coalesce(sum(sp_spend), 0) as sp_spend,
            coalesce(sum(sp_sales), 0) as sp_sales,
            coalesce(sum(sd_spend), 0) as sd_spend,
            coalesce(sum(sd_sales), 0) as sd_sales,
            coalesce(sum(sb_spend), 0) as sb_spend,
            coalesce(sum(sb_sales), 0) as sb_sales,
            coalesce(sum(sbv_spend), 0) as sbv_spend,
            coalesce(sum(sbv_sales), 0) as sbv_sales,
            coalesce(sum(impressions), 0) as impressions,
            coalesce(sum(clicks), 0) as clicks,
            coalesce(sum(natural_orders), 0) as natural_orders,
            coalesce(sum(natural_clicks), 0) as natural_clicks,
            coalesce(sum(fba_international_fee), 0) as fba_international_fee,
            coalesce(avg(rating) filter (where rating > 0), 0) as rating,
            coalesce(sum(review_count), 0) as review_count,
            coalesce(max(fba_sellable_qty), 0) as fba_sellable_qty
        from fact_daily
        where date between p_from and p_to
    ) t;
$$;
revoke all on function public.aggregate_range(date, date) from public, anon, authenticated;
grant execute on function public.aggregate_range(date, date) to service_role;

-- ---------------------------------------------------------------------------
-- 带维度筛选的聚合：把品牌/店铺/ASIN 等条件下推到数据库，
-- 这样「筛选 + 快速」可以同时成立（否则只能回退到下载明细再算）。
-- p_filters 形如 {"brands":["A"],"shops":["店1"],"childAsins":["B0..."]}
-- ---------------------------------------------------------------------------
create or replace function public.aggregate_range_f(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns jsonb
language sql
security invoker
set search_path = public
as $$
    select to_jsonb(t) from (
        select
            count(*)::int as rows,
            coalesce(sum(sales_quantity), 0) as sales_quantity,
            coalesce(sum(order_quantity), 0) as order_quantity,
            coalesce(sum(sales_amount), 0) as sales_amount,
            coalesce(sum(gross_profit), 0) as gross_profit,
            coalesce(sum(sessions), 0) as sessions,
            coalesce(sum(first_mile_cost), 0) as first_mile_cost,
            coalesce(sum(procurement_cost), 0) as procurement_cost,
            coalesce(sum(storage_fee), 0) as storage_fee,
            coalesce(sum(fba_fee), 0) as fba_fee,
            coalesce(sum(refund_cost), 0) as refund_cost,
            coalesce(sum(platform_commission), 0) as platform_commission,
            coalesce(sum(ad_spend), 0) as ad_spend,
            coalesce(sum(ad_sales), 0) as ad_sales,
            coalesce(sum(ad_orders), 0) as ad_orders,
            coalesce(sum(sp_spend), 0) as sp_spend,
            coalesce(sum(sp_sales), 0) as sp_sales,
            coalesce(sum(sd_spend), 0) as sd_spend,
            coalesce(sum(sd_sales), 0) as sd_sales,
            coalesce(sum(sb_spend), 0) as sb_spend,
            coalesce(sum(sb_sales), 0) as sb_sales,
            coalesce(sum(sbv_spend), 0) as sbv_spend,
            coalesce(sum(sbv_sales), 0) as sbv_sales,
            coalesce(sum(impressions), 0) as impressions,
            coalesce(sum(clicks), 0) as clicks,
            coalesce(sum(natural_orders), 0) as natural_orders,
            coalesce(sum(natural_clicks), 0) as natural_clicks,
            coalesce(sum(fba_international_fee), 0) as fba_international_fee,
            coalesce(avg(rating) filter (where rating > 0), 0) as rating,
            coalesce(sum(review_count), 0) as review_count,
            coalesce(max(fba_sellable_qty), 0) as fba_sellable_qty
        from fact_daily
        where date between p_from and p_to
          and (p_filters->'countries' is null or jsonb_array_length(p_filters->'countries') = 0
               or country = any (array(select jsonb_array_elements_text(p_filters->'countries'))))
          and (p_filters->'shops' is null or jsonb_array_length(p_filters->'shops') = 0
               or shop_name = any (array(select jsonb_array_elements_text(p_filters->'shops'))))
          and (p_filters->'brands' is null or jsonb_array_length(p_filters->'brands') = 0
               or brand = any (array(select jsonb_array_elements_text(p_filters->'brands'))))
          and (p_filters->'managers' is null or jsonb_array_length(p_filters->'managers') = 0
               or manager = any (array(select jsonb_array_elements_text(p_filters->'managers'))))
          and (p_filters->'subCategories' is null or jsonb_array_length(p_filters->'subCategories') = 0
               or sub_category = any (array(select jsonb_array_elements_text(p_filters->'subCategories'))))
          and (p_filters->'parentAsins' is null or jsonb_array_length(p_filters->'parentAsins') = 0
               or parent_asin = any (array(select jsonb_array_elements_text(p_filters->'parentAsins'))))
          and (p_filters->'productNames' is null or jsonb_array_length(p_filters->'productNames') = 0
               or product_name = any (array(select jsonb_array_elements_text(p_filters->'productNames'))))
    ) t;
$$;
revoke all on function public.aggregate_range_f(date, date, jsonb) from public, anon, authenticated;
grant execute on function public.aggregate_range_f(date, date, jsonb) to service_role;

-- 日粒度序列（趋势用）：按天聚合，同样支持维度筛选
create or replace function public.daily_series(p_from date, p_to date, p_filters jsonb default '{}'::jsonb)
returns jsonb
language sql
security invoker
set search_path = public
as $$
    select coalesce(jsonb_agg(to_jsonb(t) order by t.date), '[]'::jsonb) from (
        select
            date,
            count(*)::int as rows,
            coalesce(sum(sales_quantity), 0) as sales_quantity,
            coalesce(sum(sales_amount), 0) as sales_amount,
            coalesce(sum(gross_profit), 0) as gross_profit,
            coalesce(sum(sessions), 0) as sessions,
            coalesce(sum(first_mile_cost), 0) as first_mile_cost,
            coalesce(sum(procurement_cost), 0) as procurement_cost,
            coalesce(sum(storage_fee), 0) as storage_fee,
            coalesce(sum(fba_fee), 0) as fba_fee,
            coalesce(sum(refund_cost), 0) as refund_cost,
            coalesce(sum(platform_commission), 0) as platform_commission,
            coalesce(sum(ad_spend), 0) as ad_spend,
            coalesce(sum(ad_sales), 0) as ad_sales,
            coalesce(sum(ad_orders), 0) as ad_orders,
            coalesce(sum(impressions), 0) as impressions,
            coalesce(sum(clicks), 0) as clicks,
            coalesce(sum(natural_orders), 0) as natural_orders,
            coalesce(sum(natural_clicks), 0) as natural_clicks,
            coalesce(max(fba_sellable_qty), 0) as fba_sellable_qty
        from fact_daily
        where date between p_from and p_to
          and (p_filters->'countries' is null or jsonb_array_length(p_filters->'countries') = 0
               or country = any (array(select jsonb_array_elements_text(p_filters->'countries'))))
          and (p_filters->'shops' is null or jsonb_array_length(p_filters->'shops') = 0
               or shop_name = any (array(select jsonb_array_elements_text(p_filters->'shops'))))
          and (p_filters->'brands' is null or jsonb_array_length(p_filters->'brands') = 0
               or brand = any (array(select jsonb_array_elements_text(p_filters->'brands'))))
          and (p_filters->'managers' is null or jsonb_array_length(p_filters->'managers') = 0
               or manager = any (array(select jsonb_array_elements_text(p_filters->'managers'))))
          and (p_filters->'subCategories' is null or jsonb_array_length(p_filters->'subCategories') = 0
               or sub_category = any (array(select jsonb_array_elements_text(p_filters->'subCategories'))))
          and (p_filters->'parentAsins' is null or jsonb_array_length(p_filters->'parentAsins') = 0
               or parent_asin = any (array(select jsonb_array_elements_text(p_filters->'parentAsins'))))
          and (p_filters->'productNames' is null or jsonb_array_length(p_filters->'productNames') = 0
               or product_name = any (array(select jsonb_array_elements_text(p_filters->'productNames'))))
        group by date
    ) t;
$$;
revoke all on function public.daily_series(date, date, jsonb) from public, anon, authenticated;
grant execute on function public.daily_series(date, date, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 每日库存快照：每天抓一次领星「FBA 库存」，按 日期+店铺+MSKU 存一行
-- ---------------------------------------------------------------------------
create table if not exists fact_inventory (
    date date not null,
    sid text not null,
    asin text,
    msku text not null,
    fnsku text,
    product_name text,
    shop_name text,
    parent_asin text,
    fulfillable numeric,          -- FBA 可售
    reserved numeric,             -- 预留
    inbound_shipped numeric,      -- 在途：已发货
    inbound_receiving numeric,    -- 在途：收货中
    inbound_working numeric,      -- 在途：处理中
    researching numeric,          -- 调查中
    unsellable numeric,           -- 不可售
    total_onhand numeric,         -- 在库合计
    days_of_supply numeric,       -- 可售天数（领星口径）
    sell_through numeric,         -- 售罄率
    health text,                  -- 库存健康度
    unit_cost numeric,
    total_cost numeric,
    pic_url text,
    updated_at timestamptz not null default now(),
    primary key (date, sid, msku)
);
-- 库龄原始字段（领星库存明细里带 age 的字段原样存下来，前端按区间分桶）
alter table fact_inventory add column if not exists age_raw jsonb;
alter table fact_inventory add column if not exists brand text;
alter table fact_inventory add column if not exists country text;
alter table fact_inventory add column if not exists item_key text not null default '';
alter table fact_inventory add column if not exists expected_rows integer;
alter table fact_inventory drop constraint if exists fact_inventory_pkey;
alter table fact_inventory add primary key (date,sid,msku,item_key);
create index if not exists idx_fact_inventory_date on fact_inventory (date);
alter table fact_inventory enable row level security;
revoke all on table fact_inventory from anon, authenticated;
grant select, insert, update, delete on table fact_inventory to service_role;

-- 每日对账：同步时把「我们算的毛利」与「领星订单利润合计」记下来，
-- 数据质量页据此标出差异过大的日期，不用等人工发现。
create table if not exists daily_checks (
    date date primary key,    expected_gross_profit numeric,
    actual_gross_profit numeric,
    diff_ratio numeric,
    checked_at timestamptz not null default now()
);

-- 补数队列：没有 GitHub 令牌时，页面把请求写这里，定时工作流来消费
create table if not exists sync_requests (
    id bigserial primary key,
    dates text[] not null,
    status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed')),
    note text,
    created_at timestamptz not null default now(),
    processed_at timestamptz
);
create index if not exists idx_sync_requests_pending on sync_requests (status, created_at);

-- 写入和读取均经过服务端；前端只有单独的只读访问密码，拿不到 Supabase 密钥。
alter table fact_daily  enable row level security;
alter table sync_runs   enable row level security;

drop policy if exists "read fact_daily" on fact_daily;
drop policy if exists "read sync_runs" on sync_runs;
revoke all on table fact_daily, sync_runs from anon, authenticated;
revoke all on table v_fact_month, v_fact_week, v_fact_daily_coverage from anon, authenticated;
revoke all on table daily_checks, sync_requests from anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on table fact_daily, sync_runs, daily_checks, sync_requests to service_role;
grant select on table v_fact_month, v_fact_week, v_fact_daily_coverage to service_role;
grant usage, select on sequence sync_runs_id_seq to service_role;
grant usage, select on sequence sync_requests_id_seq to service_role;

-- 视图默认沿用基表权限（Postgres 15+ 的 security_invoker 让 RLS 生效）
alter view v_fact_month set (security_invoker = true);
alter view v_fact_week  set (security_invoker = true);

-- 每一天的替换在数据库内完成一个事务。任何字段、主键或权限错误都会回滚 DELETE。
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
--   3. 清理 fact_daily 里超过 p_keep_days（默认 31 天）的旧日明细，控制容量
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

-- 管理后台配置。浏览器只调用受管理密码保护的 Vercel API。
create table if not exists sync_settings (
    id integer primary key default 1 check (id = 1),
    enabled boolean not null default true,
    lookback_days integer not null default 3 check (lookback_days between 1 and 14),
    updated_at timestamptz not null default now()
);
insert into sync_settings (id) values (1) on conflict (id) do nothing;

-- 字段映射：web 字段 ← 领星字段路径。
-- 领星返回的字段名会变（例如品名从 item_name 改成 price_list[].local_name），
-- 把「取哪个字段」做成配置，改配置即可，不用发版。export_label 是下载表格里的列名。
create table if not exists field_mappings (
    web_field text primary key,
    export_label text not null,
    lingxing_field text not null,
    updated_at timestamptz not null default now()
);
insert into field_mappings (web_field, export_label, lingxing_field) values
    ('asin', 'ASIN', 'pp.asin'),
    ('parent_asin', '父ASIN', 'pp.parent_asins[].parent_asin'),
    ('shop_name', '店铺', 'pp.seller_store_countries[].seller_name'),
    ('country', '国家', 'pp.seller_store_countries[].country'),
    ('manager', '负责人', 'pp.principal_names[]'),
    ('product_name', '品名', 'pp.price_list[].local_name@max(volume)'),
    ('sub_category', '二级分类', 'pp.categories[]@level(2)'),
    ('brand', '品牌', 'pp.brands[]'),
    ('sales_quantity', '销量', 'pp.volume'),
    ('sales_amount', '销售额', 'pp.amount'),
    ('order_quantity', '订单量', 'pp.order_items'),
    ('gross_profit', '订单毛利润', 'op.gross_profit'),
    ('refund_cost', '退款金额', 'op.refund_amount'),
    ('first_mile_cost', '头程费用', 'op.logistics_costs'),
    ('fba_fee', 'FBA费用', 'op.fulfillment_fee'),
    ('storage_fee', '仓储费用', 'op.total_stock_fee'),
    ('procurement_cost', '采购费用', 'op.purchase_costs'),
    ('platform_commission', '佣金费用', 'op.selling_fee'),
    ('page_views', '浏览量', 'pp.page_views_total'),
    ('bsr_rank', '大类排名', 'pp.cate_rank'),
    ('bsr_category', '大类名称', 'pp.rank_category'),
    ('sub_rank', '小类排名', 'pp.small_cate_rank[0].rank'),
    ('sub_rank_category', '小类名称', 'pp.small_cate_rank[0].category'),
    ('sessions', 'Sessions-Total', 'pp.sessions_total'),
    ('fba_sellable_qty', 'FBA-可售', 'pp.afn_fulfillable_quantity'),
    ('impressions', '展示', 'pp.impressions'),
    ('clicks', '点击', 'pp.clicks'),
    ('natural_clicks', '自然点击量', 'pp.nature_click'),
    ('natural_orders', '自然订单量', 'pp.nature_order_items'),
    ('rating', '评分', 'pp.avg_star'),
    ('review_count', '评论数', 'pp.reviews_count'),
    ('ad_spend', '广告花费', 'pp.spend'),
    ('sp_spend', 'SP广告费', 'pp.ads_sp_cost'),
    ('sd_spend', 'SD广告费', 'pp.ads_sd_cost'),
    ('sb_spend', 'SB广告费', 'pp.shared_ads_sb_cost'),
    ('sbv_spend', 'SBV广告费', 'pp.shared_ads_sbv_cost'),
    ('ad_sales', '广告销售额', 'pp.ad_sales_amount'),
    ('sp_sales', 'SP广告销售额', 'pp.ads_sp_sales'),
    ('sd_sales', 'SD广告销售额', 'pp.ads_sd_sales'),
    ('sb_sales', 'SB广告销售额', 'pp.shared_ads_sb_sales'),
    ('sbv_sales', 'SBV广告销售额', 'pp.shared_ads_sbv_sales'),
    ('ad_orders', '广告订单量', 'pp.ad_order_quantity')
on conflict (web_field) do nothing;
-- 旧默认把仓储费只对到月仓储。领星现口径是仓储费合计，仅纠正仍停留在旧默认值的配置。
update field_mappings
set lingxing_field = 'op.total_stock_fee', updated_at = now()
where web_field = 'storage_fee' and lingxing_field = 'op.fba_storage_fee';

-- 成本匹配 / 逐产品字段覆盖已下线：前者用不上，后者由上面的字段映射取代。
drop table if exists cost_asin_rules;
drop table if exists product_overrides;

alter table sync_settings enable row level security;
alter table field_mappings enable row level security;
revoke all on table sync_settings, field_mappings from anon, authenticated;
grant select, insert, update, delete on table sync_settings, field_mappings to service_role;

-- 目标表按上传批次保存。新批次上传完并校验行数后才切换为生效版本，
-- 避免上传中断时看板读到半份目标。
create table if not exists target_imports (
    id uuid primary key,
    source_filename text not null,
    expected_rows integer not null check (expected_rows > 0 and expected_rows <= 100000),
    status text not null default 'staging' check (status in ('staging', 'active', 'archived')),
    active boolean not null default false,
    created_at timestamptz not null default now(),
    activated_at timestamptz
);
create unique index if not exists idx_target_import_one_active on target_imports (active) where active;
-- 覆盖率摘要：上传时由前端算好，避免后台扫全表
alter table target_imports add column if not exists covered_shops integer;
alter table target_imports add column if not exists covered_asins integer;
alter table target_imports add column if not exists months text;

create table if not exists target_rows (
    import_id uuid not null references target_imports(id) on delete cascade,
    row_no integer not null check (row_no >= 0),
    month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
    payload jsonb not null check (jsonb_typeof(payload) = 'object'),
    primary key (import_id, row_no)
);
create index if not exists idx_target_rows_import_month on target_rows (import_id, month);

alter table target_imports enable row level security;
alter table target_rows enable row level security;
revoke all on table target_imports, target_rows from anon, authenticated;
grant select, insert, update, delete on table target_imports, target_rows to service_role;

create or replace function public.activate_target_import(p_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
    expected integer;
    actual integer;
begin
    select expected_rows into expected from target_imports where id = p_id and status = 'staging' for update;
    if expected is null then raise exception 'target import not found or already activated'; end if;
    select count(*) into actual from target_rows where import_id = p_id;
    if actual <> expected then raise exception 'target import incomplete: % of % rows', actual, expected; end if;
    update target_imports set active = false, status = 'archived' where active;
    update target_imports set active = true, status = 'active', activated_at = now() where id = p_id;
    return actual;
end;
$$;
revoke all on function public.activate_target_import(uuid) from public, anon, authenticated;
grant execute on function public.activate_target_import(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 商品图片表：上传一次常驻云端，看板每次打开自动读取（不再依赖本地导入）
-- ---------------------------------------------------------------------------
create table if not exists product_image_imports (
    id uuid primary key,
    source_filename text,
    expected_rows integer not null,
    rows_count integer,
    status text not null check (status in ('staging', 'active', 'archived')) default 'staging',
    active boolean not null default false,
    activated_at timestamptz
);
create unique index if not exists idx_image_import_one_active on product_image_imports (active) where active;

create table if not exists product_images (
    id bigserial primary key,
    import_id uuid not null,
    sku text,
    product_name text,
    image_url text not null,
    updated_at timestamptz not null default now()
);
create index if not exists idx_product_images_import on product_images (import_id);
-- 图片表按「本地 SKU」导出也能用：上传时用 product_links 把 SKU 翻译成 ASIN
alter table product_images add column if not exists asin text;

-- MSKU ↔ ASIN 对照：每次同步订单利润时累积写入，供图片表翻译用
create table if not exists product_links (
    msku text not null,
    asin text not null,
    local_name text,
    sid text,
    updated_at timestamptz not null default now(),
    primary key (msku, asin)
);
create index if not exists idx_product_links_asin on product_links (asin);
alter table product_links enable row level security;
revoke all on table product_links from anon, authenticated;
grant select, insert, update, delete on table product_links to service_role;

alter table product_images enable row level security;
alter table product_image_imports enable row level security;
revoke all on table product_images, product_image_imports from anon, authenticated;
grant select, insert, update, delete on table product_images, product_image_imports to service_role;
grant usage, select on sequence product_images_id_seq to service_role;

-- 激活：行数校验 → 旧批次标归档 → 清理旧图片 → 新批次生效
create or replace function public.activate_image_import(p_id uuid)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
    expected integer;
    actual integer;
begin
    select expected_rows into expected from product_image_imports where id = p_id and status = 'staging' for update;
    if expected is null then raise exception 'image import not found or already activated'; end if;
    select count(*) into actual from product_images where import_id = p_id;
    if actual <> expected then raise exception 'image import incomplete: % of % rows', actual, expected; end if;
    -- 按本地 SKU 自动翻译成 ASIN（用户导出的产品表通常只有 SKU，没有 ASIN）
    update product_images img
       set asin = l.asin
      from product_links l
     where img.import_id = p_id
       and img.asin is null
       and img.sku is not null
       and lower(btrim(img.sku)) = lower(btrim(l.msku));
    update product_image_imports set active = false, status = 'archived' where active;
    update product_image_imports set active = true, status = 'active', rows_count = actual, activated_at = now() where id = p_id;
    delete from product_images where import_id <> p_id;
    return actual;
end;
$$;
revoke all on function public.activate_image_import(uuid) from public, anon, authenticated;
grant execute on function public.activate_image_import(uuid) to service_role;

-- 已上传的图片表事后重新匹配 ASIN（同步补全 product_links 后点一下即可，不用重传）
create or replace function public.relink_image_asins()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
    n integer;
begin
    update product_images img
       set asin = l.asin
      from product_links l
     where img.asin is null
       and img.sku is not null
       and lower(btrim(img.sku)) = lower(btrim(l.msku));
    get diagnostics n = row_count;
    return n;
end;
$$;
revoke all on function public.relink_image_asins() from public, anon, authenticated;
grant execute on function public.relink_image_asins() to service_role;

-- 图片表体检：前端用它显示「总行数 / 已匹配 ASIN / 最近上传」，排查图片为什么不显示
create or replace function public.image_stats()
returns jsonb
language sql
security invoker
set search_path = public
as $$
    select jsonb_build_object(
        'total', count(*),
        'with_asin', count(*) filter (where asin is not null),
        'last_import', (select max(activated_at) from product_image_imports where active)
    )
    from product_images;
$$;
revoke all on function public.image_stats() from public, anon, authenticated;
grant execute on function public.image_stats() to service_role;

-- ASIN 缩略图按需读取，每个 ASIN 仅返回一个云端候选，不保存图片文件。
create index if not exists idx_inventory_image_asin_date
    on public.fact_inventory (upper(btrim(asin)), date desc)
    where pic_url like 'https://%' and length(pic_url) <= 512;

create index if not exists idx_uploaded_image_asin_import
    on public.product_images (upper(btrim(asin)), import_id, id desc)
    where image_url like 'https://%' and length(image_url) <= 2000;

create or replace function public.lookup_product_image_urls(p_asins text[])
returns table (asin text, image_url text)
language sql stable security invoker
set search_path = public
as $$
    with requested as (
        select distinct upper(btrim(item)) as asin
        from unnest(p_asins) as input(item)
        where upper(btrim(item)) ~ '^[A-Z0-9]{10}$'
        order by 1 limit 80
    )
    select r.asin, coalesce(uploaded.url, inventory.url)
    from requested r
    left join lateral (
        select p.image_url as url
        from public.product_images p
        join public.product_image_imports b on b.id = p.import_id and b.active
        where upper(btrim(p.asin)) = r.asin and p.image_url like 'https://%' and length(p.image_url) <= 2000
        order by p.id desc limit 1
    ) uploaded on true
    left join lateral (
        select f.pic_url as url
        from public.fact_inventory f
        where uploaded.url is null and upper(btrim(f.asin)) = r.asin and length(f.pic_url) <= 512
          and f.pic_url like 'https://%'
          and f.pic_url ~ '^https://(m\.media-amazon\.com|images-na\.ssl-images-amazon\.com|image\.umaicloud\.com|image\.distributetop\.com)/'
        order by f.date desc, f.total_onhand desc nulls last, f.sid, f.msku limit 1
    ) inventory on true
    where coalesce(uploaded.url, inventory.url) is not null;
$$;
revoke all on function public.lookup_product_image_urls(text[]) from public, anon, authenticated;
grant execute on function public.lookup_product_image_urls(text[]) to service_role;

-- 480 MB 总预算，应用批量写入在 460 MB 暂停，为单次写入和后台数据库操作留余量。
create or replace function public.guard_dashboard_storage_capacity()
returns trigger
language plpgsql security invoker
set search_path = public
as $$
declare
    used_bytes bigint;
begin
    select pg_database_size(current_database()) +
           coalesce(sum((o.metadata->>'size')::bigint),0)
    into used_bytes from storage.objects o;
    if used_bytes >= 460000000 then
        raise exception 'Dashboard capacity guard: used % bytes, stop threshold 460000000, budget 480000000', used_bytes;
    end if;
    return null;
end;
$$;
revoke all on function public.guard_dashboard_storage_capacity() from public, anon, authenticated;
grant execute on function public.guard_dashboard_storage_capacity() to service_role;

create or replace trigger guard_dashboard_inventory_capacity
    before insert or update on public.fact_inventory
    for each statement execute function public.guard_dashboard_storage_capacity();
create or replace trigger guard_dashboard_images_capacity
    before insert or update on public.product_images
    for each statement execute function public.guard_dashboard_storage_capacity();
create or replace trigger guard_dashboard_daily_capacity
    before insert or update on public.fact_daily
    for each statement execute function public.guard_dashboard_storage_capacity();
create or replace trigger guard_dashboard_weekly_capacity
    before insert or update on public.fact_week
    for each statement execute function public.guard_dashboard_storage_capacity();
create or replace trigger guard_dashboard_monthly_capacity
    before insert or update on public.fact_month
    for each statement execute function public.guard_dashboard_storage_capacity();
create or replace trigger guard_dashboard_target_capacity
    before insert or update on public.target_rows
    for each statement execute function public.guard_dashboard_storage_capacity();
create or replace trigger guard_dashboard_product_links_capacity
    before insert or update on public.product_links
    for each statement execute function public.guard_dashboard_storage_capacity();

-- 跨来源销售额对账，仅管理接口读取。缺失来源保留 NULL。
create table if not exists public.sales_checks (
  date date not null,
  currency text not null,
  checked_at timestamptz not null,
  product_amount numeric not null,
  order_amount numeric,
  detail jsonb not null,
  differences jsonb not null default '{}'::jsonb,
  primary key (date, currency)
);
alter table public.sales_checks enable row level security;
revoke all on table public.sales_checks from public, anon, authenticated;
grant select, insert, update on table public.sales_checks to service_role;
