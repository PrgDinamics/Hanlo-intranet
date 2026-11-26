"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { aprobarArticulo } from "@/lib/acciones-articulo-rapido";
import ui from "@/components/ui/ui.module.css";

/** Aviso de artículo creado desde una cotización; quien edita artículos lo aprueba para la web */
export function AprobarArticulo({ id, creador, editable }: { id: string; creador: string | null; editable: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className={ui.alert} style={{ marginBottom: 14, background: "var(--warn-soft)", color: "var(--warn)", alignItems: "center" }}>
      <AlertTriangle />
      <span style={{ flex: 1 }}>
        Creado {creador ? `por ${creador} ` : ""}desde una cotización. Ya se puede cotizar, pero no sale en la web hasta que se apruebe.
        {editable && " Revisa sus datos, precio y foto, y apruébalo."}
        {error && <strong> {error}</strong>}
      </span>
      {editable && (
        <button className={`${ui.btn} ${ui.primary} ${ui.sm}`} disabled={pending}
          onClick={() => start(async () => {
            const r = await aprobarArticulo(id);
            if (!r.ok) setError(r.error); else router.refresh();
          })}>
          <CheckCircle2 /> {pending ? "Aprobando..." : "Aprobar"}
        </button>
      )}
    </div>
  );
}
