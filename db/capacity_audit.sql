-- 只读。与项目现有写入保护使用同一口径，金额单位为十进制 MB。
with usage as (
  select pg_database_size(current_database()) as db_bytes,
    coalesce((select sum((metadata->>'size')::bigint) from storage.objects),0) as files
)
select round(db_bytes/1e6,2) as database_mb,round(files/1e6,2) as storage_mb,
  round((460000000-db_bytes-files)/1e6,2) as remaining_before_pause_mb from usage;
select relname,pg_total_relation_size(relid)/1e6 as mb_with_indexes,n_live_tup,n_dead_tup
from pg_stat_user_tables where schemaname='public' order by mb_with_indexes desc;
select 'month' as grain,currency,min(period),max(period),count(distinct period),count(*) from fact_month group by currency
union all select 'week',currency,min(week_start)::text,max(week_start)::text,count(distinct week_start),count(*) from fact_week group by currency
union all select 'day',currency,min(date)::text,max(date)::text,count(distinct date),count(*) from fact_daily group by currency;
select date,count(distinct sid) as shops,count(*) as inventory_rows,sum(fulfillable) as sellable,
  count(*) filter(where pic_url is not null) as with_picture from fact_inventory group by date order by date desc;
