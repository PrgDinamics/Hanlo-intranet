-- Clientes por vendedor (27/11/2026)
-- * Cada vendedor ve y edita solo los clientes que registró (y los de cotizaciones que puede ver).
--   El Administrador y los roles con el permiso "clientes" ven y editan todos.
-- * El RUC se puede repetir entre vendedores sin que se enteren: cada uno tiene su registro.
-- * Contacto con nombre y apellido obligatorios al crear.
-- * Si el que registra después tiene el MISMO contacto de la misma empresa (mismo RUC), sus cotizaciones
--   a ese cliente quedan "por aprobar". Al aprobarse una, ese cliente queda autorizado.
--   Mismo contacto = primer nombre + primer apellido, o el mismo correo, o el mismo teléfono,
--   comparando sin mayúsculas, tildes, ñ, signos ni espacios de más.

-- ---------------------------------------------------------------------
-- Columnas
-- ---------------------------------------------------------------------
alter table public.clientes add column if not exists contacto_apellido text;
alter table public.clientes add column if not exists propietario_id uuid references public.perfiles(id) on delete set null;
alter table public.clientes add column if not exists duplicado_ok boolean not null default false;
alter table public.clientes alter column propietario_id set default auth.uid();

-- El RUC deja de ser único: cada vendedor tiene su propio registro de la empresa
alter table public.clientes drop constraint if exists clientes_tipo_doc_num_doc_key;
create index if not exists clientes_num_doc_idx on public.clientes(num_doc);
create index if not exists clientes_propietario_idx on public.clientes(propietario_id);

-- ---------------------------------------------------------------------
-- Normalización (inmutable: sirve para columnas generadas)
-- ---------------------------------------------------------------------
create or replace function public.norm_txt(t text)
returns text language sql immutable parallel safe as $$
  select btrim(regexp_replace(
    lower(translate(coalesce(t, ''),
      'ÁÀÄÂÃÅÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇÝáàäâãåéèëêíìïîóòöôõúùüûñçý',
      'AAAAAAEEEEIIIIOOOOOUUUUNCYaaaaaaeeeeiiiiooooouuuuncy')),
    '[^a-z0-9]+', ' ', 'g'));
$$;

/** Solo los dígitos, sin el 51 de Perú, últimos 9 (vacío si tiene menos de 7) */
create or replace function public.norm_tel(t text)
returns text language sql immutable parallel safe as $$
  select case when length(d) >= 7 then right(case when length(d) > 9 and d like '51%' then substr(d, 3) else d end, 9) else '' end
    from (select regexp_replace(coalesce(t, ''), '\D', '', 'g') as d) x;
$$;

alter table public.clientes add column if not exists c_nombre1 text
  generated always as (split_part(public.norm_txt(contacto_nombre), ' ', 1)) stored;
alter table public.clientes add column if not exists c_apellido1 text
  generated always as (split_part(public.norm_txt(contacto_apellido), ' ', 1)) stored;
alter table public.clientes add column if not exists c_palabras text
  generated always as (public.norm_txt(coalesce(contacto_nombre, '') || ' ' || coalesce(contacto_apellido, ''))) stored;
alter table public.clientes add column if not exists c_email text
  generated always as (lower(btrim(coalesce(contacto_email, '')))) stored;
alter table public.clientes add column if not exists c_tel text
  generated always as (public.norm_tel(contacto_telefono)) stored;

/**
 * ¿Es el mismo contacto? Los clientes antiguos traen nombre y apellido juntos en contacto_nombre:
 * en ese caso basta que el primer nombre coincida y que el apellido del otro esté entre sus palabras.
 */
create or replace function public.mismo_contacto_de(a public.clientes, b public.clientes)
returns boolean language sql immutable as $$
  select (a.c_email <> '' and a.c_email = b.c_email)
      or (a.c_tel <> '' and a.c_tel = b.c_tel)
      or (a.c_nombre1 <> '' and a.c_nombre1 = b.c_nombre1 and (
            (a.c_apellido1 <> '' and b.c_apellido1 <> '' and a.c_apellido1 = b.c_apellido1)
         or (a.c_apellido1 = '' and b.c_apellido1 <> '' and position(' ' || b.c_apellido1 || ' ' in ' ' || a.c_palabras || ' ') > 0)
         or (b.c_apellido1 = '' and a.c_apellido1 <> '' and position(' ' || a.c_apellido1 || ' ' in ' ' || b.c_palabras || ' ') > 0)
         or (a.c_apellido1 = '' and b.c_apellido1 = '' and a.c_palabras = b.c_palabras)));
$$;

-- ---------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------
create or replace function public.ve_todos_clientes()
returns boolean language sql stable security definer set search_path = public as $$
  select public.es_admin() or public.tiene_permiso('clientes');
$$;
grant execute on function public.ve_todos_clientes() to authenticated;

drop policy if exists "lectura autenticados" on public.clientes;
drop policy if exists "escritura con permiso de clientes" on public.clientes;
drop policy if exists "clientes ver" on public.clientes;
drop policy if exists "clientes crear" on public.clientes;
drop policy if exists "clientes editar" on public.clientes;
drop policy if exists "clientes borrar" on public.clientes;

-- Ve: todos (con permiso), los suyos, y los de las cotizaciones que puede ver
create policy "clientes ver" on public.clientes for select to authenticated
  using ((select public.es_activo()) and (
    (select public.ve_todos_clientes())
    or propietario_id = (select auth.uid())
    or exists (select 1 from public.cotizaciones c where c.cliente_id = clientes.id)));
create policy "clientes crear" on public.clientes for insert to authenticated
  with check ((select public.es_activo()) and ((select public.ve_todos_clientes()) or propietario_id = (select auth.uid())));
create policy "clientes editar" on public.clientes for update to authenticated
  using ((select public.ve_todos_clientes()) or propietario_id = (select auth.uid()))
  with check ((select public.ve_todos_clientes()) or propietario_id = (select auth.uid()));
create policy "clientes borrar" on public.clientes for delete to authenticated
  using ((select public.ve_todos_clientes()) or propietario_id = (select auth.uid()));

/** Dueño, contacto obligatorio y autorización que se pierde si cambia el contacto */
create or replace function public.clientes_guard()
returns trigger language plpgsql set search_path = public as $$
declare
  v_todos boolean := public.ve_todos_clientes();
  -- La autorización al aprobar una cotización la pone cotizacion_autoriza_cliente()
  v_autoriza boolean := coalesce(current_setting('hanlo.autoriza_cliente', true), '') = '1';
begin
  if tg_op = 'INSERT' then
    if not v_todos then new.propietario_id := auth.uid(); end if;
    new.duplicado_ok := false;
    if not v_todos and (coalesce(btrim(new.contacto_nombre), '') = '' or coalesce(btrim(new.contacto_apellido), '') = '') then
      raise exception 'Escribe el nombre y el apellido del contacto';
    end if;
  else
    if not v_todos then
      new.propietario_id := old.propietario_id;
      if not v_autoriza then new.duplicado_ok := old.duplicado_ok; end if;
    end if;
    if (new.contacto_nombre, new.contacto_apellido, new.contacto_email, new.contacto_telefono, new.num_doc)
       is distinct from (old.contacto_nombre, old.contacto_apellido, old.contacto_email, old.contacto_telefono, old.num_doc) then
      if not v_todos and (coalesce(btrim(new.contacto_nombre), '') = '' or coalesce(btrim(new.contacto_apellido), '') = '') then
        raise exception 'Escribe el nombre y el apellido del contacto';
      end if;
      new.duplicado_ok := false;
    end if;
  end if;
  new.contacto_nombre := nullif(btrim(new.contacto_nombre), '');
  new.contacto_apellido := nullif(btrim(new.contacto_apellido), '');
  return new;
end $$;

drop trigger if exists t_clientes_guard on public.clientes;
create trigger t_clientes_guard before insert or update on public.clientes
  for each row execute function public.clientes_guard();

-- ---------------------------------------------------------------------
-- Repetidos
-- ---------------------------------------------------------------------
/**
 * ¿Este registro necesita autorización? Sí, si otro vendedor registró ANTES la misma empresa
 * con el mismo contacto, y todavía no se aprobó una cotización suya a este cliente.
 */
create or replace function public.cliente_bloqueado(p_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.clientes a, public.clientes b
     where a.id = p_id and not a.duplicado_ok
       and b.id <> a.id and b.num_doc = a.num_doc and b.tipo_doc = a.tipo_doc
       and b.propietario_id is distinct from a.propietario_id
       and (b.created_at, b.id) < (a.created_at, a.id)
       and public.mismo_contacto_de(a, b));
$$;
grant execute on function public.cliente_bloqueado(uuid) to authenticated;

-- Para la lista (campos calculados de PostgREST): solo los ve quien ve todos los clientes
create or replace function public.mismo_contacto(c public.clientes)
returns boolean language sql stable security definer set search_path = public as $$
  select public.ve_todos_clientes() and exists (
    select 1 from public.clientes b
     where b.id <> c.id and b.num_doc = c.num_doc and b.tipo_doc = c.tipo_doc
       and b.propietario_id is distinct from c.propietario_id and public.mismo_contacto_de(c, b));
$$;
create or replace function public.ruc_repetido(c public.clientes)
returns int language sql stable security definer set search_path = public as $$
  select case when public.ve_todos_clientes() then
    (select count(*)::int from public.clientes b where b.id <> c.id and b.num_doc = c.num_doc and b.tipo_doc = c.tipo_doc)
  else 0 end;
$$;
grant execute on function public.mismo_contacto(public.clientes) to authenticated;
grant execute on function public.ruc_repetido(public.clientes) to authenticated;

/** Todos los registros de la empresa (mismo RUC), para la ficha del cliente. Solo quien ve todos. */
create or replace function public.registros_empresa(p_id uuid)
returns table (id uuid, nombre text, vendedor text, contacto text, cargo text, telefono text, email text,
               creado timestamptz, cotizaciones int, mismo_contacto boolean, autorizado boolean)
language sql stable security definer set search_path = public as $$
  select b.id, b.nombre, coalesce(nullif(p.nombre, ''), p.email, 'Sin vendedor'),
         nullif(btrim(concat_ws(' ', b.contacto_nombre, b.contacto_apellido)), ''),
         b.contacto_cargo, b.contacto_telefono, b.contacto_email, b.created_at,
         (select count(*)::int from public.cotizaciones q where q.cliente_id = b.id and q.estado <> 'reemplazada'),
         b.id <> a.id and b.propietario_id is distinct from a.propietario_id and public.mismo_contacto_de(a, b),
         b.duplicado_ok
    from public.clientes a
    join public.clientes b on b.num_doc = a.num_doc and b.tipo_doc = a.tipo_doc
    left join public.perfiles p on p.id = b.propietario_id
   where a.id = p_id and public.ve_todos_clientes()
   order by b.created_at;
$$;
grant execute on function public.registros_empresa(uuid) to authenticated;

/** Asignar el vendedor de un cliente (quien ve todos) */
create or replace function public.asignar_vendedor_cliente(p_id uuid, p_perfil uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.ve_todos_clientes() then raise exception 'No tienes permiso para asignar clientes'; end if;
  if p_perfil is not null and not exists (select 1 from public.perfiles where id = p_perfil and activo) then
    raise exception 'El usuario elegido no existe o está inactivo';
  end if;
  update public.clientes set propietario_id = p_perfil where id = p_id;
end $$;
grant execute on function public.asignar_vendedor_cliente(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Cotizaciones a un cliente bloqueado: quedan por aprobar
-- ---------------------------------------------------------------------
create or replace function public.emitir_cotizacion(p_id uuid)
returns text language plpgsql security invoker as $$
declare
  v_estado text;
  v_cliente uuid;
  v_nuevo text;
begin
  select estado, cliente_id into v_estado, v_cliente from public.cotizaciones where id = p_id;
  if v_estado is null then raise exception 'Cotización no encontrada'; end if;
  if v_estado <> 'borrador' then raise exception 'Solo se emiten cotizaciones en borrador'; end if;
  v_nuevo := case
    when public.supera_limite(p_id) then 'por_aprobar'
    when public.cliente_bloqueado(v_cliente) and not public.tiene_permiso('aprobar') then 'por_aprobar'
    else 'emitida' end;
  update public.cotizaciones set estado = v_nuevo where id = p_id;
  return v_nuevo;
end $$;
grant execute on function public.emitir_cotizacion(uuid) to authenticated;

/** Nadie sin permiso de aprobar se salta el bloqueo (emitiendo directo o cambiando el cliente de una emitida) */
create or replace function public.cotizacion_cliente_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if public.tiene_permiso('aprobar') then return new; end if;
  if new.estado in ('emitida','entregada','aceptada')
     and (old.estado in ('borrador') or new.cliente_id is distinct from old.cliente_id)
     and public.cliente_bloqueado(new.cliente_id) then
    raise exception 'Esta empresa ya está registrada: la cotización necesita autorización del Administrador';
  end if;
  return new;
end $$;
drop trigger if exists t_cot_cliente_guard on public.cotizaciones;
create trigger t_cot_cliente_guard before update on public.cotizaciones
  for each row execute function public.cotizacion_cliente_guard();

/** Al aprobar una cotización por aprobar, su cliente queda autorizado */
create or replace function public.cotizacion_autoriza_cliente()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.estado = 'por_aprobar' and new.estado = 'emitida' then
    perform set_config('hanlo.autoriza_cliente', '1', true);
    update public.clientes set duplicado_ok = true where id = new.cliente_id and not duplicado_ok;
    perform set_config('hanlo.autoriza_cliente', '', true);
  end if;
  return null;
end $$;
drop trigger if exists t_cot_autoriza_cliente on public.cotizaciones;
create trigger t_cot_autoriza_cliente after update of estado on public.cotizaciones
  for each row execute function public.cotizacion_autoriza_cliente();

-- ---------------------------------------------------------------------
-- Clientes que ya existen: quedan con el vendedor de su última cotización; sin cotizaciones, sin vendedor.
-- Se autorizan todos (el bloqueo es para lo que se registre desde ahora).
-- ---------------------------------------------------------------------
alter table public.clientes disable trigger t_clientes_guard;
alter table public.clientes disable trigger t_actividad;
update public.clientes c set propietario_id = (
  select q.usuario_id from public.cotizaciones q
   where q.cliente_id = c.id and q.usuario_id in (select id from public.perfiles)
   order by q.created_at desc limit 1),
  duplicado_ok = true
 where c.propietario_id is null;
alter table public.clientes enable trigger t_clientes_guard;
alter table public.clientes enable trigger t_actividad;

-- El permiso "clientes" de los roles ahora es ver y editar los clientes de todos
comment on function public.ve_todos_clientes() is 'Administrador o rol con permiso "clientes": ve y edita todos los clientes';
