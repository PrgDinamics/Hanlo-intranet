import { createClient } from "@/lib/supabase/server";

/**
 * Fotos de los artículos desde el mismo dominio, para armar el PDF de la cotización en el navegador
 * (el navegador no deja copiar a un PDF imágenes de otro dominio que no lo autorizan).
 * Solo con sesión y solo de los servidores de fotos conocidos: no es un proxy abierto.
 */
const MAX_BYTES = 5 * 1024 * 1024;

function permitido(u: URL) {
  const supa = process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL) : null;
  if (supa && u.origin === supa.origin && u.pathname.startsWith("/storage/v1/object/public/")) return true;
  return u.protocol === "https:" && ["cdn.globalpromoitems.com", "imgresources.makito.es"].includes(u.hostname);
}

function tipoImagen(b: Uint8Array) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new Response("No autorizado", { status: 401 });

  let u: URL;
  try { u = new URL(new URL(request.url).searchParams.get("u") ?? ""); } catch { return new Response("Dirección no válida", { status: 400 }); }
  if (!permitido(u)) return new Response("Servidor de imágenes no permitido", { status: 403 });

  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(10000), redirect: "error" });
    if (!r.ok) return new Response("No se pudo traer la imagen", { status: 502 });
    const buf = await r.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) return new Response("Imagen muy pesada", { status: 413 });
    // El tipo se decide por el contenido (algunos servidores mandan application/octet-stream)
    const tipo = tipoImagen(new Uint8Array(buf.slice(0, 12)));
    if (!tipo) return new Response("No es una imagen", { status: 502 });
    return new Response(buf, { headers: { "content-type": tipo, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" } });
  } catch {
    return new Response("No se pudo traer la imagen", { status: 502 });
  }
}
