"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { asignarVendedor } from "@/lib/acciones-clientes";
import ui from "@/components/ui/ui.module.css";

export function AsignarVendedor({ clienteId, actual, usuarios }: {
  clienteId: string; actual: string | null; usuarios: { id: string; nombre: string }[];
}) {
  const router = useRouter();
  const [valor, setValor] = useState(actual ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className={ui.row} style={{ alignItems: "center", gap: 8 }}>
      <span className={ui.muted}>Vendedor:</span>
      <select className={ui.input} style={{ width: 220 }} value={valor} disabled={pending} aria-label="Vendedor del cliente"
        onChange={(e) => {
          const v = e.target.value; setValor(v); setError(null);
          start(async () => { const r = await asignarVendedor(clienteId, v); if (!r.ok) setError(r.error); else router.refresh(); });
        }}>
        <option value="">Sin vendedor</option>
        {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
      </select>
      {error && <span className={ui.hint} style={{ color: "var(--danger)" }}>{error}</span>}
    </div>
  );
}
