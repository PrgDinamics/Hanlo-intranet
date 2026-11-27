"use client";

import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import ui from "./ui.module.css";
import m from "./MenuMas.module.css";

export type OpcionMenu = { label: string; icon: React.ElementType; onClick: () => void; peligro?: boolean; disabled?: boolean; title?: string };

/** Botón "Más" con un menú desplegable para las acciones menos usadas */
export function MenuMas({ opciones, label = "Más", sm }: { opciones: OpcionMenu[]; label?: string; sm?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const caja = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => { if (!caja.current?.contains(e.target as Node)) setAbierto(false); };
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(false); };
    document.addEventListener("mousedown", fuera);
    document.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("mousedown", fuera); document.removeEventListener("keydown", tecla); };
  }, [abierto]);
  if (!opciones.length) return null;
  return (
    <div className={m.caja} ref={caja}>
      <button type="button" className={`${ui.btn} ${sm ? ui.sm : ""}`} aria-haspopup="menu" aria-expanded={abierto} onClick={() => setAbierto((v) => !v)}>
        <MoreHorizontal /> {label}
      </button>
      {abierto && (
        <div className={m.menu} role="menu">
          {opciones.map((o) => {
            const Icon = o.icon;
            return (
              <button key={o.label} type="button" role="menuitem" disabled={o.disabled} title={o.title}
                className={`${m.item} ${o.peligro ? m.peligro : ""}`}
                onClick={() => { setAbierto(false); o.onClick(); }}>
                <Icon /> {o.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
