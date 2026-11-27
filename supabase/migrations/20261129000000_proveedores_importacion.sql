-- Proveedores de importación (27/11/2026)
-- Un proveedor puede marcarse "Importación" (los productos llegan del exterior) con sus días hábiles de entrega.
-- Un artículo es importado cuando TODOS sus proveedores son de importación (si alguno es nacional, se consigue rápido).
-- articulos.importado y articulos.dias_entrega se mantienen solos con triggers, para filtrar y publicar en la web.

alter table public.proveedores add column if not exists importacion boolean not null default false;
alter table public.proveedores add column if not exists dias_entrega int check (dias_entrega is null or dias_entrega between 1 and 365);

alter table public.articulos add column if not exists importado boolean not null default false;
alter table public.articulos add column if not exists dias_entrega int;
create index if not exists articulos_importado_idx on public.articulos(importado) where importado;

-- Estos dos campos los calcula el sistema: no ensucian el registro de actividad
create or replace function public.actividad_ignorar()
returns text[] language sql immutable as $$
  select array['created_at', 'updated_at', 'stock', 'stock_al', 'stock_ref', 'id', 'importado', 'dias_entrega']::text[];
$$;

/** Recalcula importado / días de entrega de los artículos indicados */
create or replace function public.recalcular_importado(p_ids uuid[])
returns void language sql security definer set search_path = public as $$
  update public.articulos a
     set importado = x.imp, dias_entrega = x.dias
    from (
      select a2.id,
             coalesce(bool_and(p.importacion) filter (where p.id is not null), false) and count(p.id) > 0 as imp,
             case when coalesce(bool_and(p.importacion) filter (where p.id is not null), false) and count(p.id) > 0
                  then max(p.dias_entrega) end as dias
        from public.articulos a2
        left join public.articulo_proveedor ap on ap.articulo_id = a2.id
        left join public.proveedores p on p.id = ap.proveedor_id
       where a2.id = any(p_ids)
       group by a2.id
    ) x
   where a.id = x.id and (a.importado, a.dias_entrega) is distinct from (x.imp, x.dias);
$$;

-- Al cambiar los proveedores de un artículo (por sentencia: las importaciones cargan miles de filas)
create or replace function public.ap_importado_ins()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.recalcular_importado(array(select distinct articulo_id from nuevos));
  return null;
end $$;
create or replace function public.ap_importado_del()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.recalcular_importado(array(select distinct articulo_id from viejos));
  return null;
end $$;
create or replace function public.ap_importado_upd()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.recalcular_importado(array(
    select x.articulo_id from nuevos n join viejos v on v.id = n.id,
           lateral (values (n.articulo_id), (v.articulo_id)) as x(articulo_id)
     where (n.articulo_id, n.proveedor_id) is distinct from (v.articulo_id, v.proveedor_id)));
  return null;
end $$;

drop trigger if exists t_ap_importado_ins on public.articulo_proveedor;
drop trigger if exists t_ap_importado_del on public.articulo_proveedor;
drop trigger if exists t_ap_importado_upd on public.articulo_proveedor;
create trigger t_ap_importado_ins after insert on public.articulo_proveedor
  referencing new table as nuevos for each statement execute function public.ap_importado_ins();
create trigger t_ap_importado_del after delete on public.articulo_proveedor
  referencing old table as viejos for each statement execute function public.ap_importado_del();
create trigger t_ap_importado_upd after update on public.articulo_proveedor
  referencing old table as viejos new table as nuevos for each statement execute function public.ap_importado_upd();

-- Al marcar o desmarcar un proveedor, o cambiar sus días
create or replace function public.prov_importado()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.importacion, new.dias_entrega) is distinct from (old.importacion, old.dias_entrega) then
    perform public.recalcular_importado(array(select articulo_id from public.articulo_proveedor where proveedor_id = new.id));
  end if;
  return null;
end $$;
drop trigger if exists t_prov_importado on public.proveedores;
create trigger t_prov_importado after update of importacion, dias_entrega on public.proveedores
  for each row execute function public.prov_importado();

-- Global Promo Items (RUC 20602469515): productos del exterior, unos 10 días hábiles
update public.proveedores set importacion = true, dias_entrega = coalesce(dias_entrega, 10) where ruc = '20602469515';
-- Por si el trigger no tocó nada (proveedor aún no creado), se recalcula todo una vez
select public.recalcular_importado(array(select id from public.articulos));
