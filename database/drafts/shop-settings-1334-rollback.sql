-- DRAFT. Way back for shop-settings-1334.sql, only after the code was rolled back or with the
-- switch meant to be "on": without the table every confirmation is sent again.
do $mig$
begin
  if obj_description(to_regclass('public.shop_settings'), 'pg_class') is distinct from 'shop-settings-1334' then
    raise exception 'Abbruch: public.shop_settings stammt nicht aus 1334. Nichts geaendert.';
  end if;
  drop table public.shop_settings;
end
$mig$;
