"use client";

/**
 * Descarga la cotización como PDF directo (sin el diálogo de impresión).
 * Se dibuja la hoja en el navegador y se reparte en hojas A4 cortando entre filas, nunca a la mitad de un ítem.
 */
export async function descargarPdf(nombre: string, raiz: Document = document) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
  const hoja = raiz.querySelector<HTMLElement>("[data-hoja]");
  if (!hoja) throw new Error("No se encontró la cotización");
  const escala = 2;
  let cortes: number[] = [];
  const canvas = await html2canvas(hoja, {
    scale: escala,
    backgroundColor: "#ffffff",
    useCORS: true,
    // Siempre con el ancho de una hoja A4, también desde el celular
    windowWidth: 1100,
    onclone: (doc, el) => {
      el.style.width = "210mm";
      el.style.minHeight = "0";
      el.style.boxShadow = "none";
      el.style.margin = "0";
      // Las fotos de otros servidores pasan por /api/foto (mismo dominio)
      doc.querySelectorAll("img").forEach((img) => {
        const src = img.getAttribute("src") ?? "";
        if (/^https?:\/\//.test(src) && !src.startsWith(location.origin)) img.src = `/api/foto?u=${encodeURIComponent(src)}`;
      });
      // Dónde se puede cortar: el inicio de cada fila y de cada bloque
      const top = el.getBoundingClientRect().top;
      cortes = [...el.querySelectorAll("tr, [data-bloque]")].map((n) => (n.getBoundingClientRect().top - top) * escala);
    },
  });

  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const anchoPx = canvas.width;
  const pxPorMm = anchoPx / 210;
  const alto = 297 * pxPorMm;
  const margen = 12 * pxPorMm; // arriba (desde la 2.ª hoja) y abajo
  let desde = 0;
  let pagina = 0;
  while (desde < canvas.height - 2) {
    const arriba = pagina === 0 ? 0 : margen;
    const util = alto - arriba - margen;
    let hasta = Math.min(desde + util, canvas.height);
    if (hasta < canvas.height) {
      const corte = cortes.filter((c) => c > desde + util * 0.4 && c <= hasta).pop();
      if (corte) hasta = corte;
    }
    const trozo = document.createElement("canvas");
    trozo.width = anchoPx;
    trozo.height = Math.ceil(hasta - desde);
    const ctx = trozo.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, trozo.width, trozo.height);
    ctx.drawImage(canvas, 0, desde, anchoPx, trozo.height, 0, 0, anchoPx, trozo.height);
    if (pagina > 0) pdf.addPage();
    pdf.addImage(trozo.toDataURL("image/jpeg", 0.92), "JPEG", 0, arriba / pxPorMm, 210, trozo.height / pxPorMm);
    desde = hasta;
    pagina++;
  }
  pdf.save(`${nombre.replace(/[\\/:*?"<>|]+/g, " ").trim() || "cotizacion"}.pdf`);
}


/**
 * Descarga desde otra pantalla (el detalle de la cotización): carga la vista de impresión en un marco oculto
 * del mismo dominio, espera las fotos y arma el PDF con ella.
 */
export async function descargarCotizacion(id: string, nombre: string) {
  const marco = document.createElement("iframe");
  marco.style.cssText = "position:fixed;left:-10000px;top:0;width:1100px;height:1600px;border:0;visibility:hidden";
  marco.src = `/imprimir/cotizacion/${id}`;
  document.body.appendChild(marco);
  try {
    await new Promise<void>((ok, mal) => {
      const t = setTimeout(() => mal(new Error("La cotización tardó demasiado en cargar")), 30000);
      marco.onload = () => { clearTimeout(t); ok(); };
    });
    const doc = marco.contentDocument;
    if (!doc) throw new Error("No se pudo abrir la cotización");
    await Promise.all([...doc.images].map((img) => (img.complete ? null : new Promise((ok) => { img.onload = img.onerror = ok; }))));
    await descargarPdf(nombre, doc);
  } finally {
    marco.remove();
  }
}
