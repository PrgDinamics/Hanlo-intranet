-- Crear un artículo desde la cotización (26/11/2026)
-- El vendedor convierte un ítem libre en artículo del catálogo sin salir del editor:
-- línea (o una nueva), proveedor (o uno nuevo con RUC), precio de costo, color y stock.
-- Lo que crea quien no tiene permiso de artículos queda "por revisar": se cotiza al momento,
-- pero no sale en la web hasta que el Administrador lo aprueba.

alter table public.articulos add column if not exists por_revisar boolean not null default false;
alter table public.articulos add column if not exists creado_por uuid references public.perfiles(id) on delete set null;
create index if not exists articulos_por_revisar_idx on public.articulos(por_revisar) where por_revisar;

-- Código automático HL0001, HL0002...
create sequence if not exists public.articulo_codigo_seq;

create or replace function public.crear_articulo_rapido(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_desc text := left(btrim(coalesce(p ->> 'descripcion', '')), 300);
  v_linea uuid := nullif(p ->> 'linea_id', '')::uuid;
  v_linea_nueva text := upper(left(btrim(coalesce(p ->> 'linea_nueva', '')), 80));
  v_prov uuid := nullif(p ->> 'proveedor_id', '')::uuid;
  v_ruc text := regexp_replace(coalesce(p ->> 'ruc', ''), '\D', '', 'g');
  v_razon text := upper(left(btrim(coalesce(p ->> 'razon_social', '')), 200));
  v_moneda text := case when p ->> 'moneda' = 'USD' then 'USD' else 'PEN' end;
  v_igv boolean := coalesce((p ->> 'incluye_igv')::boolean, false);
  v_div numeric;
  v_muestra numeric := nullif(p ->> 'precio_venta', '')::numeric;
  v_ciento numeric := nullif(p ->> 'precio_ciento', '')::numeric;
  v_millar numeric := nullif(p ->> 'precio_millar', '')::numeric;
  v_dc int := coalesce(nullif(p ->> 'desde_ciento', '')::int, 50);
  v_dm int := coalesce(nullif(p ->> 'desde_millar', '')::int, 500);
  v_color text := upper(left(btrim(coalesce(p ->> 'color', '')), 40));
  v_stock numeric := nullif(p ->> 'stock', '')::numeric;
  v_codigo text;
  v_id uuid;
  v_ap uuid;
  v_revisa boolean;
begin
  if v_uid is null or not exists (select 1 from public.perfiles where id = v_uid and activo) then
    raise exception 'Inicia sesión para crear artículos';
  end if;
  if length(v_desc) < 3 then raise exception 'Escribe la descripción del artículo'; end if;

  -- Precios: al menos el unitario; nada negativo ni absurdo
  if coalesce(v_muestra, 0) <= 0 then raise exception 'Escribe el precio unitario del proveedor'; end if;
  if v_muestra > 1000000 or coalesce(v_ciento, 0) < 0 or coalesce(v_ciento, 0) > 100000000
     or coalesce(v_millar, 0) < 0 or coalesce(v_millar, 0) > 1000000000 then
    raise exception 'Revisa los precios';
  end if;
  if v_dc < 1 or v_dm < 1 or v_dc > 1000000 or v_dm > 1000000 then raise exception 'Revisa las cantidades "desde"'; end if;
  if v_stock is not null and (v_stock < 0 or v_stock > 100000000) then raise exception 'Revisa el stock'; end if;

  -- Línea: una existente o una nueva (si ya existe con ese nombre, se usa esa)
  if v_linea is not null then
    if not exists (select 1 from public.lineas where id = v_linea) then raise exception 'La línea elegida no existe'; end if;
  elsif v_linea_nueva <> '' then
    select id into v_linea from public.lineas where upper(nombre) = v_linea_nueva limit 1;
    if v_linea is null then
      insert into public.lineas (nombre) values (v_linea_nueva) returning id into v_linea;
    end if;
  else
    raise exception 'Elige la línea del artículo o crea una nueva';
  end if;

  -- Proveedor: uno existente o uno nuevo con RUC (si el RUC ya existe, se usa ese)
  if v_prov is not null then
    if not exists (select 1 from public.proveedores where id = v_prov) then raise exception 'El proveedor elegido no existe'; end if;
  elsif v_ruc <> '' then
    if v_ruc !~ '^[0-9]{11}$' then raise exception 'El RUC del proveedor debe tener 11 dígitos'; end if;
    select id into v_prov from public.proveedores where ruc = v_ruc;
    if v_prov is null then
      if length(v_razon) < 3 then raise exception 'Escribe la razón social del proveedor'; end if;
      insert into public.proveedores (ruc, razon_social) values (v_ruc, v_razon) returning id into v_prov;
    end if;
  else
    raise exception 'Elige el proveedor o registra uno nuevo con su RUC';
  end if;

  -- Los precios se guardan sin IGV (el IGV se suma en la cotización)
  if v_igv then
    v_div := 1 + coalesce((select igv_pct from public.empresas where activo order by created_at limit 1), 18) / 100;
    v_muestra := round(v_muestra / v_div, 4);
    v_ciento := round(v_ciento / v_div, 2);
    v_millar := round(v_millar / v_div, 2);
  end if;

  loop
    v_codigo := 'HL' || lpad(nextval('public.articulo_codigo_seq')::text, 4, '0');
    exit when not exists (select 1 from public.articulos where upper(codigo) = v_codigo);
  end loop;

  v_revisa := not (public.es_admin() or public.tiene_permiso('articulos')
                   or coalesce((select crea_articulo from public.mis_permisos()), false));

  insert into public.articulos (codigo, descripcion, detalle, unidad, linea_id, empaque, por_revisar, creado_por)
  values (
    v_codigo, v_desc,
    nullif(left(btrim(coalesce(p ->> 'detalle', '')), 3000), ''),
    coalesce(nullif(left(btrim(coalesce(p ->> 'unidad', '')), 20), ''), 'Unidad'),
    v_linea,
    nullif(left(btrim(coalesce(p ->> 'empaque', '')), 60), ''),
    v_revisa, v_uid
  ) returning id into v_id;

  insert into public.articulo_proveedor
    (articulo_id, proveedor_id, codigo_proveedor, precio_venta, precio_ciento, precio_millar, desde_ciento, desde_millar, moneda,
     stock, stock_al)
  values (
    v_id, v_prov, nullif(left(btrim(coalesce(p ->> 'codigo_proveedor', '')), 40), ''),
    v_muestra, nullif(v_ciento, 0), nullif(v_millar, 0), v_dc, v_dm, v_moneda,
    v_stock, case when v_stock is not null then now() end
  ) returning id into v_ap;

  if v_color <> '' or v_stock is not null then
    insert into public.articulo_proveedor_color (articulo_proveedor_id, color, stock)
    values (v_ap, coalesce(nullif(v_color, ''), 'ÚNICO'), coalesce(v_stock, 0));
  end if;

  return v_id;
end $$;

revoke all on function public.crear_articulo_rapido(jsonb) from public, anon;
grant execute on function public.crear_articulo_rapido(jsonb) to authenticated;

-- Aprobar un artículo creado desde una cotización (quien puede editar artículos)
create or replace function public.aprobar_articulo(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.es_admin() or public.tiene_permiso('articulos')
          or coalesce((select crea_articulo from public.mis_permisos()), false)) then
    raise exception 'No tienes permiso para aprobar artículos';
  end if;
  update public.articulos set por_revisar = false where id = p_id;
end $$;

revoke all on function public.aprobar_articulo(uuid) from public, anon;
grant execute on function public.aprobar_articulo(uuid) to authenticated;
