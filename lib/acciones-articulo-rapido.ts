"use server";

/**
 * Crear un artículo desde la cotización (26/11/2026).
 * El vendedor convierte un ítem libre en artículo: línea (o nueva), proveedor (o nuevo con RUC), precio y stock.
 * Todo se crea de una vez en la base (crear_articulo_rapido); lo que crea un vendedor queda "por revisar"
 * y no sale en la web hasta que el Administrador lo aprueba.
 */
import { revalidatePath } from "next/cache";
import { getSesion } from "@/lib/sesion";
import { createAdminClient } from "@/lib/supabase/admin";
import { consultaHabilitada } from "@/lib/decolecta";
import { publicarCatalogoDespues } from "@/lib/catalogo-web-despues";
import { buscarEnCatalogo, type ArticuloCat } from "@/components/cotizacion/datos";

export type OpcionesArticuloRapido = {
  lineas: { id: string; nombre: string }[];
  proveedores: { id: string; razon_social: string; ruc: string }[];
  consulta: boolean;
};

export async function opcionesArticuloRapido(): Promise<OpcionesArticuloRapido> {
  const { supabase } = await getSesion();
  const [l, p] = await Promise.all([
    supabase.from("lineas").select("id, nombre").eq("activo", true).order("nombre").limit(2000),
    supabase.from("proveedores").select("id, razon_social, ruc").eq("activo", true).order("razon_social").limit(5000),
  ]);
  return { lineas: l.data ?? [], proveedores: p.data ?? [], consulta: consultaHabilitada() };
}

const MAX_FOTO = 3 * 1024 * 1024;
function tipoImagen(b: Uint8Array): "jpg" | "png" | "webp" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

const t = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const n = (fd: FormData, k: string) => {
  const v = t(fd, k).replace(",", ".");
  if (!v) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : NaN;
};

export async function crearArticuloRapido(fd: FormData): Promise<{ ok: true; articulo: ArticuloCat; aviso: string | null } | { ok: false; error: string }> {
  const { supabase } = await getSesion();
  const numeros = { precio_venta: n(fd, "precio_venta"), precio_ciento: n(fd, "precio_ciento"), precio_millar: n(fd, "precio_millar"),
    desde_ciento: n(fd, "desde_ciento"), desde_millar: n(fd, "desde_millar"), stock: n(fd, "stock") };
  if (Object.values(numeros).some((x) => Number.isNaN(x))) return { ok: false, error: "Revisa los números: precios, cantidades y stock" };

  // La foto se revisa antes de crear nada
  const foto = fd.get("foto");
  let imagen: { buffer: Buffer; ext: "jpg" | "png" | "webp" } | null = null;
  if (foto instanceof File && foto.size > 0) {
    if (foto.size > MAX_FOTO) return { ok: false, error: "La foto pesa más de 3 MB" };
    const buffer = Buffer.from(await foto.arrayBuffer());
    const ext = tipoImagen(new Uint8Array(buffer.subarray(0, 12)));
    if (!ext) return { ok: false, error: "La foto debe ser JPG, PNG o WEBP" };
    imagen = { buffer, ext };
  }

  const { data: id, error } = await supabase.rpc("crear_articulo_rapido", {
    p: {
      descripcion: t(fd, "descripcion"), detalle: t(fd, "detalle"), unidad: t(fd, "unidad"), empaque: t(fd, "empaque"),
      codigo_proveedor: t(fd, "codigo_proveedor"),
      linea_id: t(fd, "linea_id"), linea_nueva: t(fd, "linea_nueva"),
      proveedor_id: t(fd, "proveedor_id"), ruc: t(fd, "ruc"), razon_social: t(fd, "razon_social"),
      moneda: t(fd, "moneda"), incluye_igv: t(fd, "incluye_igv") === "si",
      color: t(fd, "color"),
      ...Object.fromEntries(Object.entries(numeros).map(([k, v]) => [k, v === null ? "" : String(v)])),
    },
  });
  if (error || !id) {
    const msg = error?.message ?? "";
    if (/function .* does not exist|Could not find the function/i.test(msg)) {
      return { ok: false, error: "Falta correr en Supabase la migración 20261127000000_articulo_desde_cotizacion.sql" };
    }
    return { ok: false, error: msg || "No se pudo crear el artículo" };
  }

  const { data: art } = await supabase.from("articulos").select("codigo").eq("id", id).single();
  let aviso: string | null = null;
  if (imagen) {
    // El vendedor no puede subir al bucket de fotos: lo hace el servidor, ya validada
    const sb = createAdminClient();
    const path = `articulos/${String(art?.codigo ?? id).replace(/[^A-Z0-9_-]/gi, "_")}-${Date.now()}.${imagen.ext}`;
    const { error: eUp } = await sb.storage.from("media").upload(path, imagen.buffer, {
      contentType: imagen.ext === "jpg" ? "image/jpeg" : `image/${imagen.ext}`, upsert: true,
    });
    if (eUp) aviso = "El artículo se creó, pero la foto no se pudo subir";
    else {
      const url = sb.storage.from("media").getPublicUrl(path).data.publicUrl;
      await sb.from("articulos").update({ foto_url: url }).eq("id", id);
    }
  }

  const encontrados = await buscarEnCatalogo(String(art?.codigo ?? ""));
  const articulo = encontrados.find((a) => a.id === id);
  if (!articulo) return { ok: false, error: "El artículo se creó, pero no se pudo cargar. Búscalo con Agregar del catálogo" };
  revalidatePath("/articulos");
  return { ok: true, articulo, aviso };
}

/** Aprobar un artículo creado desde una cotización: deja de estar "por revisar" y puede salir en la web */
export async function aprobarArticulo(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { supabase, permisos } = await getSesion();
  if (!permisos.crea_articulo) return { ok: false, error: "No tienes permiso para aprobar artículos" };
  const { error } = await supabase.rpc("aprobar_articulo", { p_id: id });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/articulos", "layout");
  publicarCatalogoDespues();
  return { ok: true };
}
