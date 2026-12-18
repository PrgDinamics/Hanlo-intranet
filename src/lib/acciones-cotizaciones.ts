"use server";

import { revalidatePath } from "next/cache";
import { MAX_COLORES, impresionPorUnidad } from "@/lib/impresion";
import { getSesion } from "@/lib/sesion";
import { mensajeError } from "@/lib/errores";
import type { Resultado } from "@/lib/acciones";
import { TRANSICIONES, type EstadoCotizacion } from "@/lib/estados";
import { costoMaximo, minimoVenta, ventaConFactor } from "@/lib/precios";

/** Ítem sin stock suficiente según las listas de proveedores más recientes */
export type Faltante = { orden: number; descripcion: string; color: string | null; cantidad: number; disponible: number };

/** Igual que Resultado, pero puede pedir confirmación por falta de stock al emitir */
export type ResultadoCot =
  | Resultado
  | { ok: false; error: string; id: string; faltantes: Faltante[] };

async function faltantesDe(supabase: Awaited<ReturnType<typeof getSesion>>["supabase"], id: string): Promise<Faltante[]> {
  const { data } = await supabase.rpc("revisar_stock", { p_id: id });
  return ((data ?? []) as Faltante[]).map((f) => ({ ...f, cantidad: Number(f.cantidad), disponible: Number(f.disponible) }));
}

export type CabeceraInput = {
  id?: string | null;
  empresa_id: string;
  cliente_id: string;
  agente_id: string | null;
  moneda: "PEN" | "USD";
  tipo_cambio: number | null;
  forma_pago_id: string | null;
  lugar: string;
  fecha_emision: string;
  validez_dias: number;
  tiempo_entrega: string;
  precios_incluyen_igv: boolean;
  observaciones: string;
  /** Comentario general para el cliente: sale en el PDF debajo de los totales */
  comentarios: string;
  /** Movilidad de toda la cotización: venta (la calcula el servidor con costo ÷ factor). 0 = sin movilidad */
  movilidad: number;
  /** Costo de la movilidad (interno) y factor con que se vende, como la impresión */
  movilidad_costo: number;
  movilidad_factor: number | null;
};

export type ItemInput = {
  articulo_id: string | null;
  proveedor_id: string | null;
  descripcion: string;
  detalle: string;
  unidad: string;
  cantidad: number;
  precio_costo: number;
  precio_unitario: number;
  descuento_pct: number;
  color: string;
  /** Factor con el que se calculó el precio (venta = costo ÷ factor); null = precio manual */
  factor: number | null;
  /** Colores o impresiones del logo por producto (impresiones = cantidad × colores) */
  impresion_colores: number;
  /** Comentario del ítem para el cliente: sale en el PDF debajo de la descripción */
  comentario: string;
  /** Movilidad del ítem: costo total del envío de este ítem; se reparte entre sus unidades y va antes del factor */
  movilidad: number;
};

/** Fila sin nada escrito: sin descripción, artículo ni detalle, precio 0 y cantidad 1 (o vacía) */
function filaVacia(i: ItemInput) {
  return !i.descripcion.trim() && !i.articulo_id && !(i.detalle ?? "").trim() && !(i.comentario ?? "").trim() && !Number(i.impresion_colores) && !Number(i.movilidad)
    && !Number(i.precio_unitario) && (!Number(i.cantidad) || Number(i.cantidad) === 1);
}

function revalidar(id?: string) {
  revalidatePath("/cotizaciones");
  revalidatePath("/");
  if (id) revalidatePath(`/cotizaciones/${id}`);
}

export async function guardarCotizacion(
  cab: CabeceraInput, items: ItemInput[], emitir = false, forzarStock = false,
): Promise<ResultadoCot> {
  await getSesion(); // sin sesión: lleva al login antes de revisar nada
  if (!cab.empresa_id) return { ok: false, error: "Selecciona la empresa que cotiza" };
  if (!cab.cliente_id) return { ok: false, error: "Selecciona el cliente" };
  // Solo se descartan las filas totalmente vacías (como nace una fila nueva en el editor)
  // Precios con 2 decimales (los del factor ya vienen así; esto cubre los escritos a mano)
  const limpios = items.filter((i) => !filaVacia(i))
    .map((i) => ({ ...i, precio_unitario: Math.round(Number(i.precio_unitario) * 100) / 100 }));
  if (!limpios.length) return { ok: false, error: "Agrega al menos un ítem" };
  const movCosto = Math.round((Number(cab.movilidad_costo) || 0) * 100) / 100;
  if (movCosto < 0 || movCosto > 100_000_000) return { ok: false, error: "Movilidad inválida" };
  const movFactor = movCosto > 0 ? Number(cab.movilidad_factor) : null;
  if (movFactor !== null && !(movFactor > 0 && movFactor <= 1)) return { ok: false, error: "Movilidad: elige un factor" };
  cab = { ...cab, movilidad_costo: movCosto, movilidad_factor: movFactor };
  if ((cab.comentarios ?? "").length > 2000) return { ok: false, error: "Los comentarios para el cliente no pueden pasar de 2000 caracteres" };
  for (const [n, i] of limpios.entries()) {
    if (!i.descripcion.trim()) return { ok: false, error: `Ítem ${n + 1}: falta la descripción` };
    const mv = Number(i.movilidad ?? 0);
    if (!(mv >= 0) || mv > 100_000_000) return { ok: false, error: `Ítem ${n + 1}: movilidad inválida` };
    if ((i.comentario ?? "").length > 500) return { ok: false, error: `Ítem ${n + 1}: el comentario no puede pasar de 500 caracteres` };
    if (!(i.cantidad > 0)) return { ok: false, error: `Ítem ${n + 1}: la cantidad debe ser mayor a 0` };
    if (i.cantidad > 10_000_000) return { ok: false, error: `Ítem ${n + 1}: la cantidad es demasiado grande` };
    if (i.precio_unitario > 100_000_000) return { ok: false, error: `Ítem ${n + 1}: el precio es demasiado grande` };
    if (i.cantidad * i.precio_unitario > 1_000_000_000) return { ok: false, error: `Ítem ${n + 1}: el importe supera S/ 1,000 millones. Revisa cantidad y precio` };
    if (!(i.precio_unitario >= 0)) return { ok: false, error: `Ítem ${n + 1}: precio inválido` };
    const col = Number(i.impresion_colores ?? 0);
    if (!Number.isInteger(col) || col < 0 || col > MAX_COLORES) return { ok: false, error: `Ítem ${n + 1}: los colores de impresión van de 0 a ${MAX_COLORES}` };
    if (i.factor !== null && i.factor !== undefined && !(i.factor > 0 && i.factor <= 1)) return { ok: false, error: `Ítem ${n + 1}: factor inválido` };
  }

  const { supabase } = await getSesion(); // sin sesión: lleva al login

  // Una cotización ya guardada no cambia de empresa: se revisa la guardada, no la que mande el navegador
  if (cab.id) {
    const { data: actual } = await supabase.from("cotizaciones").select("empresa_id").eq("id", cab.id).maybeSingle();
    if (!actual) return { ok: false, error: "Cotización no encontrada" };
    cab = { ...cab, empresa_id: actual.empresa_id as string };
  }
  // Solo se cotiza con las empresas asignadas al usuario (Configuración > Usuarios).
  // Modificar una ya creada también lo permite "Ver y editar las cotizaciones de todos"
  const [{ data: puedeEmpresa }, { data: emp, error: eEmp }, { data: forma }] = await Promise.all([
    supabase.rpc(cab.id ? "puede_modificar_empresa" : "puede_cotizar_empresa", { p_empresa: cab.empresa_id }),
    supabase.from("empresas").select("igv_pct, margen_pct, costo_impresion, tipo_cambio").eq("id", cab.empresa_id).single(),
    cab.forma_pago_id
      ? supabase.from("formas_pago").select("recargo_pct").eq("id", cab.forma_pago_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  if (!puedeEmpresa) return { ok: false, error: "No tienes permiso para cotizar con esta empresa" };
  if (eEmp || !emp) return { ok: false, error: `No se pudo leer la empresa: ${mensajeError(eEmp)}. Intenta de nuevo.` };
  // T.C. fijo de la empresa (estándar 3.40): toda cotización que se guarda toma el vigente
  const tc = Number(emp.tipo_cambio);
  const recargo = Number(forma?.recargo_pct ?? 0);
  // Movilidad con margen: venta = costo ÷ factor + recargo de la forma de pago (+ IGV si los precios lo incluyen)
  const movVenta = cab.movilidad_costo > 0 && cab.movilidad_factor
    ? ventaConFactor(cab.movilidad_costo, cab.movilidad_factor, recargo, { incluyeIgv: cab.precios_incluyen_igv, igvPct: Number(emp.igv_pct ?? 18) })
    : 0;
  cab = { ...cab, tipo_cambio: tc, movilidad: movVenta };

  // Regla del cliente: el precio de venta nunca baja del costo más alto entre sus proveedores (según cantidad).
  // Con factor (costo ÷ 0.75, etc.) siempre queda por encima; esto protege contra precios escritos a mano.
  const artIds = [...new Set(limpios.map((i) => i.articulo_id).filter(Boolean))] as string[];
  if (artIds.length) {
    const { data: precios, error: ePrecios } = await supabase
      .from("articulo_proveedor")
      .select("articulo_id, proveedor_id, precio_venta, precio_ciento, precio_millar, desde_ciento, desde_millar, moneda, tramos:articulo_proveedor_tramo(desde, precio)")
      .in("articulo_id", artIds);
    // Sin los precios no se puede revisar el mínimo: no se guarda (nunca se salta la validación)
    if (ePrecios) {
      return { ok: false, error: `No se pudieron revisar los precios de los proveedores: ${mensajeError(ePrecios)}. Intenta de nuevo.` };
    }
    if ((precios ?? []).some((p) => p.moneda !== cab.moneda) && !tc) {
      return { ok: false, error: "Falta el tipo de cambio para convertir precios" };
    }
    const ctx = {
      moneda: cab.moneda, tipoCambio: tc, incluyeIgv: cab.precios_incluyen_igv,
      igvPct: Number(emp?.igv_pct ?? 18), margenPct: 0,
    };
    for (const [n, i] of limpios.entries()) {
      if (!i.articulo_id) continue;
      // La impresión del logo también es costo: el mínimo es proveedor más alto + impresión por unidad
      // y la movilidad del ítem repartida entre sus unidades: los dos van antes del factor
      const movU = Number(i.movilidad) > 0 && i.cantidad > 0 ? Math.round((Number(i.movilidad) / i.cantidad) * 10000) / 10000 : 0;
      const imp = Math.round((impresionPorUnidad(i.impresion_colores, Number(emp?.costo_impresion ?? 0), cab.moneda, tc) + movU) * 10000) / 10000;
      const { minimo, max } = minimoVenta((precios ?? []).filter((p) => p.articulo_id === i.articulo_id), i.cantidad, ctx, imp);
      // Con precios de proveedor el precio sale del factor: no se acepta un precio sin factor
      if (max && !i.factor) return { ok: false, error: `Ítem ${n + 1}: elige un factor para calcular el precio` };
      // Con factor el precio lo calcula el servidor (no se confía en el que manda el navegador):
      // (costo más alto + impresión) ÷ factor + recargo de la forma de pago (+ IGV si los precios lo incluyen)
      if (max && i.factor) {
        const costo = costoMaximo((precios ?? []).filter((p) => p.articulo_id === i.articulo_id), i.cantidad, ctx);
        i.precio_unitario = ventaConFactor(Math.round(((costo?.precio ?? 0) + imp) * 10000) / 10000, i.factor, recargo, ctx);
      }
      if (minimo > 0 && i.precio_unitario < minimo - 0.00005) {
        const que = max && imp ? "proveedor más alto, impresión y movilidad" : max ? "proveedor más alto" : "impresión y movilidad";
        return {
          ok: false,
          error: `Ítem ${n + 1}: para ${i.cantidad} unidades el precio no puede ser menor al costo (${que}: ${minimo}). Sube el precio${max ? " o elige un factor" : ""}.`,
        };
      }
    }
  }

  // El descuento por ítem ya no se usa: siempre 0
  const filas = limpios.map((i) => ({
    ...i, descuento_pct: 0,
    movilidad: Math.round((Number(i.movilidad) || 0) * 100) / 100,
    impresion_colores: Number(i.impresion_colores) || 0,
  }));
  const { data: id, error } = await supabase.rpc("guardar_cotizacion", { p_cab: cab, p_items: filas });
  if (error) return { ok: false, error: mensajeError(error) };

  if (emitir) {
    const { data: actual } = await supabase.from("cotizaciones").select("estado").eq("id", id).single();
    if (actual?.estado === "borrador") {
      // Antes de emitir se revisa el stock con las listas más recientes; queda guardada como borrador
      if (!forzarStock) {
        const faltantes = await faltantesDe(supabase, id as string);
        if (faltantes.length) {
          revalidar(id as string);
          return { ok: false, error: "stock", id: id as string, faltantes };
        }
      }
      // Si supera el límite del vendedor queda "por_aprobar"
      const { error: e2 } = await supabase.rpc("emitir_cotizacion", { p_id: id });
      if (e2) return { ok: false, error: mensajeError(e2) };
    }
  }
  revalidar(id as string);
  return { ok: true, id: id as string };
}

export async function cambiarEstado(
  id: string, estado: EstadoCotizacion, motivo?: string, forzarStock = false,
): Promise<ResultadoCot> {
  const { supabase } = await getSesion(); // sin sesión: lleva al login
  const { data: actual } = await supabase.from("cotizaciones").select("estado").eq("id", id).single();
  if (!actual) return { ok: false, error: "Cotización no encontrada" };
  if (!TRANSICIONES[actual.estado as EstadoCotizacion]?.includes(estado)) {
    return { ok: false, error: "Ese cambio de estado no está permitido" };
  }
  if (estado === "emitida" && ["borrador", "por_aprobar"].includes(actual.estado) && !forzarStock) {
    const faltantes = await faltantesDe(supabase, id);
    if (faltantes.length) return { ok: false, error: "stock", id, faltantes };
  }
  if (estado === "emitida" && actual.estado === "borrador") {
    const { error } = await supabase.rpc("emitir_cotizacion", { p_id: id });
    if (error) return { ok: false, error: mensajeError(error) };
    revalidar(id);
    return { ok: true, id };
  }
  const cambios: Record<string, unknown> = { estado };
  if (estado === "anulada") {
    if (!motivo?.trim()) return { ok: false, error: "Indica el motivo de anulación" };
    cambios.motivo_anulacion = motivo.trim();
  }
  const { error } = await supabase.from("cotizaciones").update(cambios).eq("id", id);
  if (error) return { ok: false, error: mensajeError(error) };
  revalidar(id);
  return { ok: true, id };
}

export async function nuevaVersion(id: string): Promise<Resultado> {
  const { supabase } = await getSesion(); // sin sesión: lleva al login
  const { data, error } = await supabase.rpc("nueva_version_cotizacion", { p_id: id });
  if (error) return { ok: false, error: mensajeError(error) };
  revalidar(id);
  return { ok: true, id: data as string };
}

export async function duplicarCotizacion(id: string): Promise<Resultado> {
  const { supabase } = await getSesion(); // sin sesión: lleva al login
  const { data, error } = await supabase.rpc("duplicar_cotizacion", { p_id: id });
  if (error) return { ok: false, error: mensajeError(error) };
  revalidar();
  return { ok: true, id: data as string };
}
