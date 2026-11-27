"use client";

import { useState } from "react";
import { Download, Printer } from "lucide-react";
import { descargarPdf } from "@/lib/pdf-cotizacion";
import s from "./imprimir.module.css";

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
