-- DRAFT, never executed against a real database. Needs its own approval.
-- UNBREAK ONE: table for the order confirmation switch. No row is inserted: no row means "on".
-- Only the server's service role reads and writes; anon and authenticated get nothing.
-- One statement, so all or nothing. Changes no existing table, role or policy.
do $mig$
begin
  if to_regclass('public.shop_settings') is not null
     and obj_description(to_regclass('public.shop_settings'), 'pg_class') is distinct from 'shop-settings-1334' then
    raise exception 'Abbruch: public.shop_settings existiert bereits. Nichts geaendert.';
  end if;
  create table if not exists public.shop_settings (
    key text primary key,
    value jsonb not null,
    updated_by text,
    updated_at timestamptz not null default now()
  );
  alter table public.shop_settings enable row level security;
  revoke all on public.shop_settings from anon, authenticated;
  grant select, insert, update on public.shop_settings to service_role;
  comment on table public.shop_settings is 'shop-settings-1334';
end
$mig$;
