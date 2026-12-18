"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle, AlignLeft, FileCheck2, MessageSquareText, History, UserPlus, PackagePlus, Plus, Save, Search, Star, Trash2, Truck,
} from "lucide-react";
import { Combobox } from "@/components/ui/Combobox";
import { Modal } from "@/components/ui/Modal";
import { Empty } from "@/components/ui/Empty";
import { cambiarEstado, guardarCotizacion, type CabeceraInput, type Faltante, type ItemInput } from "@/lib/acciones-cotizaciones";
import { AvisoStock } from "./AvisoStock";
import { CrearArticulo } from "./CrearArticulo";
import { ultimosPreciosCliente, type UltimoPrecio } from "@/lib/acciones-busqueda";
import { clienteBloqueado } from "@/lib/acciones-clientes";
import { buscarCatalogo } from "@/lib/acciones-catalogo";
import { RegistroForm } from "@/components/crud/RegistroForm";
import { convertir, fecha, money, num, round, SIMBOLO, type Moneda } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { esNuevo } from "@/lib/nuevos";
import {
  aCentimoArriba, aCotizacion, costoMaximo, FACTORES_DEFECTO, minimoVenta, parseFactores, precioPorCantidad, TRAMO_LABEL, ventaConFactor,
  type ContextoPrecio,
} from "@/lib/precios";
import { UNIDADES } from "@/lib/modulos";
import { COSTO_IMPRESION_DEFECTO, MAX_COLORES, impresionPorUnidad } from "@/lib/impresion";
import type { ArticuloCat, DatosEditor, OrdenCatalogo, PrecioCat } from "./datos";
import { FotoZoom } from "@/components/ui/FotoZoom";
import ui from "@/components/ui/ui.module.css";
import s from "./editor.module.css";

export type ItemState = ItemInput & { key: string; verDetalle?: boolean; verComentario?: boolean };

/**
 * Número de un input type="number" sin ceros a la izquierda: con el valor en 0, escribir 5 dejaba "05"
 * (React no corrige el texto porque 05 y 5 valen lo mismo). Se limpia el texto del campo y se devuelve el número.
 */
function numeroDe(e: React.ChangeEvent<HTMLInputElement>) {
  const el = e.target;
  if (/^0\d/.test(el.value)) el.value = el.value.replace(/^0+(?=\d)/, "");
  return Number(el.value);
}
/** Al entrar al campo se selecciona el número, así lo que se escribe lo reemplaza */
const seleccionar = (e: React.FocusEvent<HTMLInputElement>) => e.currentTarget.select();

const PREFIJO_COLORES = "Colores disponibles:";
/** "NEGRO" → "Negro"; "AZUL MARINO" → "Azul marino" */
const nombreColor = (c: string) => { const t = c.trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
/** Pone (o reemplaza) la línea "Colores disponibles: ..." en el comentario del ítem, con los colores que tienen stock */
function conColores(comentario: string, colores: { color: string; stock: number }[]) {
  const lista = colores.filter((c) => Number(c.stock) > 0).map((c) => nombreColor(c.color)).join(", ");
  // El comentario es de una línea: "Colores disponibles: Negro, Azul. <lo que ya tenía>"
  const resto = (comentario ?? "").replace(/Colores disponibles:[^.]*\.?\s*/g, "").trim();
  return `${PREFIJO_COLORES} ${lista}.${resto ? ` ${resto}` : ""}`.slice(0, 500);
}

let seq = 0;
const nuevaKey = () => `i${Date.now()}${seq++}`;

export function Editor({
  datos, inicial, itemsIniciales, estado,
}: {
  datos: DatosEditor;
  inicial: CabeceraInput;
  itemsIniciales: ItemInput[];
  estado: string; // "nueva" | borrador | emitida
}) {
  const router = useRouter();
  const [cab, setCab] = useState<CabeceraInput>(inicial);
  const [items, setItems] = useState<ItemState[]>(() => itemsIniciales.map((i) => ({ ...i, key: nuevaKey() })));
  const [catalogo, setCatalogo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intentado, setIntentado] = useState(false);
  const [pending, start] = useTransition();
  // Evita guardar dos veces con un doble clic (antes de que el botón alcance a deshabilitarse)
  const enviando = useRef(false);

  const [nuevoCliente, setNuevoCliente] = useState(false);
  // Stock insuficiente al emitir: la cotización ya quedó guardada como borrador
  const [stockAviso, setStockAviso] = useState<{ id: string; faltantes: Faltante[] } | null>(null);
  // Emitir sin movilidad: se pide confirmar (no todas las cotizaciones llevan)
  const [pedirMovilidad, setPedirMovilidad] = useState(false);
  const [ultimos, setUltimos] = useState<Record<string, UltimoPrecio>>({});
  const [clienteRep, setClienteRep] = useState(false);

  // Historial: último precio cotizado a este cliente por artículo
  useEffect(() => {
    let vivo = true;
    const id = cab.cliente_id;
    (id ? ultimosPreciosCliente(id) : Promise.resolve({})).then((r) => vivo && setUltimos(r));
    // Empresa ya registrada por otro vendedor con el mismo contacto: al emitir queda por aprobar
    clienteBloqueado(id).then((b) => vivo && setClienteRep(b));
    return () => { vivo = false; };
  }, [cab.cliente_id]);

  // Artículos de la cotización + los que se van agregando desde el catálogo (el catálogo se busca a pedido)
  const [agregadosCat, setAgregadosCat] = useState<ArticuloCat[]>([]);
  const artPorId = useMemo(
    () => new Map([...datos.articulos, ...agregadosCat].map((a) => [a.id, a])),
    [datos.articulos, agregadosCat],
  );
  const empresa = datos.empresas.find((e) => e.id === cab.empresa_id);
  const igvPct = Number(empresa?.igv_pct ?? 18);
  // T.C. fijo de la empresa (Configuración > Empresas); al guardar, toda cotización toma el vigente
  const tc = Number(empresa?.tipo_cambio) || Number(cab.tipo_cambio) || 0;
  const moneda = cab.moneda as Moneda;

  // Factores de venta (venta = costo ÷ factor) y recargo según forma de pago
  const factoresDe = (empresaId: string) => {
    const f = parseFactores(datos.empresas.find((e) => e.id === empresaId)?.factores);
    return f.length ? f : FACTORES_DEFECTO;
  };
  const opcionesFactor = factoresDe(cab.empresa_id);
  const factorInicial = opcionesFactor.includes(0.75) ? 0.75 : opcionesFactor[0];
  const recargoDe = (formaId: string | null) => Number(datos.formas.find((f) => f.id === formaId)?.recargo_pct ?? 0);
  const recargo = recargoDe(cab.forma_pago_id);

  const setC = <K extends keyof CabeceraInput>(k: K, v: CabeceraInput[K]) => setCab((c) => ({ ...c, [k]: v }));
  const setI = (key: string, cambios: Partial<ItemState>) =>
    setItems((list) => list.map((i) => (i.key === key ? { ...i, ...cambios } : i)));

  const ctxDe = (c: CabeceraInput): ContextoPrecio => {
    const emp = datos.empresas.find((e) => e.id === c.empresa_id);
    return {
      // El margen ahora lo da el factor de cada ítem; el IGV se suma al total
      moneda: c.moneda, tipoCambio: Number(emp?.tipo_cambio) || Number(c.tipo_cambio) || 0, incluyeIgv: c.precios_incluyen_igv,
      igvPct: Number(emp?.igv_pct ?? 18), margenPct: 0,
    };
  };
  const ctx = ctxDe(cab);

  /** Precio del proveedor expresado como precio de cotización (moneda, margen, IGV) */
  const precioCotizado = (p: { precio: number; moneda: Moneda }) => aCotizacion(p.precio, p.moneda, ctx);

  /** Costo interno del proveedor elegido: precio de compra si existe; si no, su precio de lista para la cantidad */
  const costoDe = (p: PrecioCat, cantidad: number, c: ContextoPrecio = ctx) => {
    if (Number(p.precio_compra) > 0) return round(convertir(Number(p.precio_compra), p.moneda, c.moneda as Moneda, c.tipoCambio), 4);
    return round(convertir(precioPorCantidad(p, cantidad).precio, p.moneda, c.moneda as Moneda, c.tipoCambio), 4);
  };

  /**
   * REGLA DEL CLIENTE: siempre se cotiza con el precio MÁS ALTO entre los proveedores del artículo
   * para la cantidad pedida (muestra, ciento o millar). Elegir otro proveedor solo cambia el costo.
   */
  const maxDe = (a: ArticuloCat | undefined, cantidad: number, c: ContextoPrecio = ctx) =>
    a && a.precios.length ? costoMaximo(a.precios, cantidad, c) : null;

  /** Precio de venta: costo más alto ÷ factor + recargo de la forma de pago */
  const ventaDe = (base: number, factor: number | null, formaId: string | null, c: ContextoPrecio = ctx) =>
    factor ? ventaConFactor(base, factor, recargoDe(formaId), c) : base;

  /** Impresión del logo que le toca a cada unidad (se suma al costo antes del factor) */
  const costoImpresion = Number(empresa?.costo_impresion ?? COSTO_IMPRESION_DEFECTO);
  const impDe = (it: Pick<ItemInput, "impresion_colores">, c: ContextoPrecio = ctx) =>
    impresionPorUnidad(it.impresion_colores, costoImpresion, c.moneda, c.tipoCambio);
  /** Movilidad del ítem por unidad: el monto del ítem repartido entre sus unidades (va antes del factor) */
  const movDe = (it: Pick<ItemInput, "movilidad" | "cantidad">) =>
    Number(it.movilidad) > 0 && it.cantidad > 0 ? round(Number(it.movilidad) / it.cantidad, 4) : 0;
  /** Lo que se suma al costo por unidad antes del factor: impresión del logo + movilidad (misma fórmula que el servidor) */
  const extraDe = (it: Pick<ItemInput, "impresion_colores" | "movilidad" | "cantidad">, c: ContextoPrecio = ctx) =>
    round(impDe(it, c) + movDe(it), 4);

  const agregar = (a: ArticuloCat, p?: PrecioCat) => {
    setAgregadosCat((l) => (l.some((x) => x.id === a.id) ? l.map((x) => (x.id === a.id ? a : x)) : [...l, a]));
    const max = maxDe(a, 1);
    const prov = p ?? max?.proveedor;
    setItems((list) => [
      ...list,
      {
        key: nuevaKey(),
        articulo_id: a.id,
        proveedor_id: prov?.proveedor_id ?? null,
        descripcion: a.descripcion,
        detalle: a.detalle ?? "",
        unidad: a.unidad,
        cantidad: 1,
        precio_costo: prov ? costoDe(prov, 1) : 0,
        precio_unitario: max ? ventaDe(max.precio, factorInicial, cab.forma_pago_id) : 0,
        descuento_pct: 0,
        color: "",
        factor: max ? factorInicial : null,
        impresion_colores: 0,
        comentario: "",
        movilidad: 0,
      },
    ]);
  };

  const libre = () =>
    setItems((list) => [
      ...list,
      {
        key: nuevaKey(), articulo_id: null, proveedor_id: null, descripcion: "", detalle: "", unidad: "Unidad",
        cantidad: 1, precio_costo: 0, precio_unitario: 0, descuento_pct: 0, color: "", factor: null,
        impresion_colores: 0, comentario: "", movilidad: 0,
      },
    ]);

  // Ítem libre que se está convirtiendo en artículo del catálogo
  const [crearPara, setCrearPara] = useState<ItemState | null>(null);
  const [avisoCrear, setAvisoCrear] = useState<string | null>(null);
  /** El ítem libre pasa a ser de catálogo: conserva cantidad, color e impresión; precio y costo salen del artículo */
  const convertirLibre = (key: string, a: ArticuloCat) => {
    setAgregadosCat((l) => (l.some((x) => x.id === a.id) ? l.map((x) => (x.id === a.id ? a : x)) : [...l, a]));
    setItems((list) => list.map((i) => {
      if (i.key !== key) return i;
      const max = maxDe(a, i.cantidad || 1);
      return repreciar(i, {
        articulo_id: a.id,
        proveedor_id: max?.proveedor.proveedor_id ?? a.precios[0]?.proveedor_id ?? null,
        descripcion: a.descripcion,
        detalle: a.detalle ?? i.detalle,
        unidad: a.unidad,
        factor: max ? factorInicial : null,
      }, ctx, cab.forma_pago_id, a);
    }));
  };

  /** Recalcula precio (tramo por cantidad) y costo de un ítem de catálogo */
  const repreciar = (
    it: ItemState, cambios: Partial<ItemState>, c: ContextoPrecio = ctx, formaId: string | null = cab.forma_pago_id,
    artNuevo?: ArticuloCat,
  ): ItemState => {
    const n = { ...it, ...cambios };
    const imp = extraDe(n, c);
    const art = artNuevo ?? artPorId.get(n.articulo_id ?? "");
    if (!art) {
      // Ítem libre: el precio es manual; solo se ajusta el costo con la impresión nueva
      const antes = extraDe(it, c);
      return { ...n, precio_costo: round(Math.max(0, n.precio_costo - antes + imp), 4) };
    }
    const max = maxDe(art, n.cantidad || 1, c);
    const prov = art.precios.find((x) => x.proveedor_id === n.proveedor_id);
    // Con factor: (costo más alto + impresión) ÷ factor (+ recargo, + IGV si corresponde).
    // Manual: se respeta el precio escrito, nunca bajo el mínimo (misma fórmula que el servidor).
    const base = max ? round(max.precio + imp, 4) : 0;
    const { minimo } = minimoVenta(art.precios, n.cantidad || 1, c, imp);
    const precio = n.factor && max ? ventaDe(base, n.factor, formaId, c) : Math.max(n.precio_unitario, aCentimoArriba(minimo));
    // Sin proveedor elegido: se mantiene el costo escrito y solo se ajusta la impresión
    const costo = prov ? round(costoDe(prov, n.cantidad || 1, c) + imp, 4) : round(Math.max(0, n.precio_costo - extraDe(it, c) + imp), 4);
    return { ...n, precio_unitario: precio, precio_costo: costo };
  };

  // Cotización nueva: al cambiar de empresa cambian factores, IGV, costo de impresión y T.C.; se recalculan los ítems
  const [empresaPrevia, setEmpresaPrevia] = useState(cab.empresa_id);
  if (empresaPrevia !== cab.empresa_id) {
    setEmpresaPrevia(cab.empresa_id);
    const validos = opcionesFactor;
    setItems((list) => list.map((i) => {
      if (!i.articulo_id) return i;
      // Si el factor no existe en la empresa nueva, se deja sin factor para que lo elijan
      const factor = i.factor && validos.includes(i.factor) ? i.factor : null;
      return repreciar(i, { factor });
    }));
  }

  const cambiarFactor = (it: ItemState, factor: number | null) =>
    setItems((list) => list.map((i) => (i.key === it.key ? repreciar(i, { factor }) : i)));

  /** La forma de pago puede tener recargo (ej. 60 o 90 días +5%): se recalculan los ítems con factor */
  const cambiarFormaPago = (formaId: string | null) => {
    setItems((list) => list.map((i) => (i.articulo_id && i.factor ? repreciar(i, {}, ctx, formaId) : i)));
    setC("forma_pago_id", formaId);
  };

  const cambiarCantidad = (it: ItemState, cantidad: number) =>
    setItems((list) => list.map((i) => (i.key === it.key ? repreciar(i, { cantidad }) : i)));

  const cambiarMovilidad = (it: ItemState, movilidad: number) =>
    setItems((list) => list.map((i) => (i.key === it.key ? repreciar(i, { movilidad: Math.max(0, movilidad) }) : i)));

  const cambiarColores = (it: ItemState, colores: number) => {
    const v = Math.min(MAX_COLORES, Math.max(0, Math.round(Number(colores) || 0)));
    setItems((list) => list.map((i) => (i.key === it.key ? repreciar(i, { impresion_colores: v }) : i)));
  };

  const cambiarProveedor = (it: ItemState, proveedorId: string) => {
    const art = artPorId.get(it.articulo_id ?? "");
    const p = art?.precios.find((x) => x.proveedor_id === proveedorId);
    const color = p && it.color && !p.colores.some((c) => c.color === it.color) ? "" : it.color;
    setItems((list) => list.map((i) => (i.key === it.key ? repreciar(i, { proveedor_id: proveedorId || null, color }) : i)));
  };

  /** Al cambiar moneda se convierten todos los precios con el tipo de cambio */
  const cambiarMoneda = (nueva: Moneda) => {
    if (nueva === moneda) return;
    if (items.length && !tc) {
      setError("Registra un tipo de cambio antes de cambiar la moneda");
      return;
    }
    const c2 = ctxDe({ ...cab, moneda: nueva });
    setItems((list) =>
      list.map((i) =>
        i.articulo_id
          ? repreciar(i, {}, c2)
          : {
              ...i,
              precio_unitario: round(convertir(i.precio_unitario, moneda, nueva, tc), 2),
              precio_costo: round(convertir(i.precio_costo, moneda, nueva, tc), 4),
            },
      ),
    );
    setC("moneda", nueva);
  };

  // Totales (misma fórmula que recalcular_cotizacion en la BD)
  const importe = (i: ItemInput) => round(i.cantidad * i.precio_unitario, 2);
  const suma = items.reduce((a, i) => a + importe(i), 0);
  // La movilidad va por ítem, dentro de su precio (columna Movilidad)
  const subtotal = cab.precios_incluyen_igv ? round(suma / (1 + igvPct / 100), 2) : round(suma, 2);
  const igv = cab.precios_incluyen_igv ? round(suma - subtotal, 2) : round(subtotal * (igvPct / 100), 2);
  const total = round(subtotal + igv, 2);
  const costoTotal = items.reduce((a, i) => a + i.cantidad * i.precio_costo, 0);
  const totalSoles = moneda === "USD" ? total * (tc || 0) : total;
  const superaLimite = datos.limite !== null && totalSoles > datos.limite;
  const margenTotal = costoTotal > 0 ? ((subtotal - costoTotal) / costoTotal) * 100 : null;

  /** El mismo artículo, del mismo proveedor y en el mismo color, en otra fila (debe sumarse en una sola) */
  const mismoProducto = (a: ItemInput, b: ItemInput) =>
    !!a.articulo_id && a.articulo_id === b.articulo_id && (a.proveedor_id ?? "") === (b.proveedor_id ?? "");
  const repetidoEn = (it: ItemInput, idx: number) =>
    it.color ? items.findIndex((o, j) => j !== idx && mismoProducto(o, it) && o.color === it.color) : -1;

  const bajoMaximo = (it: ItemInput) => {
    const art = artPorId.get(it.articulo_id ?? "");
    if (!art) return null;
    // Misma fórmula que el servidor y la base: proveedor más alto + impresión (+ IGV si los precios lo incluyen)
    const { minimo, max, impresion } = minimoVenta(art.precios, it.cantidad || 1, ctx, extraDe(it));
    const que = max && impresion ? "proveedor más alto, impresión y movilidad" : max ? "proveedor más alto" : "impresión y movilidad";
    return minimo > 0 && it.precio_unitario < minimo - 0.00005 ? { precio: aCentimoArriba(minimo), conFactor: !!max, que } : null;
  };

  const guardar = (emitir: boolean, sinMovilidadOk = false) => {
    setIntentado(true);
    setError(null);
    const sinFactor = items.findIndex((it) => !it.factor && !!maxDe(artPorId.get(it.articulo_id ?? ""), it.cantidad || 1));
    if (sinFactor >= 0) {
      setError(`Ítem ${sinFactor + 1}: elige un factor para calcular el precio.`);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const dup = items.findIndex((it, i) => repetidoEn(it, i) >= 0 && repetidoEn(it, i) < i);
    if (dup >= 0) {
      const otro = repetidoEn(items[dup], dup);
      setError(`Ítem ${dup + 1}: ${items[dup].descripcion} en ${items[dup].color} ya está en el ítem ${otro + 1}. Suma la cantidad en ese ítem o elige otro color.`);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    const n = items.findIndex((it) => bajoMaximo(it));
    if (n >= 0) {
      const max = bajoMaximo(items[n])!;
      setError(`Ítem ${n + 1}: el precio no puede ser menor al costo (${max.que}: ${money(max.precio, moneda)}). Sube el precio${max.conFactor ? " o elige un factor" : ""}.`);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (emitir && !sinMovilidadOk && !items.some((i) => Number(i.movilidad) > 0)) {
      setPedirMovilidad(true);
      return;
    }
    if (enviando.current) return;
    enviando.current = true;
    start(async () => {
      try {
      const r = await guardarCotizacion(
        // La movilidad de toda la cotización ya no se usa: va por ítem
        { ...cab, movilidad_costo: 0, movilidad_factor: null },
        items.map((it) => {
          const { key, verDetalle, verComentario, ...i } = it;
          void key; void verDetalle; void verComentario;
          return i;
        }),
        emitir,
      );
      if (!r.ok && "faltantes" in r) {
        setStockAviso({ id: r.id, faltantes: r.faltantes });
        return;
      }
      if (!r.ok) {
        setError(r.error);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      router.push(`/cotizaciones/${r.id}`);
      router.refresh();
      } finally {
        enviando.current = false;
      }
    });
  };

  // Artículos importados en la cotización: solo se avisa, el vendedor escribe el tiempo de entrega
  const diasImportados = useMemo(() => {
    const dias = items.map((i) => artPorId.get(i.articulo_id ?? "")).filter((a) => a?.importado).map((a) => a!.dias_entrega ?? 10);
    return dias.length ? Math.max(...dias) : null;
  }, [items, artPorId]);

  const clienteOpts = useMemo(
    // El contacto distingue dos registros de la misma empresa
    () => datos.clientes.map((c) => ({
      value: c.id, label: c.nombre,
      sub: [c.num_doc, [c.contacto_nombre, c.contacto_apellido].filter(Boolean).join(" ")].filter(Boolean).join(" · "),
    })),
    [datos.clientes],
  );

  return (
    <div className={s.layout}>
      <div className={ui.stack}>
        {error && <div className={ui.alert}><AlertCircle /> {error}</div>}
        {avisoCrear && <div className={ui.alert}><AlertCircle /> {avisoCrear}</div>}

        <div className={ui.card}>
          <div className={ui.cardHead}><span className={ui.cardTitle}>Datos generales</span></div>
          <div className={`${ui.cardBody} ${ui.grid}`}>
            <label className={`${ui.field} ${ui.span6}`}>
              <span className={`${ui.label} ${ui.req}`}>Empresa que cotiza</span>
              <select className={ui.input} value={cab.empresa_id} onChange={(e) => {
                  const emp = datos.empresas.find((x) => x.id === e.target.value);
                  setCab((c) => ({ ...c, empresa_id: e.target.value, tipo_cambio: emp ? Number(emp.tipo_cambio) : c.tipo_cambio }));
                }}
                disabled={!!cab.id}>
                {datos.empresas.map((e) => <option key={e.id} value={e.id}>{e.razon_social}</option>)}
              </select>
            </label>
            <div className={`${ui.field} ${ui.span6}`}>
              <span className={`${ui.label} ${ui.req}`}>Cliente</span>
              <div className={s.clienteRow}>
              <Combobox
                options={clienteOpts}
                value={cab.cliente_id}
                invalid={intentado && !cab.cliente_id}
                placeholder="Buscar empresa por razón social o RUC..."
                onChange={(v) => setC("cliente_id", v)}
              />
              {datos.creaCliente && (
                <button type="button" className={`${ui.btn} ${s.addCli}`} title="Registrar cliente nuevo" onClick={() => setNuevoCliente(true)}>
                  <UserPlus />
                </button>
              )}
              </div>
              {clienteRep && cab.cliente_id && (
                <span className={s.stockMal} role="alert">
                  Esta empresa ya está registrada. Al emitir, la cotización quedará pendiente de autorización del Administrador.
                </span>
              )}
            </div>
            <label className={`${ui.field} ${ui.span4}`}>
              <span className={ui.label}>Agente comercial</span>
              <select className={ui.input} value={cab.agente_id ?? ""} onChange={(e) => setC("agente_id", e.target.value || null)}>
                <option value="">(ninguno)</option>
                {datos.agentes.map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
              </select>
            </label>
            <label className={`${ui.field} ${ui.span4}`}>
              <span className={ui.label}>Forma de pago</span>
              <select className={ui.input} value={cab.forma_pago_id ?? ""} onChange={(e) => cambiarFormaPago(e.target.value || null)}>
                <option value="">(sin especificar)</option>
                {datos.formas.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nombre}{Number(f.recargo_pct) > 0 ? ` (+${num(Number(f.recargo_pct), 0)}%)` : ""}
                  </option>
                ))}
              </select>
              {recargo > 0 && <span className={ui.hint}>Los precios con factor llevan +{num(recargo, 0)}% por esta forma de pago</span>}
            </label>
            <div className={`${ui.field} ${ui.span4}`}>
              <span className={ui.label}>Moneda y tipo de cambio</span>
              <div className={s.monedaRow}>
                <select className={ui.input} value={cab.moneda} onChange={(e) => cambiarMoneda(e.target.value as Moneda)}>
                  <option value="PEN">Soles</option>
                  <option value="USD">Dólares</option>
                </select>
                <input className={`${ui.input} ${s.precioFijo}`} readOnly tabIndex={-1} aria-label="Tipo de cambio"
                  title="Tipo de cambio fijo de la empresa (se cambia en Configuración > Empresas)"
                  value={tc ? `T.C. ${num(tc, 2)}` : ""} />
              </div>
            </div>
            <label className={`${ui.field} ${ui.span3}`}>
              <span className={`${ui.label} ${ui.req}`}>Fecha de emisión</span>
              <input className={ui.input} type="date" value={cab.fecha_emision} onChange={(e) => setC("fecha_emision", e.target.value)} />
            </label>
            <label className={`${ui.field} ${ui.span3}`}>
              <span className={ui.label}>Lugar</span>
              <input className={ui.input} value={cab.lugar} onChange={(e) => setC("lugar", e.target.value)} />
            </label>
            <label className={`${ui.field} ${ui.span3}`}>
              <span className={ui.label}>Validez (días)</span>
              <input className={ui.input} type="number" onWheel={(e) => e.currentTarget.blur()} min="0" value={cab.validez_dias}
                onFocus={seleccionar} onChange={(e) => setC("validez_dias", numeroDe(e))} />
            </label>
            <label className={`${ui.field} ${ui.span3}`}>
              <span className={ui.label}>Tiempo de entrega</span>
              <input className={ui.input} value={cab.tiempo_entrega} placeholder="Ej. 3 días hábiles"
                onChange={(e) => setC("tiempo_entrega", e.target.value)} />
              {diasImportados !== null && (
                <span className={ui.hint} style={{ color: "var(--warn)" }} role="note">
                  Hay artículos importados: entrega aprox. {diasImportados} días hábiles
                </span>
              )}
            </label>
          </div>
        </div>

        <div className={ui.card}>
          <div className={ui.cardHead}>
            <span className={ui.cardTitle}>Ítems ({items.length})</span>
            <div className={ui.actions}>
              <span className={ui.hint}>Precios sin IGV · el IGV se suma al total</span>
              <button className={`${ui.btn} ${ui.sm}`} onClick={libre}><Plus /> Ítem libre</button>
              <button className={`${ui.btn} ${ui.sm} ${ui.primary}`} onClick={() => setCatalogo(true)}>
                <PackagePlus /> Agregar del catálogo
              </button>
            </div>
          </div>
          {items.length === 0 ? (
            <Empty>
              Agrega artículos del catálogo para elegir proveedor y precio
            </Empty>
          ) : (
            <div className={ui.tableWrap}>
              <table className={`${ui.table} ${s.items}`} style={{ tableLayout: "fixed", minWidth: 1000 }}>
                <thead>
                  <tr>
                    <th style={{ width: 28 }}>#</th>
                    <th>Descripción y proveedor</th>
                    <th style={{ width: 96 }}>Und.</th>
                    <th className={ui.num} style={{ width: 96 }}>Cant.</th>
                    <th className={ui.num} style={{ width: 132 }}>Factor · P. unit. {SIMBOLO[moneda]}</th>
                    <th className={s.thImp} style={{ width: 118 }} title="Colores del logo en cada producto. Impresiones = cantidad × colores">Impresión logo</th>
                    <th className={ui.num} style={{ width: 112 }} title="Costo del envío de este ítem: se reparte entre sus unidades y se vende con el factor">Movilidad</th>
                    <th className={ui.num} style={{ width: 104 }}>Importe</th>
                    <th style={{ width: 44 }}></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, n) => {
                    const art = it.articulo_id ? artPorId.get(it.articulo_id) : undefined;
                    const sinIgv = cab.precios_incluyen_igv ? it.precio_unitario / (1 + igvPct / 100) : it.precio_unitario;
                    const neto = sinIgv;
                    const margen = it.precio_costo > 0 ? ((neto - it.precio_costo) / it.precio_costo) * 100 : null;
                    const q = it.cantidad || 1;
                    const maxItem = maxDe(art, q);
                    const impItem = impDe(it);
                    const movItem = movDe(it);
                    const bajo = bajoMaximo(it);
                    const precioProv = (p: PrecioCat) => aCotizacion(precioPorCantidad(p, q).precio, p.moneda, ctx);
                    const opciones = art ? [...art.precios].sort((x, y) => precioProv(y) - precioProv(x)) : [];
                    const prov = art?.precios.find((p) => p.proveedor_id === it.proveedor_id);
                    // colores del proveedor elegido (o de todos si no hay proveedor)
                    const colores = prov
                      ? prov.colores
                      : Object.values(
                          (art?.precios ?? []).flatMap((p) => p.colores).reduce<Record<string, { color: string; stock: number }>>(
                            (acc, c) => ({ ...acc, [c.color]: { color: c.color, stock: (acc[c.color]?.stock ?? 0) + Number(c.stock) } }),
                            {},
                          ),
                        );
                    // Colores que ya usa este mismo producto en otras filas, y lo que esas filas ya toman del stock
                    const otrasFilas = items.map((o, j) => ({ o, j })).filter(({ o, j }) => j !== n && mismoProducto(o, it));
                    const colorEnFila = new Map(otrasFilas.filter(({ o }) => o.color).map(({ o, j }) => [o.color, j + 1]));
                    const yaTomado = otrasFilas
                      .filter(({ o }) => (it.color ? o.color === it.color : true))
                      .reduce((a, { o }) => a + (Number(o.cantidad) || 0), 0);
                    // El aviso sale en la fila repetida (la de abajo), no en la primera
                    const repetido = it.color ? otrasFilas.find(({ o, j }) => j < n && o.color === it.color)?.j : undefined;
                    const stockColor = it.color ? colores.find((c) => c.color === it.color)?.stock : undefined;
                    const stockTotal = it.color ? stockColor : prov?.stock ?? undefined;
                    const stockDisp = stockTotal != null ? Math.max(0, Number(stockTotal) - yaTomado) : undefined;
                    const sinStock = stockDisp != null && q > Number(stockDisp);
                    const costoProv = prov ? precioProv(prov) : maxItem ? precioProv(maxItem.proveedor) : null;
                    return (
                      <tr key={it.key}>
                        <td className={ui.muted}>{n + 1}</td>
                        <td>
                          <div className={s.descCell}>
                            {art?.foto_url && <FotoZoom src={art.foto_url} titulo={art.descripcion} tam={32} />}
                            <input className={`${ui.input} ${s.cellInput}`} value={it.descripcion} placeholder="Descripción del ítem"
                              style={intentado && !it.descripcion.trim() ? { borderColor: "var(--danger)" } : undefined}
                              onChange={(e) => setI(it.key, { descripcion: e.target.value })} />
                            <button className={`${ui.btn} ${ui.ghost} ${ui.icon} ${it.detalle ? s.on : ""}`} title="Detalle adicional"
                              onClick={() => setI(it.key, { verDetalle: !it.verDetalle })}>
                              <AlignLeft />
                            </button>
                            <button className={`${ui.btn} ${ui.ghost} ${ui.icon} ${it.comentario ? s.on : ""}`} title="Comentario para el cliente (sale en el PDF)"
                              onClick={() => setI(it.key, { verComentario: !(it.verComentario || it.comentario) })}>
                              <MessageSquareText />
                            </button>
                          </div>
                          {it.verDetalle && (
                            <textarea className={`${ui.input} ${s.detalle}`} value={it.detalle} placeholder="Detalle que se imprime debajo"
                              onChange={(e) => setI(it.key, { detalle: e.target.value })} />
                          )}
                          {(it.verComentario || it.comentario) && (
                            <input className={`${ui.input} ${s.cellInput} ${s.comentario}`} value={it.comentario} maxLength={500}
                              placeholder="Comentario para el cliente, sale en el PDF (ej. entrega en 2 partes)"
                              autoFocus={it.verComentario && !it.comentario}
                              onChange={(e) => setI(it.key, { comentario: e.target.value })} />
                          )}
                          <div className={s.provRow}>
                            {art && art.precios.length > 0 ? (
                              <select className={`${ui.input} ${s.cellInput} ${s.provSelect}`} value={it.proveedor_id ?? ""}
                                onChange={(e) => cambiarProveedor(it, e.target.value)} title="Proveedor">
                                <option value="">(sin proveedor)</option>
                                {opciones.map((p) => (
                                  <option key={p.id} value={p.proveedor_id}>
                                    {p.proveedor} · {money(precioProv(p), moneda)}
                                    {p.stock != null ? ` · stock ${num(p.stock, 0)}` : ""}
                                    {p.proveedor_id === maxItem?.proveedor.proveedor_id ? " (más alto)" : ""}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              art ? <span className={s.meta}>Sin proveedores registrados</span> : (
                                <span className={s.meta}>
                                  Ítem libre ·{" "}
                                  <button type="button" className={s.linkBtn} onClick={() => { setAvisoCrear(null); setCrearPara(it); }}
                                    title="Guardarlo en el catálogo con su proveedor y precio">
                                    <PackagePlus /> Crear artículo
                                  </button>
                                </span>
                              )
                            )}
                            {art && art.precios.length > 0 && costoProv !== null && (
                              <div className={s.costoBox} title="Precio unitario del proveedor para esta cantidad (sin IGV)">
                                <small>P. proveedor</small>
                                <strong>{money(costoProv, moneda)}</strong>
                              </div>
                            )}
                            {(colores.length > 0 || !art) && (
                              <>
                                <input className={`${ui.input} ${s.cellInput} ${s.colorSelect}`} list={`colores-${it.key}`}
                                  placeholder="Color" value={it.color} maxLength={40}
                                  onChange={(e) => setI(it.key, { color: e.target.value.toUpperCase() })} title="Color" />
                                <datalist id={`colores-${it.key}`}>
                                  {colores.map((c) => (
                                    <option key={c.color} value={c.color}>{`stock ${num(c.stock, 0)}`}</option>
                                  ))}
                                </datalist>
                              </>
                            )}
                          </div>
                          {colores.length > 0 && !it.color && (
                            <div className={s.chipsColor}>
                              {colores.filter((c) => Number(c.stock) > 0).length > 1 && (
                                // Todos los colores: queda sin color y el PDF lista los colores con stock como comentario
                                <button type="button" className={`${s.chipColor} ${s.chipTodos}`}
                                  title="Cotizar sin elegir color: en el PDF salen los colores disponibles"
                                  onClick={() => setI(it.key, { comentario: conColores(it.comentario, colores) })}>
                                  Todos los colores
                                </button>
                              )}
                              {colores.filter((c) => Number(c.stock) > 0).slice(0, 8).map((c) => {
                                const fila = colorEnFila.get(c.color);
                                return (
                                  <button key={c.color} type="button" className={`${s.chipColor} ${fila ? s.chipUsado : ""}`}
                                    disabled={!!fila} onClick={() => setI(it.key, { color: c.color })}
                                    title={fila ? `Ya está en el ítem ${fila}: suma la cantidad allá` : `Stock ${num(c.stock, 0)}`}>
                                    {c.color} <small>{fila ? `ítem ${fila}` : num(c.stock, 0)}</small>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          {repetido !== undefined && (
                            <div className={s.stockMal}>
                              {it.color} ya está en el ítem {repetido + 1}: suma la cantidad allá o elige otro color.
                            </div>
                          )}
                          {prov && Number(prov.pedido_minimo) > 1 && q < Number(prov.pedido_minimo) && (
                            // Bajo el primer tramo: precio unitario de showroom (Global), con compra mínima en soles
                            <div className={Number(prov.compra_minima) > 0 && q * precioPorCantidad(prov, q).precio < Number(prov.compra_minima) ? s.stockMal : s.meta}>
                              Menos de {num(Number(prov.pedido_minimo), 0)} unid.: precio unitario de showroom (recojo en 8 a 10 días útiles).
                              {Number(prov.compra_minima) > 0 && <> Compra mínima al proveedor: {money(Number(prov.compra_minima), prov.moneda)} sin IGV.</>}
                            </div>
                          )}
                          {maxItem?.sinUnitario && (
                            // La lista del proveedor no trae precio unitario (muestra): se está cotizando con el de volumen
                            <div className={s.stockMal}>
                              Sin precio unitario en la lista de {maxItem.proveedor.proveedor}: se usa el {TRAMO_LABEL[maxItem.tramo]}. Confirma el precio con el proveedor.
                            </div>
                          )}
                          {stockDisp != null && repetido === undefined && (
                            <div className={sinStock ? s.stockMal : s.stockOk}>
                              {sinStock ? "Stock insuficiente: " : "Stock: "}{num(Number(stockDisp), 0)}
                              {it.color ? ` en ${it.color}` : prov ? ` en ${prov.proveedor}` : ""}
                              {yaTomado > 0 && <span className={s.meta}> (ya se usan {num(yaTomado, 0)} en otros ítems)</span>}
                            </div>
                          )}
                          {it.articulo_id && ultimos[it.articulo_id] && (
                            <div className={s.historial} title="Último precio cotizado a este cliente">
                              <History /> Último a este cliente: {money(ultimos[it.articulo_id].precio, ultimos[it.articulo_id].moneda)}
                              {" · "}{ultimos[it.articulo_id].codigo} ({fecha(ultimos[it.articulo_id].fecha)})
                            </div>
                          )}
                          <div className={s.meta}>
                            {art && <>{art.codigo}{art.linea ? ` · ${art.linea}` : ""}</>}
                            {art?.importado && <> · <Badge tono="brand">Importación</Badge></>}
                            {it.precio_costo > 0 && <>{art ? " · " : ""}Costo {money(it.precio_costo, moneda)}</>}
                            {margen !== null && (
                              <span className={margen < 0 ? s.neg : s.pos}> · margen {num(margen, 1)}%</span>
                            )}
                          </div>
                        </td>
                        <td>
                          <input className={`${ui.input} ${s.cellInput}`} list="unidades-sugeridas" maxLength={20}
                            value={it.unidad} onChange={(e) => setI(it.key, { unidad: e.target.value })} />
                        </td>
                        <td>
                          <input className={`${ui.input} ${s.cellInput} ${s.right}`} type="number" onWheel={(e) => e.currentTarget.blur()} min="0" step="0.01" value={it.cantidad}
                            onFocus={seleccionar} onChange={(e) => cambiarCantidad(it, numeroDe(e))} />
                        </td>
                        <td>
                          {maxItem && (
                            <select className={`${ui.input} ${s.cellInput} ${s.factorSel}`} value={it.factor ?? ""}
                              title="Factor: precio de venta = costo ÷ factor"
                              style={!it.factor ? { borderColor: "var(--danger)" } : undefined}
                              onChange={(e) => e.target.value && cambiarFactor(it, Number(e.target.value))}>
                              {!it.factor && <option value="" disabled>Elige un factor</option>}
                              {[...new Set([...opcionesFactor, ...(it.factor ? [it.factor] : [])])].sort((x, y) => x - y)
                                .map((f) => <option key={f} value={f}>÷ {f.toFixed(2)}</option>)}
                            </select>
                          )}
                          {maxItem ? (
                            // Artículo con precios de proveedor: el precio lo fija el factor, no se escribe a mano
                            <input className={`${ui.input} ${s.cellInput} ${s.right} ${s.precioFijo}`} type="text" readOnly tabIndex={-1}
                              value={it.factor ? num(it.precio_unitario, 2) : "—"} title="El precio sale del costo del proveedor y el factor" />
                          ) : (
                            <input className={`${ui.input} ${s.cellInput} ${s.right}`} type="number" onWheel={(e) => e.currentTarget.blur()} min={art ? aCentimoArriba(minimoVenta(art.precios, q, ctx, round(impItem + movItem, 4)).minimo) : 0} step="0.01"
                              value={it.precio_unitario}
                              style={bajo ? { borderColor: "var(--danger)" } : undefined}
                              onFocus={seleccionar} onChange={(e) => setI(it.key, { precio_unitario: numeroDe(e) })}
                              onBlur={() => setI(it.key, { precio_unitario: round(it.precio_unitario, 2) })} />
                          )}
                          {maxItem ? (
                            <div className={s.maxTag}>
                              {it.factor ? <>
                                Costo {num(maxItem.precio, 2)}{impItem > 0 ? ` + logo ${num(impItem, 2)}` : ""}{movItem > 0 ? ` + mov. ${num(movItem, 2)}` : ""} ÷ {it.factor.toFixed(2)}
                                {recargo > 0 ? ` +${num(recargo, 0)}%` : ""}
                              </> : <span style={{ color: "var(--danger)" }}>Elige un factor para calcular el precio</span>}
                              <br />{maxItem.tramo === "volumen" && maxItem.desde ? `precio desde ${num(maxItem.desde, 0)} unid.` : TRAMO_LABEL[maxItem.tramo]}{art && art.precios.length > 1 ? " · más alto" : ""}
                            </div>
                          ) : bajo ? (
                            <button className={s.minFix} title="Usar el costo mínimo"
                              onClick={() => setI(it.key, { precio_unitario: bajo.precio })}>
                              Mín. {bajo.precio}
                            </button>
                          ) : null}
                        </td>
                        <td>
                          <div className={`${s.imp} ${it.impresion_colores ? s.impOn : ""}`}>
                            <button type="button" className={s.impBtn} aria-label="Quitar un color"
                              disabled={!it.impresion_colores} onClick={() => cambiarColores(it, it.impresion_colores - 1)}>−</button>
                            <input className={s.impNum} type="number" onWheel={(e) => e.currentTarget.blur()} min="0" max={MAX_COLORES} step="1" inputMode="numeric"
                              value={it.impresion_colores} aria-label="Colores del logo por producto"
                              onFocus={seleccionar} onChange={(e) => cambiarColores(it, numeroDe(e))} />
                            <button type="button" className={s.impBtn} aria-label="Agregar un color"
                              disabled={it.impresion_colores >= MAX_COLORES} onClick={() => cambiarColores(it, it.impresion_colores + 1)}>+</button>
                          </div>
                          <div className={s.impInfo}>
                            {/* Cada impresión suma el costo de la empresa (S/ 0.50) a cada unidad, antes del factor */}
                            +{money(costoImpresion, "PEN")} por impresión
                            {it.impresion_colores > 1 && <><br /><strong>+{money(impItem, moneda)}</strong> por unidad</>}
                          </div>
                        </td>
                        <td>
                          {/* Movilidad del ítem: costo total del envío, se reparte entre las unidades antes del factor */}
                          <input className={`${ui.input} ${s.cellInput} ${s.right}`} type="number" min="0" step="0.01" inputMode="decimal"
                            onWheel={(e) => e.currentTarget.blur()} onFocus={seleccionar} placeholder="0.00"
                            value={it.movilidad || ""} aria-label="Costo de movilidad del ítem"
                            onChange={(e) => cambiarMovilidad(it, numeroDe(e))} />
                          {movItem > 0 && <div className={s.impInfo}>+{money(movItem, moneda)} por unidad</div>}
                        </td>
                        <td className={`${ui.num} ${ui.strong}`}>
                          {num(importe(it))}
                        </td>
                        <td>
                          <button className={`${ui.btn} ${ui.ghost} ${ui.icon}`} title="Quitar ítem"
                            onClick={() => setItems((l) => l.filter((x) => x.key !== it.key))}>
                            <Trash2 />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className={ui.card}>
          <div className={`${ui.cardBody} ${s.notas}`}>
            <label className={ui.field}>
              <span className={ui.label}>Comentarios para el cliente (salen en el PDF, debajo de los totales)</span>
              <textarea className={ui.input} value={cab.comentarios} maxLength={2000}
                placeholder="Ej. Cotización por paquete con 5 entregas. Los precios son por el total de la cotización, no por ítem."
                onChange={(e) => setC("comentarios", e.target.value)} />
            </label>
            <label className={ui.field}>
              <span className={ui.label}>Observaciones (notas internas, no salen en el PDF)</span>
              <textarea className={ui.input} value={cab.observaciones} placeholder="Notas para el equipo: acuerdos con el cliente, recordatorios, etc."
                onChange={(e) => setC("observaciones", e.target.value)} />
            </label>
          </div>
        </div>
      </div>

      <aside className={s.side}>
        <div className={`${ui.card} ${s.totales}`}>
          <div className={s.tRow}><span>Subtotal</span><span>{money(subtotal, moneda)}</span></div>
          <div className={s.tRow}><span>IGV ({num(igvPct, 0)}%)</span><span>{money(igv, moneda)}</span></div>
          <div className={`${s.tRow} ${s.tTotal}`}><span>Total</span><span>{money(total, moneda)}</span></div>
          {costoTotal > 0 && (
            <div className={s.margen}>
              <span>Costo {money(costoTotal, moneda)}</span>
              <span className={margenTotal !== null && margenTotal < 0 ? s.neg : s.pos}>
                Margen {margenTotal === null ? "" : `${num(margenTotal, 1)}%`}
              </span>
            </div>
          )}
          <div className={s.botones}>
            {(estado === "nueva" || estado === "borrador") && (
              <button className={`${ui.btn} ${ui.primary}`} onClick={() => guardar(true)} disabled={pending}>
                <FileCheck2 /> {superaLimite ? "Guardar y pedir aprobación" : "Guardar y emitir"}
              </button>
            )}
            <button className={ui.btn} onClick={() => guardar(false)} disabled={pending}>
              <Save /> {pending ? "Guardando..." : estado === "emitida" ? "Guardar cambios" : "Guardar borrador"}
            </button>
          </div>
          {superaLimite && datos.limite !== null && (
            <div className={s.limite}>
              Supera tu límite de {money(datos.limite, "PEN")}. Al emitirla quedará <strong>por aprobar</strong> hasta que un administrador la apruebe.
            </div>
          )}
          {datos.limite !== null && !superaLimite && (
            <p className={ui.hint}>Tu límite de venta: {money(datos.limite, "PEN")}</p>
          )}
          <p className={ui.hint}>El costo y el margen son internos y no se imprimen.</p>
        </div>
      </aside>

      <Modal open={pedirMovilidad} onClose={() => setPedirMovilidad(false)} title="¿Emitir sin movilidad?" width={440}
        footer={<>
          <button className={ui.btn} onClick={() => setPedirMovilidad(false)}>
            Agregar movilidad
          </button>
          <button className={`${ui.btn} ${ui.primary}`} disabled={pending} onClick={() => { setPedirMovilidad(false); guardar(true, true); }}>
            Emitir sin movilidad
          </button>
        </>}>
        <p>Ningún ítem tiene movilidad. Si llevan envío, escribe su costo en la columna Movilidad de cada ítem antes de emitir.</p>
      </Modal>

      <AvisoStock
        faltantes={stockAviso?.faltantes ?? null}
        pending={pending}
        textoCancelar="Dejar en borrador"
        onCancelar={() => {
          const id = stockAviso?.id;
          setStockAviso(null);
          if (id) { router.push(`/cotizaciones/${id}`); router.refresh(); }
        }}
        onEmitir={() => {
          const id = stockAviso?.id;
          if (!id) return;
          start(async () => {
            const r = await cambiarEstado(id, "emitida", undefined, true);
            setStockAviso(null);
            if (!r.ok) setError(r.error);
            router.push(`/cotizaciones/${id}`);
            router.refresh();
          });
        }}
      />

      <datalist id="unidades-sugeridas">
        {UNIDADES.map((u) => <option key={u} value={u} />)}
      </datalist>

      {crearPara && (
        <CrearArticulo
          inicial={{ descripcion: crearPara.descripcion, detalle: crearPara.detalle ?? "", unidad: crearPara.unidad, color: crearPara.color ?? "" }}
          onClose={() => setCrearPara(null)}
          onListo={(a, aviso) => { convertirLibre(crearPara.key, a); setCrearPara(null); setAvisoCrear(aviso ?? null); }}
        />
      )}
      <Modal open={nuevoCliente} onClose={() => setNuevoCliente(false)} title="Nuevo cliente">
        {nuevoCliente && (
          <RegistroForm
            modKey="clientes"
            refs={{ agentes: datos.agentes.map((a) => ({ value: a.id, label: a.nombre })) }}
            consulta={datos.consulta}
            compact
            onCancel={() => setNuevoCliente(false)}
            onSaved={(id) => {
              setNuevoCliente(false);
              setCab((c) => ({ ...c, cliente_id: id }));
              router.refresh();
            }}
          />
        )}
      </Modal>

      <Catalogo
        ultimos={ultimos}
        open={catalogo}
        onClose={() => setCatalogo(false)}
        moneda={moneda}
        precioCotizado={precioCotizado}
        onAgregar={agregar}
      />
    </div>
  );
}

function Catalogo({
  open, onClose, moneda, precioCotizado, onAgregar, ultimos,
}: {
  ultimos: Record<string, UltimoPrecio>;
  open: boolean;
  onClose: () => void;
  moneda: Moneda;
  precioCotizado: (p: { precio: number; moneda: Moneda }) => number;
  onAgregar: (a: ArticuloCat, p?: PrecioCat) => void;
}) {
  const [q, setQ] = useState("");
  const [agregados, setAgregados] = useState(0);
  const [lista, setLista] = useState<ArticuloCat[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [orden, setOrden] = useState<OrdenCatalogo>("nombre");
  // Búsqueda en el servidor (espera 250 ms después de la última tecla)
  useEffect(() => {
    if (!open) return;
    let vivo = true;
    const t = setTimeout(() => {
      setBuscando(true);
      buscarCatalogo(q, orden)
        .then((r) => { if (vivo) setLista(r); })
        .catch(() => { if (vivo) setLista([]); })
        .finally(() => { if (vivo) setBuscando(false); });
    }, q ? 250 : 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [q, orden, open]);

  const add = (a: ArticuloCat, p?: PrecioCat) => {
    onAgregar(a, p);
    setAgregados((n) => n + 1);
  };

  return (
    <Modal
      open={open}
      onClose={() => { onClose(); setAgregados(0); }}
      title="Catálogo de artículos"
      width={820}
      footer={
        <>
          <span className={ui.muted} style={{ marginRight: "auto" }}>
            {agregados > 0 ? `${agregados} ítem(s) agregados` : "Siempre se cotiza con el precio más alto del artículo"}
          </span>
          <button className={`${ui.btn} ${ui.primary}`} onClick={() => { onClose(); setAgregados(0); }}>Listo</button>
        </>
      }
    >
      <div className={ui.search} style={{ maxWidth: "none", marginBottom: 14 }}>
        <Search />
        <input className={ui.input} autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por código, descripción o línea..." />
      </div>
      {/* Orden como en tiendas: el precio es el unitario más alto entre proveedores */}
      <div className={s.orden} role="tablist" aria-label="Ordenar">
        <span className={ui.muted}>Ordenar:</span>
        {([["nombre", "Nombre A a Z"], ["precio_asc", "Menor precio"], ["precio_desc", "Mayor precio"]] as const).map(([v, txt]) => (
          <button key={v} type="button" role="tab" aria-selected={orden === v}
            className={`${s.ordenBtn} ${orden === v ? s.ordenOn : ""}`} onClick={() => setOrden(v)}>
            {txt}
          </button>
        ))}
      </div>
      {lista.length === 0 ? (
        buscando ? <Empty>Buscando...</Empty> : <Empty>No se encontraron artículos</Empty>
      ) : (
        <ul className={s.cat}>
          {lista.map((a) => (
            <li key={a.id} className={s.catItem}>
              <FotoZoom src={a.foto_url} titulo={a.descripcion} tam={52} className={s.catZoom} />
              <div className={s.catInfo}>
                <div className={s.catTitle}>
                  {a.descripcion}{esNuevo(a.created_at, a.revisado_at) && <> <Badge tono="info">Nuevo</Badge></>}
                  {a.importado && <> <Badge tono="brand">Importación · {a.dias_entrega ?? 10} días hábiles</Badge></>}
                </div>
                <div className={s.meta}>
                  {a.codigo} · {a.unidad}{a.linea ? ` · ${a.linea}` : ""}
                  {a.stock_ref !== null ? ` · stock ${num(a.stock_ref, 0)}` : ""}
                  {a.empaque ? ` · ${a.empaque}` : ""}
                </div>
                {ultimos[a.id] && (
                  <div className={s.historial}>
                    <History /> Último a este cliente: {money(ultimos[a.id].precio, ultimos[a.id].moneda)} · {ultimos[a.id].codigo} ({fecha(ultimos[a.id].fecha)})
                  </div>
                )}
                {a.precios.length > 1 && (
                  <div className={s.meta}>
                    Se cotiza con el precio más alto entre proveedores según la cantidad. El proveedor elegido solo define el costo.
                  </div>
                )}
                <div className={s.chips}>
                  {[...a.precios]
                    .sort((x, y) => precioCotizado({ precio: Number(y.precio_venta), moneda: y.moneda }) - precioCotizado({ precio: Number(x.precio_venta), moneda: x.moneda }))
                    .map((p) => (
                    <button key={p.id} className={s.chip} onClick={() => add(a, p)} title="Agregar con este proveedor">
                      <Truck />
                      <span>{p.proveedor}</span>
                      {p.preferido && <Star className={s.star} />}
                      <span className={s.tramos}>
                        {Number(p.precio_venta) > 0 && <strong>{money(precioCotizado({ precio: Number(p.precio_venta), moneda: p.moneda }), moneda)}</strong>}
                        {(p.tramos ?? []).length > 0
                          // Precios por volumen (Global): cada tramo con su cantidad
                          ? [...p.tramos].sort((x, y) => x.desde - y.desde).slice(1).map((t) => (
                              <em key={t.desde}>{num(t.desde, 0)}+ {money(precioCotizado({ precio: Number(t.precio), moneda: p.moneda }), moneda)}</em>
                            ))
                          : <>
                              {Number(p.precio_ciento) > 0 && <em>ciento {money(precioCotizado({ precio: Number(p.precio_ciento) / 100, moneda: p.moneda }), moneda)}</em>}
                              {Number(p.precio_millar) > 0 && <em>millar {money(precioCotizado({ precio: Number(p.precio_millar) / 1000, moneda: p.moneda }), moneda)}</em>}
                            </>}
                      </span>
                      {p.stock != null && <small className={Number(p.stock) > 0 ? s.stockOk : s.stockMal}>stock {num(p.stock, 0)}</small>}
                      {Number(p.pedido_minimo) > 1 && <small className={s.meta} title="El proveedor no vende menos de esta cantidad">mín. {num(Number(p.pedido_minimo), 0)} unid.</small>}
                    </button>
                  ))}
                  {a.precios.length === 0 && (
                    <button className={s.chip} onClick={() => add(a)}>
                      <Plus /> <span>Agregar sin precio</span>
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
