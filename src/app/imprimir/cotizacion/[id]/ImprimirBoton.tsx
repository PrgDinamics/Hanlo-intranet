"use client";

import { useState } from "react";
import { Download, Printer } from "lucide-react";
import s from "./imprimir.module.css";

/**
 * Descarga la cotización como PDF directo (sin el diálogo de impresión).
 * Se dibuja la hoja en el navegador y se reparte en hojas A4 cortando entre filas, nunca a la mitad de un ítem.
 */
async function descargarPdf(nombre: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas-pro"), import("jspdf")]);
  const hoja = document.querySelector<HTMLElement>("[data-hoja]");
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

export function ImprimirBoton({ nombre }: { nombre: string }) {
  const [bajando, setBajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className={s.barra}>
      <span className={s.barraTexto}>{error ?? "Vista de impresión"}</span>
      <button disabled={bajando} onClick={async () => {
        setBajando(true); setError(null);
        try { await descargarPdf(nombre); } catch { setError("No se pudo armar el PDF. Usa Imprimir y Guardar como PDF"); }
        setBajando(false);
      }}>
        <Download size={16} /> {bajando ? "Preparando PDF..." : "Descargar PDF"}
      </button>
      <button className={s.secundario} onClick={() => window.print()}><Printer size={16} /> Imprimir</button>
    </div>
  );
}
