"use client";

import { Fragment, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertCircle, ChevronLeft, ChevronRight, Pencil, Plus, Search, Star, Tags, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Empty } from "@/components/ui/Empty";
import { Badge } from "@/components/ui/Badge";
import { guardarPrecio, eliminarPrecio, type PrecioInput } from "@/lib/acciones-precios";
import { fecha, money, num } from "@/lib/format";
import type { Opcion } from "@/lib/modulos";
import ui from "@/components/ui/ui.module.css";
import { useConfirmar } from "@/components/ui/Confirmar";

export type PrecioRow = {
  id: string;
  articulo_id: string;
  proveedor_id: string;
  precio_compra: number;
  precio_venta: number;
  precio_ciento: number | null;
  precio_millar: number | null;
  desde_ciento: number;
  desde_millar: number;
  /** Pedido mínimo del proveedor (lo trae el catálogo de Global) */
  pedido_minimo?: number | null;
  /** Precios por volumen (Global): precio unitario desde cierta cantidad */
  tramos?: { desde: number; precio: number }[];
  stock: number | null;
  stock_al: string | null;
  colores?: { color: string; stock: number }[];
  moneda: "PEN" | "USD";
  preferido: boolean;
  nombre: string; // proveedor o artículo, según el modo
  codigo?: string;
};

/**
 * modo "articulo": estamos en un artículo, se listan sus proveedores.
 * modo "proveedor": estamos en un proveedor, se listan los artículos que provee.
 */
export function PreciosProveedor({
  modo, fijoId, rows, opciones, editable = true,
}: { modo: "articulo" | "proveedor"; fijoId: string; rows: PrecioRow[]; opciones: Opcion[]; editable?: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState<PrecioInput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const otro = modo === "articulo" ? "Proveedor" : "Artículo";

  // Búsqueda y páginas: un proveedor puede tener cientos de artículos
  const POR_PAGINA = 20;
  const [buscar, setBuscar] = useState("");
  const [pagina, setPagina] = useState(1);
  const sinTildes = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean);
  const filtradas = palabras.length
    ? rows.filter((r) => {
        const t = sinTildes(`${r.codigo ?? ""} ${r.nombre} ${(r.colores ?? []).map((c) => c.color).join(" ")}`);
        return palabras.every((w) => t.includes(w));
      })
    : rows;
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR_PAGINA));
  const pag = Math.min(pagina, paginas);
  const visibles = filtradas.slice((pag - 1) * POR_PAGINA, pag * POR_PAGINA);

  const nuevo = () => {
    setError(null);
    setForm({
      id: null,
      articulo_id: modo === "articulo" ? fijoId : "",
      proveedor_id: modo === "proveedor" ? fijoId : "",
      precio_compra: 0,
      precio_venta: 0,
      precio_ciento: null,
      precio_millar: null,
      desde_ciento: 50,
      desde_millar: 500,
      moneda: "PEN",
      preferido: rows.length === 0,
    });
  };

  const guardar = () => {
    if (!form) return;
    start(async () => {
      const r = await guardarPrecio(form);
      if (!r.ok) return setError(r.error);
      setForm(null);
      router.refresh();
    });
  };

  const confirmar = useConfirmar();
  const borrar = async (id: string) => {
    if (!(await confirmar({
      titulo: "Quitar este precio",
      mensaje: "Se quitará el precio y el stock de este proveedor para el artículo.",
      aceptar: "Quitar", peligro: true,
    }))) return;
    start(async () => {
      const r = await eliminarPrecio(id);
      if (!r.ok) await confirmar({ titulo: "No se pudo quitar el precio", mensaje: r.error, soloAceptar: true });
      router.refresh();
    });
  };

  const margen = (c: number, v: number) => (c > 0 ? ((v - c) / c) * 100 : null);
  const setF = (k: keyof PrecioInput, v: unknown) => setForm((f) => (f ? { ...f, [k]: v } : f));

  return (
    <div className={ui.card}>
      <div className={ui.cardHead}>
        <span className={ui.cardTitle}>
          <Tags /> {modo === "articulo" ? "Proveedores y precios" : "Artículos que provee"}
        </span>
        {editable && <button className={`${ui.btn} ${ui.sm}`} onClick={nuevo}><Plus /> Agregar</button>}
      </div>
      {rows.length === 0 ? (
        <Empty>
          {modo === "articulo"
            ? "Agrega los proveedores que ofrecen este artículo y su precio de venta"
            : "Aún no se registran artículos para este proveedor"}
        </Empty>
      ) : (
        <>
        {rows.length > POR_PAGINA && (
          <div className={ui.cardBody} style={{ paddingBottom: 0 }}>
            <label className={ui.row} style={{ position: "relative" }}>
              <Search size={15} style={{ position: "absolute", left: 11, color: "var(--text-3)" }} />
              <input className={ui.input} style={{ paddingLeft: 34 }} value={buscar} placeholder={`Buscar ${otro.toLowerCase()} por código, nombre o color...`}
                onChange={(e) => { setBuscar(e.target.value); setPagina(1); }} />
            </label>
          </div>
        )}
        <div className={ui.tableWrap}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th>{otro}</th>
                <th className={ui.num}>Muestra</th>
                <th className={ui.num}>x Ciento</th>
                <th className={ui.num}>x Millar</th>
                <th className={ui.num}>Stock</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visibles.length === 0 && (
                <tr><td colSpan={6} className={ui.muted} style={{ textAlign: "center", padding: 24 }}>Ningún resultado para &quot;{buscar}&quot;</td></tr>
              )}
              {visibles.map((r) => {
                const m = margen(Number(r.precio_compra), Number(r.precio_venta));
                const href = modo === "articulo" ? `/proveedores/${r.proveedor_id}` : `/articulos/${r.articulo_id}`;
                return (
                  <Fragment key={r.id}>
                  <tr>
                    <td>
                      <div className={ui.row} style={{ gap: 8 }}>
                        <Link href={href} className={ui.strong}>
                          {r.codigo && <span className={`${ui.mono} ${ui.muted}`}>{r.codigo} · </span>}
                          {r.nombre}
                        </Link>
                        {r.preferido && <Badge tono="warn">Preferido</Badge>}
                      </div>
                    </td>
                    <td className={`${ui.num} ${ui.strong}`}>
                      {Number(r.precio_venta) > 0 ? money(r.precio_venta, r.moneda) : ""}
                      {m !== null && <div className={ui.muted} style={{ fontWeight: 400, fontSize: 12 }}>costo {money(r.precio_compra, r.moneda)}</div>}
                      {Number(r.pedido_minimo) > 1 && <div className={ui.muted} style={{ fontWeight: 400, fontSize: 12 }}>mín. {num(Number(r.pedido_minimo), 0)} unid.</div>}
                      {(r.tramos ?? []).length > 1 && (
                        <div className={ui.muted} style={{ fontWeight: 400, fontSize: 12, lineHeight: 1.5 }}>
                          {[...r.tramos!].sort((x, y) => x.desde - y.desde).map((tr) => (
                            <div key={tr.desde}>{num(tr.desde, 0)}+ · {money(tr.precio, r.moneda)}</div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className={ui.num}>
                      {Number(r.precio_ciento) > 0 && <>{money(r.precio_ciento, r.moneda)}<div className={ui.muted} style={{ fontSize: 12 }}>desde {r.desde_ciento}</div></>}
                    </td>
                    <td className={ui.num}>
                      {Number(r.precio_millar) > 0 && <>{money(r.precio_millar, r.moneda)}<div className={ui.muted} style={{ fontSize: 12 }}>desde {r.desde_millar}</div></>}
                    </td>
                    <td className={ui.num}>
                      {r.stock != null && (
                        <>
                          <strong>{num(r.stock, 0)}</strong>
                          {r.stock_al && <div className={ui.muted} style={{ fontSize: 12 }}>al {fecha(r.stock_al.slice(0, 10))}</div>}
                        </>
                      )}
                    </td>
                    <td className={ui.num}>
                      {editable && <>
                      <button className={`${ui.btn} ${ui.ghost} ${ui.icon}`} title="Editar"
                        onClick={() => { setError(null); setForm({ id: r.id, articulo_id: r.articulo_id, proveedor_id: r.proveedor_id, precio_compra: Number(r.precio_compra), precio_venta: Number(r.precio_venta), precio_ciento: r.precio_ciento == null ? null : Number(r.precio_ciento), precio_millar: r.precio_millar == null ? null : Number(r.precio_millar), desde_ciento: r.desde_ciento ?? 50, desde_millar: r.desde_millar ?? 500, moneda: r.moneda, preferido: r.preferido }); }}>
                        <Pencil />
                      </button>
                      <button className={`${ui.btn} ${ui.ghost} ${ui.icon}`} title="Quitar" onClick={() => borrar(r.id)} disabled={pending}>
                        <Trash2 />
                      </button>
                      </>}
                    </td>
                  </tr>
                  {r.colores && r.colores.length > 0 && (
                    <tr>
                      <td colSpan={6} style={{ paddingTop: 0 }}>
                        <div className={ui.row} style={{ flexWrap: "wrap", gap: 5 }}>
                          {r.colores.map((c) => (
                            <span key={c.color} className={`${ui.badge} ${Number(c.stock) > 0 ? ui.b_muted : ui.b_danger}`} style={{ fontWeight: 400 }}>
                              {c.color} · {num(c.stock, 0)}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {filtradas.length > POR_PAGINA && (
          <div className={ui.pager}>
            <span>
              {num((pag - 1) * POR_PAGINA + 1, 0)} a {num(Math.min(pag * POR_PAGINA, filtradas.length), 0)} de {num(filtradas.length, 0)}
              {palabras.length ? ` (de ${num(rows.length, 0)})` : ""}
            </span>
            <div className={ui.row}>
              <button className={`${ui.btn} ${ui.sm}`} disabled={pag <= 1} onClick={() => setPagina(pag - 1)}><ChevronLeft /> Anterior</button>
              <span>Página {pag} de {num(paginas, 0)}</span>
              <button className={`${ui.btn} ${ui.sm}`} disabled={pag >= paginas} onClick={() => setPagina(pag + 1)}>Siguiente <ChevronRight /></button>
            </div>
          </div>
        )}
        {filtradas.length <= POR_PAGINA && rows.length > POR_PAGINA && (
          <div className={ui.pager}><span>{num(filtradas.length, 0)} de {num(rows.length, 0)}</span></div>
        )}
        </>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? "Editar precio" : "Agregar precio"}
        width={520}
        footer={
          <>
            <button className={ui.btn} onClick={() => setForm(null)}>Cancelar</button>
            <button className={`${ui.btn} ${ui.primary}`} onClick={guardar} disabled={pending}>
              {pending ? "Guardando..." : "Guardar"}
            </button>
          </>
        }
      >
        {form && (
          <div className={ui.stack}>
            {error && <div className={ui.alert}><AlertCircle /> {error}</div>}
            <div className={ui.grid}>
              <label className={`${ui.field} ${ui.span12}`}>
                <span className={`${ui.label} ${ui.req}`}>{otro}</span>
                <select
                  className={ui.input}
                  value={modo === "articulo" ? form.proveedor_id : form.articulo_id}
                  disabled={!!form.id}
                  onChange={(e) => setF(modo === "articulo" ? "proveedor_id" : "articulo_id", e.target.value)}
                >
                  <option value="">Selecciona...</option>
                  {opciones.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              <label className={`${ui.field} ${ui.span4}`}>
                <span className={ui.label}>Moneda</span>
                <select className={ui.input} value={form.moneda} onChange={(e) => setF("moneda", e.target.value)}>
                  <option value="PEN">Soles (S/)</option>
                  <option value="USD">Dólares (US$)</option>
                </select>
              </label>
              <label className={`${ui.field} ${ui.span4}`}>
                <span className={ui.label}>Costo unit. (opcional)</span>
                <input className={ui.input} type="number" step="0.0001" min="0" value={form.precio_compra}
                  onChange={(e) => setF("precio_compra", Number(e.target.value))} />
              </label>
              <label className={`${ui.field} ${ui.span4}`}>
                <span className={ui.label}>Precio muestra (unit.)</span>
                <input className={ui.input} type="number" step="0.0001" min="0" value={form.precio_venta}
                  onChange={(e) => setF("precio_venta", Number(e.target.value))} />
              </label>
              <label className={`${ui.field} ${ui.span4}`}>
                <span className={ui.label}>Precio x ciento</span>
                <input className={ui.input} type="number" step="0.01" min="0" value={form.precio_ciento ?? ""}
                  onChange={(e) => setF("precio_ciento", e.target.value ? Number(e.target.value) : null)} />
              </label>
              <label className={`${ui.field} ${ui.span4}`}>
                <span className={ui.label}>Desde (unid.)</span>
                <input className={ui.input} type="number" min="1" value={form.desde_ciento}
                  onChange={(e) => setF("desde_ciento", Number(e.target.value))} />
              </label>
              <label className={`${ui.field} ${ui.span4}`}>
                <span className={ui.label}>Precio x millar</span>
                <input className={ui.input} type="number" step="0.01" min="0" value={form.precio_millar ?? ""}
                  onChange={(e) => setF("precio_millar", e.target.value ? Number(e.target.value) : null)} />
              </label>
              <label className={`${ui.field} ${ui.span4}`}>
                <span className={ui.label}>Desde (unid.)</span>
                <input className={ui.input} type="number" min="1" value={form.desde_millar}
                  onChange={(e) => setF("desde_millar", Number(e.target.value))} />
              </label>
              <p className={`${ui.span12} ${ui.hint}`}>
                Precios sin IGV. El de ciento es por 100 unidades y el de millar por 1000; la cotización usa el que corresponda a la cantidad.
              </p>
              <div className={ui.span12}>
                <label className={ui.check}>
                  <input type="checkbox" checked={form.preferido} onChange={(e) => setF("preferido", e.target.checked)} />
                  <Star size={14} /> Proveedor preferido (se sugiere primero al cotizar)
                </label>
              </div>
              {form.precio_compra > 0 && (
                <div className={`${ui.span12} ${ui.hint}`}>
                  Margen: {num(margen(form.precio_compra, form.precio_venta) ?? 0, 1)}%
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
