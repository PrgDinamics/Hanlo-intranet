"use server";

import { buscarEnCatalogo } from "@/components/cotizacion/datos";
import type { ArticuloCat, OrdenCatalogo } from "@/components/cotizacion/datos";

/** Búsqueda del catálogo desde el editor de cotizaciones */
export async function buscarCatalogo(q: string, orden: OrdenCatalogo = "nombre"): Promise<ArticuloCat[]> {
  const o: OrdenCatalogo = orden === "precio_asc" || orden === "precio_desc" ? orden : "nombre";
  return buscarEnCatalogo(String(q ?? "").slice(0, 100), o);
}
