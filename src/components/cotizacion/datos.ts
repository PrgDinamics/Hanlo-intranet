import "server-only";
import { getSesion, puede } from "@/lib/sesion";
import { consultaHabilitada } from "@/lib/decolecta";

export type PrecioCat = {
  id: string;
  proveedor_id: string;
  proveedor: string;
  precio_compra: number;
  precio_venta: number;
  precio_ciento: number | null;
  precio_millar: number | null;
  /** Pedido mínimo del proveedor (null = sin mínimo) */
  pedido_minimo: number | null;
  /** Compra mínima en soles sin IGV bajo el primer tramo (Global: S/ 200) */
  compra_minima: number | null;
  /** Precios por volumen (Global): precio unitario desde cierta cantidad */
  tramos: { desde: number; precio: number }[];
  desde_ciento: number;
  desde_millar: number;
  stock: number | null;
  stock_al: string | null;
  moneda: "PEN" | "USD";
  preferido: boolean;
  colores: { color: string; stock: number }[];
};
export type ArticuloCat = {
  id: string;
  codigo: string;
  descripcion: string;
  detalle: string | null;
  unidad: string;
  foto_url: string | null;
  linea: string | null;
  stock_ref: number | null;
  empaque: string | null;
  created_at: string;
  revisado_at: string | null;
  /** Todos sus proveedores son de importación */
  importado: boolean;
  dias_entrega: number | null;
  precios: PrecioCat[];
};
export type DatosEditor = {
  empresas: { id: string; razon_social: string; igv_pct: number; margen_pct: number; factores: string; costo_impresion: number; tipo_cambio: number }[];
  clientes: { id: string; nombre: string; num_doc: string; contacto_nombre: string | null; contacto_apellido: string | null }[];
  agentes: { id: string; nombre: string }[];
  formas: { id: string; nombre: string; dias_credito: number; recargo_pct: number }[];
  /** Solo los artículos que ya están en la cotización; el resto se busca con buscarCatalogo */
  articulos: ArticuloCat[];
  agenteUsuario: string | null;
  /** Consulta RUC/DNI habilitada (para el alta rápida de clientes) */
  consulta: boolean;
  creaCliente: boolean;
  /** Límite en soles del vendedor (null = sin límite) */
  limite: number | null;
};

/**
 * Supabase devuelve como máximo 1000 filas por consulta: se pide por páginas.
 * Las páginas se piden de 4 en 4 en paralelo (con 5,000 artículos baja de ~5 viajes seguidos a 2).
 */
async function todos<T>(pagina: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error?: { message: string } | null }>) {
  const out: T[] = [];
  const TAM = 1000;
  const EN_PARALELO = 4;
  for (let bloque = 0; ; bloque += EN_PARALELO) {
    const res = await Promise.all(
      Array.from({ length: EN_PARALELO }, (_, i) => pagina((bloque + i) * TAM, (bloque + i) * TAM + TAM - 1)),
    );
    let completo = true;
    for (const { data, error } of res) {
      // Una página que falla no deja la lista cortada sin avisar
      if (error) throw new Error(`No se pudo cargar la lista completa: ${error.message}`);
      out.push(...(data ?? []));
      if (!data || data.length < TAM) { completo = false; break; }
    }
    if (!completo) break;
  }
  return out;
}

const SELECT_CATALOGO =
  "id, codigo, descripcion, detalle, unidad, foto_url, stock_ref, empaque, created_at, revisado_at, importado, dias_entrega, linea:lineas(nombre), " +
  "precios:articulo_proveedor(id, proveedor_id, precio_compra, precio_venta, precio_ciento, precio_millar, " +
  "desde_ciento, desde_millar, pedido_minimo, compra_minima, stock, stock_al, moneda, preferido, proveedor:proveedores(razon_social), " +
  "tramos:articulo_proveedor_tramo(desde, precio), " +
  "colores:articulo_proveedor_color(color, stock))";

type ArtRaw = Omit<ArticuloCat, "linea" | "precios"> & {
  linea: { nombre: string } | null;
  precios: (Omit<PrecioCat, "proveedor"> & { proveedor: { razon_social: string } | null })[];
};

function aCatalogo(a: ArtRaw): ArticuloCat {
  return {
    ...a,
    linea: a.linea?.nombre ?? null,
    precios: a.precios
      .map((p) => ({
        ...p,
        proveedor: p.proveedor?.razon_social ?? "",
        colores: [...(p.colores ?? [])].sort((x, y) => Number(y.stock) - Number(x.stock)),
      }))
      .sort((x, y) => Number(y.preferido) - Number(x.preferido) || x.precio_venta - y.precio_venta),
  };
}

type Cliente = Awaited<ReturnType<typeof getSesion>>["supabase"];

/** Artículos puntuales (los que ya están en la cotización que se edita) */
async function articulosPorId(supabase: Cliente, ids: string[]) {
  const unicos = [...new Set(ids.filter(Boolean))];
  const out: ArticuloCat[] = [];
  for (let i = 0; i < unicos.length; i += 150) {
    const { data } = await supabase.from("articulos").select(SELECT_CATALOGO).in("id", unicos.slice(i, i + 150));
    out.push(...((data ?? []) as unknown as ArtRaw[]).map(aCatalogo));
  }
  return out;
}

/**
 * Búsqueda en el catálogo para el editor: hasta 60 artículos activos.
 * Cada palabra debe aparecer en el código o en la descripción ("taza blanca" encuentra "Taza cerámica blanca").
 * Antes se mandaba el catálogo completo al navegador; con miles de artículos abrir el editor tardaba 10 s o más.
 */
/** Orden del catálogo al agregar artículos: por nombre, o por precio (articulos.precio_ref, como en tiendas) */
export type OrdenCatalogo = "nombre" | "precio_asc" | "precio_desc";

export async function buscarEnCatalogo(q: string, orden: OrdenCatalogo = "nombre"): Promise<ArticuloCat[]> {
  const { supabase } = await getSesion();
  let query = supabase.from("articulos").select(SELECT_CATALOGO).eq("activo", true);
  const palabras = q.trim().replace(/[%,()*\\]/g, " ").split(/\s+/).filter(Boolean).slice(0, 6);
  for (const w of palabras) query = query.or(`codigo.ilike.%${w}%,descripcion.ilike.%${w}%`);
  if (orden !== "nombre") {
    // Sin precio al final, en cualquiera de los dos sentidos
    query = query.order("precio_ref", { ascending: orden === "precio_asc", nullsFirst: false });
  }
  const { data } = await query.order("descripcion").limit(60);
  return ((data ?? []) as unknown as ArtRaw[]).map(aCatalogo);
}

/** Lo que el editor de cotizaciones necesita al abrir. Los artículos se buscan aparte, a pedido. */
export async function cargarDatosEditor(articuloIds: string[] = [], empresaDeLaCotizacion?: string): Promise<DatosEditor> {
  const { supabase, perfil, permisos } = await getSesion();
  const [emp, asignadas, cliData, age, fp, articulos] = await Promise.all([
    supabase.from("empresas").select("id, razon_social, igv_pct, margen_pct, factores, costo_impresion, tipo_cambio").eq("activo", true).order("razon_social"),
    supabase.from("perfil_empresas").select("empresa_id").eq("perfil_id", perfil.id),
    todos((a, b) => supabase.from("clientes").select("id, nombre, num_doc, contacto_nombre, contacto_apellido").eq("activo", true).order("nombre").range(a, b)),
    supabase.from("agentes").select("id, nombre").eq("activo", true).order("nombre"),
    supabase.from("formas_pago").select("id, nombre, dias_credito, recargo_pct").eq("activo", true).order("dias_credito"),
    articulosPorId(supabase, articuloIds),
  ]);

  return {
    // Solo las empresas (RUC) asignadas al usuario; el Administrador cotiza con todas
    empresas: (emp.data ?? [])
      .filter((e) => permisos.es_admin || (asignadas.data ?? []).some((a) => a.empresa_id === e.id)
        // Quien ve y edita las cotizaciones de todos puede editar la de cualquier empresa (no crear nuevas)
        || (e.id === empresaDeLaCotizacion && puede(permisos, "cotizaciones_todas")))
      .map((e) => ({ ...e, tipo_cambio: Number(e.tipo_cambio) })),
    clientes: cliData as DatosEditor["clientes"],
    // Un vendedor solo puede asignarse a sí mismo; quien ve todas las cotizaciones elige cualquier agente
    agentes: puede(permisos, "cotizaciones_todas") ? age.data ?? [] : (age.data ?? []).filter((x) => x.id === perfil.agente_id),
    formas: fp.data ?? [],
    agenteUsuario: perfil.agente_id,
    consulta: consultaHabilitada(),
    creaCliente: permisos.crea_cliente,
    limite: permisos.limite_venta,
    articulos,
  };
}
