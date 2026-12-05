-- =====================================================================
-- Pequeño Capricho · retiros e ingresos de plata en la caja
-- Correr en Supabase > SQL Editor (después de 001_esquema.sql). Se puede
-- correr más de una vez sin problema.
-- =====================================================================

create table if not exists public.movimientos_caja (
  id           uuid primary key default gen_random_uuid(),
  fecha        date not null default public.hoy_local(),
  creado_en    timestamptz not null default now(),
  tipo         text not null check (tipo in ('retiro','ingreso')),
  monto        numeric(12,2) not null check (monto > 0),
  motivo       text not null default 'Otro',
  detalle      text,
  usuario_id   uuid default auth.uid(),
  hecho_por    text,
  borrado      boolean not null default false,   -- no se borra del todo, queda registro
  borrado_en   timestamptz,
  borrado_por  uuid
);
create index if not exists movimientos_caja_fecha on public.movimientos_caja (fecha, creado_en);

alter table public.cajas add column if not exists ingresos numeric(12,2);
alter table public.cajas add column if not exists retiros  numeric(12,2);

alter table public.movimientos_caja enable row level security;
drop policy if exists movimientos_caja_leer on public.movimientos_caja;
create policy movimientos_caja_leer on public.movimientos_caja for select using (public.puede_vender());
grant select on public.movimientos_caja to authenticated;
grant all on public.movimientos_caja to service_role;
revoke all on public.movimientos_caja from anon;

-- Totales de retiros e ingresos de un día (sin los borrados)
create or replace function public.totales_movimientos_caja(p_fecha date, out ingresos numeric, out retiros numeric)
language sql stable security definer set search_path = public as $$
  select coalesce(sum(monto) filter (where tipo = 'ingreso'), 0),
         coalesce(sum(monto) filter (where tipo = 'retiro'), 0)
    from movimientos_caja where fecha = p_fecha and not borrado
$$;

-- Sacar o poner plata en la caja de hoy (tiene que estar abierta)
create or replace function public.mover_caja(p_tipo text, p_monto numeric, p_motivo text default 'Otro', p_detalle text default null)
returns movimientos_caja language plpgsql security definer set search_path = public as $$
declare
  v_estado text;
  m movimientos_caja;
begin
  if not puede_vender() then raise exception 'No tenés permiso' using errcode = '42501'; end if;
  if p_tipo not in ('retiro','ingreso') then raise exception 'Tipo de movimiento desconocido'; end if;
  if p_monto is null or p_monto <= 0 then raise exception 'Falta el monto'; end if;
  select estado into v_estado from cajas where fecha = hoy_local();
  if v_estado is null then raise exception 'Primero abrí la caja de hoy'; end if;
  if v_estado = 'cerrada' then raise exception 'La caja de hoy ya está cerrada. Reabrila primero.'; end if;
  insert into movimientos_caja (tipo, monto, motivo, detalle, hecho_por)
  values (p_tipo, round(p_monto, 2), coalesce(nullif(trim(p_motivo), ''), 'Otro'), nullif(trim(p_detalle), ''),
          (select nombre from perfiles where id = auth.uid()))
  returning * into m;
  return m;
end $$;

-- Borrar un movimiento cargado por error (la caja de ese día tiene que estar abierta)
create or replace function public.borrar_movimiento_caja(p_id uuid)
returns movimientos_caja language plpgsql security definer set search_path = public as $$
declare
  m movimientos_caja;
begin
  if not puede_vender() then raise exception 'No tenés permiso' using errcode = '42501'; end if;
  select * into m from movimientos_caja where id = p_id for update;
  if not found then raise exception 'No se encontró el movimiento'; end if;
  if (select estado from cajas where fecha = m.fecha) = 'cerrada' then
    raise exception 'La caja de ese día ya está cerrada. Reabrila para borrar.';
  end if;
  update movimientos_caja set borrado = true, borrado_en = now(), borrado_por = auth.uid()
   where id = p_id returning * into m;
  return m;
end $$;

-- El cierre ahora cuenta lo que se puso y lo que se sacó
create or replace function public.cerrar_caja(p_contado numeric, p_nota text default null)
returns cajas language plpgsql security definer set search_path = public as $$
declare
  c cajas;
  v_ef numeric;
  v_in numeric;
  v_re numeric;
begin
  if not puede_vender() then raise exception 'No tenés permiso' using errcode = '42501'; end if;
  select * into c from cajas where fecha = hoy_local() for update;
  if not found then raise exception 'La caja de hoy no está abierta'; end if;
  select coalesce(sum(total), 0) into v_ef from ventas
   where fecha = c.fecha and medio = 'efectivo' and not anulada;
  select t.ingresos, t.retiros into v_in, v_re from totales_movimientos_caja(c.fecha) t;
  update cajas set estado = 'cerrada', cerrada_en = now(),
         efectivo_ventas = v_ef,
         ingresos = v_in,
         retiros = v_re,
         efectivo_esperado = c.apertura + v_ef + v_in - v_re,
         efectivo_contado = round(p_contado, 2),
         diferencia = round(p_contado, 2) - (c.apertura + v_ef + v_in - v_re),
         nota = p_nota
   where fecha = c.fecha returning * into c;
  return c;
end $$;

-- Historial con retiros e ingresos
drop function if exists public.resumen_por_dia(date, date);
create function public.resumen_por_dia(p_desde date, p_hasta date)
returns table (
  fecha date, ventas bigint, total numeric, monto numeric, efectivo numeric,
  transferencia numeric, qr numeric, tarjetas numeric, recargos numeric,
  cantidad_recargos bigint, comisiones numeric, ganancia numeric,
  apertura numeric, contado numeric, diferencia numeric, estado text,
  ingresos numeric, retiros numeric
) language sql stable security definer set search_path = public as $$
  with d as (
    select v.fecha,
           count(*) as ventas,
           sum(v.total) as total,
           sum(v.monto) as monto,
           sum(v.total) filter (where v.medio = 'efectivo') as efectivo,
           sum(v.total) filter (where v.medio = 'transferencia') as transferencia,
           sum(v.total) filter (where v.medio = 'qr') as qr,
           sum(v.total) filter (where v.medio in ('debito','credito')) as tarjetas,
           sum(v.recargo) as recargos,
           count(*) filter (where v.recargo > 0) as cantidad_recargos,
           sum(v.comision) as comisiones,
           sum(v.monto - v.costo) filter (where v.costo is not null) as ganancia
      from ventas v
     where v.fecha between p_desde and p_hasta and not v.anulada
     group by v.fecha
  ),
  m as (
    select mc.fecha,
           sum(mc.monto) filter (where mc.tipo = 'ingreso') as ingresos,
           sum(mc.monto) filter (where mc.tipo = 'retiro') as retiros
      from movimientos_caja mc
     where mc.fecha between p_desde and p_hasta and not mc.borrado
     group by mc.fecha
  ),
  dias as (
    select d.fecha from d
    union select c.fecha from cajas c where c.fecha between p_desde and p_hasta
    union select m.fecha from m
  )
  select x.fecha, coalesce(d.ventas, 0), coalesce(d.total, 0), coalesce(d.monto, 0),
         coalesce(d.efectivo, 0), coalesce(d.transferencia, 0), coalesce(d.qr, 0),
         coalesce(d.tarjetas, 0), coalesce(d.recargos, 0), coalesce(d.cantidad_recargos, 0),
         coalesce(d.comisiones, 0), coalesce(d.ganancia, 0),
         c.apertura, c.efectivo_contado, c.diferencia, c.estado,
         coalesce(m.ingresos, 0), coalesce(m.retiros, 0)
    from dias x
    left join d on d.fecha = x.fecha
    left join cajas c on c.fecha = x.fecha
    left join m on m.fecha = x.fecha
   where puede_vender()
   order by 1 desc
$$;

grant execute on function public.mover_caja(text, numeric, text, text)        to authenticated;
grant execute on function public.borrar_movimiento_caja(uuid)                 to authenticated;
grant execute on function public.totales_movimientos_caja(date)               to authenticated;
grant execute on function public.resumen_por_dia(date, date)                  to authenticated;
revoke execute on function public.mover_caja(text, numeric, text, text), public.borrar_movimiento_caja(uuid),
  public.totales_movimientos_caja(date), public.resumen_por_dia(date, date) from anon;
