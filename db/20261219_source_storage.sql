-- Run once in the same Supabase project as the scheduled sync. No anonymous/authenticated read policies.
insert into storage.buckets(id,name,public)
values ('telos-lingxing','telos-lingxing',false)
on conflict (id) do nothing;
do $$
begin
  if not exists(select 1 from storage.buckets where id='telos-lingxing' and public is false)
  then raise exception 'telos-lingxing must be a private bucket'; end if;
end $$;
