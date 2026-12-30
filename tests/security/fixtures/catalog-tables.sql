-- DRAFT, never executed against a real database. Needs its own approval.
-- UNBREAK ONE: creates public.bundles and public.presets when both names are free.
-- One statement, so all or nothing. Idempotent. Inserts, deletes and alters nothing that exists,
-- grants and revokes nothing. RLS is on without policies: only the server's service role
-- reads and writes, which is how the website accesses these tables (no browser access).
-- Unlike database/catalog-setup.sql: no sample data, no change to products or existing functions,
-- no policies for anon or profiles.role.
do $mig$
declare
  problem text;
  tbl text;
begin
  select string_agg(n.nspname || '.' || c.relname, ', ') into problem
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where lower(c.relname) in ('bundle', 'bundles', 'preset', 'presets') and c.relkind in ('r', 'p', 'v', 'm', 'f')
    and n.nspname not in ('pg_catalog', 'information_schema')
    and not (n.nspname = 'public' and c.relname in ('bundles', 'presets') and c.relkind = 'r'
             and obj_description(c.oid, 'pg_class') is not distinct from 'catalog-migration-0959');
  if problem is not null then
    raise exception 'Abbruch, vorhandener Bestand: %. Nichts geaendert.', problem;
  end if;

  if not exists (
    select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = to_regclass('public.profiles') and i.indisunique and i.indimmediate and i.indisvalid
      and i.indpred is null and i.indnkeyatts = 1 and a.attname = 'id' and a.atttypid = 'uuid'::regtype
  ) then
    raise exception 'Abbruch: public.profiles.id (uuid, eindeutig) fehlt. Nichts geaendert.';
  end if;

  if to_regprocedure('public.catalog_touch_updated_at()') is null then
    create function public.catalog_touch_updated_at() returns trigger language plpgsql set search_path = ''
      as $fn$ begin new.updated_at = now(); return new; end $fn$;
    comment on function public.catalog_touch_updated_at() is 'catalog-migration-0959';
  elsif obj_description(to_regprocedure('public.catalog_touch_updated_at()'), 'pg_proc') is distinct from 'catalog-migration-0959' then
    raise exception 'Abbruch: fremde Funktion catalog_touch_updated_at. Nichts geaendert.';
  end if;

  if to_regclass('public.bundles') is null then
    create table public.bundles (
      id uuid primary key default gen_random_uuid(),
      title_de text not null,
      title_en text not null,
      description_de text,
      description_en text,
      image_url text,
      price_cents integer not null check (price_cents >= 0),
      currency text not null default 'EUR',
      items_json jsonb not null default '[]'::jsonb,
      active boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      created_by uuid references public.profiles(id) on delete set null,
      updated_by uuid references public.profiles(id) on delete set null,
      constraint bundles_items_not_empty check (jsonb_array_length(items_json) > 0)
    );
    comment on table public.bundles is 'catalog-migration-0959';
    alter table public.bundles enable row level security;
    create index idx_bundles_active on public.bundles (active) where active;
    create index idx_bundles_created_at on public.bundles (created_at desc);
    create trigger update_bundles_updated_at before update on public.bundles
      for each row execute function public.catalog_touch_updated_at();
  end if;

  if to_regclass('public.presets') is null then
    create table public.presets (
      id uuid primary key default gen_random_uuid(),
      title_de text not null,
      title_en text not null,
      description_de text,
      description_en text,
      image_url text,
      price_cents integer not null check (price_cents >= 0),
      currency text not null default 'EUR',
      product_sku text not null,
      config_json jsonb not null default '{}'::jsonb,
      active boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      created_by uuid references public.profiles(id) on delete set null,
      updated_by uuid references public.profiles(id) on delete set null
    );
    comment on table public.presets is 'catalog-migration-0959';
    alter table public.presets enable row level security;
    create index idx_presets_active on public.presets (active) where active;
    create index idx_presets_created_at on public.presets (created_at desc);
    create index idx_presets_product_sku on public.presets (product_sku);
    create trigger update_presets_updated_at before update on public.presets
      for each row execute function public.catalog_touch_updated_at();
  end if;

  -- a table from an earlier run must still be what this draft creates
  foreach tbl in array array['bundles', 'presets'] loop
    if (select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull::text, ',' order by a.attname)
          from pg_attribute a where a.attrelid = to_regclass('public.' || tbl) and a.attnum > 0 and not a.attisdropped)
       is distinct from
       'active:boolean:true,' || (case tbl when 'presets' then 'config_json:jsonb:true,' else '' end)
       || 'created_at:timestamp with time zone:true,created_by:uuid:false,currency:text:true,description_de:text:false,description_en:text:false,id:uuid:true,image_url:text:false,'
       || (case tbl when 'bundles' then 'items_json:jsonb:true,' else '' end)
       || 'price_cents:integer:true,' || (case tbl when 'presets' then 'product_sku:text:true,' else '' end)
       || 'title_de:text:true,title_en:text:true,updated_at:timestamp with time zone:true,updated_by:uuid:false'
       or not exists (select 1 from pg_constraint k where k.conrelid = to_regclass('public.' || tbl) and pg_get_constraintdef(k.oid) = 'PRIMARY KEY (id)')
       or not (select relrowsecurity from pg_class where oid = to_regclass('public.' || tbl))
    then
      raise exception 'Abbruch: public.% weicht vom Entwurf ab. Nichts geaendert.', tbl;
    end if;
  end loop;

  -- lets the Supabase API see new tables
  perform pg_notify('pgrst', 'reload schema');
end
$mig$;
