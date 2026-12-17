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
