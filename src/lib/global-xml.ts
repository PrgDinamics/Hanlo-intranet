/**
 * Catálogo de Global Promo Items (26/11/2026).
 * Global reparte su catálogo en archivos XML:
 *   globalcatalog2.xml  productos, categorías, foto y variantes (color y talla)   ← el que se usa
 *   globalcatalog.xml   lo mismo con las fotos en el servidor de Makito          (si llega, se ignora)
 *   globalstock.xml     stock por variante, con fecha de llegada si aún no está
 *   globalprices.xml    precios en soles por cantidad, aéreo y marítimo (SIN IGV: así los muestra Global en su web)
 *
 * El navegador lee los XML (pesan unos 30 MB) y arma un JSON chico con solo lo que la intranet usa;
 * ese JSON es lo que se sube. El servidor lo vuelve a revisar con `validarDatosGlobal`.
 * Sin dependencias ni APIs del navegador: sirve igual en el servidor (para una descarga automática futura).
 */

export const PREFIJO_GLOBAL = "GP";
export const DESDE_CIENTO_GLOBAL = 100;
export const DESDE_MILLAR_GLOBAL = 1000;
/**
 * Menos del primer tramo: Global vende con "Recogida en showroom (8 a 10 días útiles)" a un precio unitario
 * 25% sobre el primer tramo (vaso Jado: 7.51 × 1.25 = 9.39), con una compra mínima de S/ 200 sin IGV.
 */
export const RECARGO_SHOWROOM = 0.25;
export const COMPRA_MINIMA_GLOBAL = 200;
/** Categorías de Global que no son una línea real de productos */
const CATEGORIAS_SIN_LINEA = /^(NOVEDADES|OUTLET|MARCAS|SPAIN LINE|MADE IN EUROPE|LIMITED EDITION)\b/;
const LIMITES = { productos: 20000, colores: 300, nombre: 200, detalle: 3000, empaque: 60, linea: 80, color: 40, foto: 500 };

export type TipoXmlGlobal = "catalogo" | "stock" | "precios";

export type ProductoGlobal = {
  ref: string;
  nombre: string;
  detalle: string | null;
  empaque: string | null;
  linea: string;
  foto: string | null;
  /** Precios unitarios en soles sin IGV (aéreo). muestra = el del primer tramo que tenga precio */
  muestra: number | null;
  /** Precio por 100 unidades (tramo de 100 o el anterior con precio) */
  ciento: number | null;
  /** Precio por 1000 unidades (tramo de 1000 o el anterior con precio) */
  millar: number | null;
  /** Pedido mínimo: la cantidad del primer tramo con precio (Global no vende menos) */
  minimo: number | null;
  /** Todos los tramos con precio: [desde, precio unitario sin IGV] */
  tramos: [number, number][];
  /** [color, stock disponible ya] */
  colores: [string, number][];
};

export type DatosGlobal = {
  version: 1;
  /** Fecha que trae globalprices.xml (dd/mm/aaaa) */
  fechaPrecios: string | null;
  productos: ProductoGlobal[];
  avisos: string[];
};

// ---------------------------------------------------------------------------
// Lectura de XML (formato fijo de Global; sin atributos ni CDATA)
// ---------------------------------------------------------------------------
function decodificar(s: string) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
const limpiar = (s: string) => decodificar(s).replace(/ /g, " ").replace(/[ \t]+/g, " ").trim();

/** Bloques <tag>...</tag> */
function bloques(xml: string, tag: string) {
  const out: string[] = [];
  const abre = `<${tag}>`, cierra = `</${tag}>`;
  let i = xml.indexOf(abre);
  while (i !== -1) {
    const f = xml.indexOf(cierra, i);
    if (f === -1) break;
    out.push(xml.slice(i + abre.length, f));
    i = xml.indexOf(abre, f + cierra.length);
  }
  return out;
}
/** Valor de un campo simple (los vacíos vienen como <tag />) */
function campo(xml: string, tag: string) {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? limpiar(m[1]) : "";
}
/** El producto sin sus partes anidadas, para que <imagemain> no se tome de una variante */
const cabecera = (p: string) => p.replace(/<(variants|images|categories)>[\s\S]*?<\/\1>/g, "");

/** "10.000" → 10000 (Global usa el punto como separador de miles en el stock) */
function entero(s: string) {
  const t = s.trim();
  if (!t) return 0;
  const n = /^\d{1,3}(\.\d{3})+$/.test(t) ? Number(t.replace(/\./g, "")) : Number(t.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
function precio(s: string) {
  const n = Number(s.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function tipoXmlGlobal(xml: string): TipoXmlGlobal | null {
  const cab = xml.slice(0, 6000);
  if (!/<catalog[\s>]/.test(cab)) return null;
  if (/<Air\d{5}>/.test(cab)) return "precios";
  if (/<available>/.test(cab) && /<matnr>/.test(cab)) return "stock";
  if (/<extendedinfo|<masterbox_units|<variants>/.test(cab)) return "catalogo";
  return null;
}

/** De dos catálogos se prefiere el que tiene las fotos en el servidor de Global */
export function puntajeCatalogo(xml: string) {
  return /cdn\.globalpromoitems\.com/.test(xml.slice(0, 200000)) ? 2 : 1;
}

type Variante = { matnr: string; colour: string; nombre: string; size: string };
type ProductoXml = {
  ref: string; nombre: string; detalle: string | null; empaque: string | null; linea: string; foto: string | null; variantes: Variante[];
};

function leerCatalogo(xml: string, avisos: string[]) {
  const porRef = new Map<string, ProductoXml>();
  for (const p of bloques(xml, "product")) {
    const c = cabecera(p);
    const ref = campo(c, "ref").toUpperCase();
    const nombre = campo(c, "name");
    if (!ref || !nombre) continue;
    if (porRef.has(ref)) { avisos.push(`La referencia ${ref} viene repetida en el catálogo: se usa la primera`); continue; }
    const partes = [campo(c, "extendedinfo"), campo(c, "otherinfo")];
    const material = campo(c, "composition");
    if (material) partes.push(`Material: ${material}`);
    const detalle = partes.filter(Boolean).join("\n") || null;
    const caja = entero(campo(c, "masterbox_units"));
    const cats = bloques(p, "categories")[0] ?? "";
    const nombresCat = [1, 2, 3, 4, 5].map((n) => campo(cats, `category_name_${n}`).toUpperCase()).filter(Boolean);
    const linea = nombresCat.find((n) => !CATEGORIAS_SIN_LINEA.test(n)) ?? nombresCat[0] ?? "GLOBAL PROMO ITEMS";
    const foto = campo(c, "imagemain");
    const variantes = bloques(bloques(p, "variants")[0] ?? "", "variant").map((v) => ({
      matnr: campo(v, "matnr"),
      colour: campo(v, "colour").toUpperCase(),
      nombre: campo(v, "colourname").toUpperCase(),
      size: campo(v, "size").toUpperCase(),
    }));
    porRef.set(ref, {
      ref,
      nombre: nombre.toUpperCase(),
      detalle,
      empaque: caja ? `${caja} UNID X CAJA` : null,
      linea,
      foto: /^https:\/\//.test(foto) ? foto : null,
      variantes,
    });
  }
  return porRef;
}

type FilaStock = { matnr: string; ref: string; colour: string; size: string; stock: number };
function leerStock(xml: string) {
  const out: FilaStock[] = [];
  for (const p of bloques(xml, "product")) {
    // Solo cuenta lo disponible ya; lo que trae fecha de llegada todavía no está
    if (campo(p, "available").toLowerCase() !== "immediately") continue;
    out.push({
      matnr: campo(p, "matnr"),
      ref: campo(p, "ref").toUpperCase(),
      colour: campo(p, "colour").toUpperCase(),
      size: campo(p, "size").toUpperCase(),
      stock: entero(campo(p, "stock")),
    });
  }
  return out;
}

type Tramos = { muestra: number | null; ciento: number | null; millar: number | null; minimo: number | null; tramos: [number, number][] };
function leerPrecios(xml: string) {
  const porRef = new Map<string, Tramos>();
  for (const p of bloques(xml, "product")) {
    const ref = campo(p, "ref").toUpperCase();
    if (!ref) continue;
    const tramos: [number, number][] = [];
    for (const m of p.matchAll(/<Air(\d{5})>([^<]*)<\/Air\d{5}>/g)) {
      const v = precio(m[2]);
      if (v) tramos.push([Number(m[1]), v]);
    }
    tramos.sort((a, b) => a[0] - b[0]);
    if (!tramos.length) continue;
    // Para una cantidad vale el precio del último tramo que no la supera
    const hasta = (q: number) => [...tramos].reverse().find(([desde]) => desde <= q)?.[1] ?? null;
    const c = hasta(DESDE_CIENTO_GLOBAL), m = hasta(DESDE_MILLAR_GLOBAL);
    porRef.set(ref, {
      // "Muestra" = precio de showroom para pocas unidades; queda también como tramo "desde 1"
      muestra: tramos[0][0] > 1 ? Math.round(tramos[0][1] * (1 + RECARGO_SHOWROOM) * 100) / 100 : tramos[0][1],
      minimo: tramos[0][0],
      tramos: tramos[0][0] > 1 ? [[1, Math.round(tramos[0][1] * (1 + RECARGO_SHOWROOM) * 100) / 100], ...tramos] as [number, number][] : tramos,
      ciento: c === null ? null : Math.round(c * 100 * 100) / 100,
      millar: m === null ? null : Math.round(m * 1000 * 100) / 100,
    });
  }
  const fecha = xml.slice(0, 2000).match(/<date>\s*(\d{2}\/\d{2}\/\d{4})\s*<\/date>/)?.[1] ?? null;
  return { porRef, fecha };
}

/** "S/C" es sin color: se muestra como ÚNICO, igual que en las listas Excel */
const nombreColor = (nombre: string, colour: string, size: string) =>
  (`${(nombre || colour) && (nombre || colour) !== "S/C" ? nombre || colour : "ÚNICO"}${size && size !== "S/T" ? " " + size : ""}`).slice(0, LIMITES.color);

/** Junta los tres archivos en lo que la intranet importa */
export function armarDatosGlobal(xml: { catalogo: string; stock?: string | null; precios?: string | null }): DatosGlobal {
  const avisos: string[] = [];
  const catalogo = leerCatalogo(xml.catalogo, avisos);
  const stock = xml.stock ? leerStock(xml.stock) : [];
  const precios = xml.precios ? leerPrecios(xml.precios) : { porRef: new Map<string, Tramos>(), fecha: null };

  const stockPorMatnr = new Map<string, number>();
  for (const s of stock) stockPorMatnr.set(s.matnr, (stockPorMatnr.get(s.matnr) ?? 0) + s.stock);
  const stockPorRef = new Map<string, FilaStock[]>();
  for (const s of stock) stockPorRef.set(s.ref, [...(stockPorRef.get(s.ref) ?? []), s]);

  const productos: ProductoGlobal[] = [];
  for (const p of catalogo.values()) {
    const colores = new Map<string, number>();
    const vistos = new Set<string>();
    const nombres = new Map<string, string>();
    for (const v of p.variantes) {
      if (v.nombre) nombres.set(v.colour, v.nombre);
      vistos.add(v.matnr);
      const k = nombreColor(v.nombre, v.colour, v.size);
      colores.set(k, (colores.get(k) ?? 0) + (stockPorMatnr.get(v.matnr) ?? 0));
    }
    // Stock de variantes que el catálogo no lista: se usa el código de color de Global
    for (const s of stockPorRef.get(p.ref) ?? []) {
      if (vistos.has(s.matnr)) continue;
      vistos.add(s.matnr);
      const k = nombreColor(nombres.get(s.colour) ?? "", s.colour, s.size);
      colores.set(k, (colores.get(k) ?? 0) + (stockPorMatnr.get(s.matnr) ?? 0));
    }
    const t = precios.porRef.get(p.ref);
    productos.push({
      ref: p.ref, nombre: p.nombre, detalle: p.detalle, empaque: p.empaque, linea: p.linea, foto: p.foto,
      muestra: t?.muestra ?? null, ciento: t?.ciento ?? null, millar: t?.millar ?? null, minimo: t?.minimo ?? null, tramos: t?.tramos ?? [],
      colores: [...colores].slice(0, LIMITES.colores),
    });
  }
  const sinCatalogo = [...precios.porRef.keys()].filter((r) => !catalogo.has(r)).length;
  if (sinCatalogo) avisos.push(`${sinCatalogo} referencia(s) tienen precio pero no están en el catálogo: no se cargan`);
  return { version: 1, fechaPrecios: precios.fecha, productos, avisos };
}

// ---------------------------------------------------------------------------
// Revisión en el servidor: el JSON viene del navegador y no se confía en él
// ---------------------------------------------------------------------------
const txt = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.replace(/\u0000/g, "").trim().slice(0, max) : null);
const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < max ? v : null);

export function validarDatosGlobal(raw: unknown): DatosGlobal {
  const d = raw as Partial<DatosGlobal> | null;
  if (!d || d.version !== 1 || !Array.isArray(d.productos)) throw new Error("El archivo no tiene el formato del catálogo Global");
  if (d.productos.length > LIMITES.productos) throw new Error(`El catálogo trae más de ${LIMITES.productos} productos`);
  const productos: ProductoGlobal[] = [];
  const refs = new Set<string>();
  for (const p of d.productos as unknown[]) {
    const x = p as Record<string, unknown>;
    const ref = txt(x.ref, 20)?.toUpperCase();
    const nombre = txt(x.nombre, LIMITES.nombre);
    if (!ref || !/^[A-Z0-9][A-Z0-9._/-]*$/.test(ref) || !nombre || refs.has(ref)) continue;
    refs.add(ref);
    const foto = txt(x.foto, LIMITES.foto);
    const colores: [string, number][] = [];
    if (Array.isArray(x.colores)) {
      for (const c of x.colores.slice(0, LIMITES.colores)) {
        if (!Array.isArray(c)) continue;
        const n = txt(c[0], LIMITES.color);
        if (n) colores.push([n.toUpperCase(), Math.round(num(c[1], 1e9) ?? 0)]);
      }
    }
    productos.push({
      ref,
      nombre,
      detalle: txt(x.detalle, LIMITES.detalle),
      empaque: txt(x.empaque, LIMITES.empaque),
      linea: (txt(x.linea, LIMITES.linea) ?? "GLOBAL PROMO ITEMS").toUpperCase(),
      foto: foto && /^https:\/\/[^\s"'<>]+$/.test(foto) ? foto : null,
      muestra: num(x.muestra, 1e6),
      minimo: num(x.minimo, 1e6) === null ? null : Math.round(num(x.minimo, 1e6)!),
      tramos: Array.isArray(x.tramos)
        ? (x.tramos as unknown[]).slice(0, 40)
            .filter((v): v is [number, number] => Array.isArray(v) && num(v[0], 1e7) !== null && num(v[1], 1e6) !== null)
            .map(([d, pr]) => [Math.round(d), pr] as [number, number])
        : [],
      ciento: num(x.ciento, 1e8),
      millar: num(x.millar, 1e9),
      colores,
    });
  }
  const fecha = typeof d.fechaPrecios === "string" && /^\d{2}\/\d{2}\/\d{4}$/.test(d.fechaPrecios) ? d.fechaPrecios : null;
  const avisos = Array.isArray(d.avisos) ? d.avisos.slice(0, 200).map((a) => txt(a, 300)).filter((a): a is string => !!a) : [];
  return { version: 1, fechaPrecios: fecha, productos, avisos };
}

/** "08/04/2026" → días desde esa fecha (null si no hay fecha) */
export function diasDesde(fecha: string | null, ahora = Date.now()) {
  if (!fecha) return null;
  const [d, m, a] = fecha.split("/").map(Number);
  const t = Date.UTC(a, m - 1, d);
  return Number.isFinite(t) ? Math.floor((ahora - t) / 86_400_000) : null;
}
