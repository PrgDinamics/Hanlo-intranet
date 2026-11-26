"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { AlertCircle, ImagePlus, PackagePlus, Plus, Search, X } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Combobox } from "@/components/ui/Combobox";
import { crearArticuloRapido, opcionesArticuloRapido, type OpcionesArticuloRapido } from "@/lib/acciones-articulo-rapido";
import { buscarCatalogo } from "@/lib/acciones-catalogo";
import { consultarDocumento } from "@/lib/acciones-externas";
import { UNIDADES } from "@/lib/modulos";
import { money } from "@/lib/format";
import type { ArticuloCat } from "./datos";
import ui from "@/components/ui/ui.module.css";

type Inicial = { descripcion: string; detalle: string; unidad: string; color: string };

/**
 * Crear artículo desde un ítem libre: queda en el catálogo con su proveedor y precio,
 * y el ítem pasa a ser de catálogo. El código lo pone el sistema (HL0001...).
 */
export function CrearArticulo({
  inicial, onClose, onListo,
}: {
  inicial: Inicial;
  onClose: () => void;
  /** El artículo creado (o uno existente que eligieron para no duplicar) */
  onListo: (a: ArticuloCat, aviso?: string | null) => void;
}) {
  const [op, setOp] = useState<OpcionesArticuloRapido | null>(null);
  const [f, setF] = useState({
    descripcion: inicial.descripcion, detalle: inicial.detalle, unidad: inicial.unidad || "Unidad", empaque: "",
    codigo_proveedor: "", linea_id: "", linea_nueva: "", proveedor_id: "", ruc: "", razon_social: "",
    moneda: "PEN", precio_venta: "", precio_ciento: "", desde_ciento: "50", precio_millar: "", desde_millar: "500",
    color: inicial.color, stock: "",
  });
  const [nuevaLinea, setNuevaLinea] = useState(false);
  const [nuevoProv, setNuevoProv] = useState(false);
  const [incluyeIgv, setIncluyeIgv] = useState(false);
  const [foto, setFoto] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parecidos, setParecidos] = useState<ArticuloCat[]>([]);
  const [sunat, setSunat] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const inputFoto = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => { opcionesArticuloRapido().then(setOp); }, []);

  // Artículos con nombre parecido, para no duplicar
  useEffect(() => {
    const q = f.descripcion.trim();
    let vivo = true;
    const h = setTimeout(() => {
      if (q.length < 4) return setParecidos([]);
      buscarCatalogo(q).then((r) => vivo && setParecidos(r.slice(0, 4)));
    }, 400);
    return () => { vivo = false; clearTimeout(h); };
  }, [f.descripcion]);

  const buscarRuc = () => start(async () => {
    setSunat(null);
    const r = await consultarDocumento("RUC", f.ruc);
    if (r.ok) set("razon_social", r.datos.nombre);
    else setSunat(r.error);
  });

  const guardar = () => {
    setError(null);
    const fd = new FormData();
    for (const [k, v] of Object.entries(f)) fd.set(k, v);
    if (nuevaLinea) fd.set("linea_id", ""); else fd.set("linea_nueva", "");
    if (nuevoProv) fd.set("proveedor_id", ""); else { fd.set("ruc", ""); fd.set("razon_social", ""); }
    fd.set("incluye_igv", incluyeIgv ? "si" : "no");
    if (foto) fd.set("foto", foto);
    start(async () => {
      const r = await crearArticuloRapido(fd);
      if (!r.ok) return setError(r.error);
      onListo(r.articulo, r.aviso);
    });
  };

  const field = (label: string, k: keyof typeof f, extra: { span?: number; req?: boolean; placeholder?: string; tipo?: string; max?: number } = {}) => (
    <label className={`${ui.field} ${ui[`span${extra.span ?? 6}`]}`}>
      <span className={`${ui.label} ${extra.req ? ui.req : ""}`}>{label}</span>
      <input className={ui.input} value={f[k]} onChange={(e) => set(k, e.target.value)} placeholder={extra.placeholder}
        inputMode={extra.tipo === "num" ? "decimal" : undefined} maxLength={extra.max} />
    </label>
  );

  return (
    <Modal open onClose={onClose} title="Crear artículo en el catálogo" width={760}
      footer={
        <>
          <button className={ui.btn} onClick={onClose} type="button">Cancelar</button>
          <button className={`${ui.btn} ${ui.primary}`} onClick={guardar} disabled={pending || !op} type="button">
            <PackagePlus /> {pending ? "Creando..." : "Crear y usar en la cotización"}
          </button>
        </>
      }>
      <div className={ui.stack}>
        <p className={ui.hint}>
          El código lo pone el sistema. Queda en el catálogo con este proveedor y precio, y el Administrador lo revisa antes de publicarlo en la web.
        </p>

        {parecidos.length > 0 && (
          <div className={ui.alert} style={{ background: "var(--warn-soft)", color: "var(--warn)", display: "block" }}>
            <strong><Search style={{ width: 14, height: 14, verticalAlign: -2 }} /> Ya hay artículos parecidos. Si es uno de estos, úsalo:</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {parecidos.map((a) => (
                <li key={a.id} style={{ marginTop: 4 }}>
                  <span className={ui.mono}>{a.codigo}</span> {a.descripcion}
                  {a.precios[0] ? ` · ${a.precios[0].proveedor} · ${money(a.precios[0].precio_venta, a.precios[0].moneda)}` : ""}
                  {" "}<button type="button" className={`${ui.btn} ${ui.sm}`} onClick={() => onListo(a)}>Usar este</button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={ui.grid}>
          {field("Descripción", "descripcion", { span: 12, req: true, max: 300 })}
          <label className={`${ui.field} ${ui.span12}`}>
            <span className={ui.label}>Detalle / características</span>
            <textarea className={ui.input} rows={2} value={f.detalle} onChange={(e) => set("detalle", e.target.value)} maxLength={3000} />
          </label>

          <div className={`${ui.field} ${ui.span6}`}>
            <span className={`${ui.label} ${ui.req}`}>Línea</span>
            {nuevaLinea ? (
              <div className={ui.row}>
                <input className={ui.input} style={{ flex: 1 }} value={f.linea_nueva} maxLength={80} autoFocus
                  onChange={(e) => set("linea_nueva", e.target.value.toUpperCase())} placeholder="Nombre de la línea nueva" />
                <button type="button" className={ui.btn} onClick={() => setNuevaLinea(false)} title="Elegir una existente"><X /></button>
              </div>
            ) : (
              <div className={ui.row}>
                <div style={{ flex: 1 }}>
                  <Combobox options={(op?.lineas ?? []).map((l) => ({ value: l.id, label: l.nombre }))} value={f.linea_id}
                    onChange={(v) => set("linea_id", v)} placeholder="Buscar línea..." />
                </div>
                <button type="button" className={ui.btn} onClick={() => setNuevaLinea(true)}><Plus /> Nueva</button>
              </div>
            )}
          </div>
          <label className={`${ui.field} ${ui.span3}`}>
            <span className={ui.label}>Unidad</span>
            <input className={ui.input} list="unidades-rapido" value={f.unidad} onChange={(e) => set("unidad", e.target.value)} maxLength={20} />
            <datalist id="unidades-rapido">{UNIDADES.map((u) => <option key={u} value={u} />)}</datalist>
          </label>
          {field("Empaque", "empaque", { span: 3, placeholder: "Ej. 100 UNID X CAJA", max: 60 })}

          <div className={`${ui.field} ${ui.span8}`}>
            <span className={`${ui.label} ${ui.req}`}>Proveedor</span>
            {nuevoProv ? (
              <div className={ui.row}>
                <input className={ui.input} style={{ width: 130 }} value={f.ruc} inputMode="numeric" maxLength={11} autoFocus
                  onChange={(e) => set("ruc", e.target.value.replace(/\D/g, ""))} placeholder="RUC" />
                {op?.consulta && (
                  <button type="button" className={ui.btn} onClick={buscarRuc} disabled={f.ruc.length !== 11 || pending} title="Buscar en SUNAT"><Search /></button>
                )}
                <input className={ui.input} style={{ flex: 1 }} value={f.razon_social} maxLength={200}
                  onChange={(e) => set("razon_social", e.target.value.toUpperCase())} placeholder="Razón social" />
                <button type="button" className={ui.btn} onClick={() => setNuevoProv(false)} title="Elegir uno existente"><X /></button>
              </div>
            ) : (
              <div className={ui.row}>
                <div style={{ flex: 1 }}>
                  <Combobox options={(op?.proveedores ?? []).map((p) => ({ value: p.id, label: p.razon_social, sub: p.ruc }))}
                    value={f.proveedor_id} onChange={(v) => set("proveedor_id", v)} placeholder="Buscar proveedor por nombre o RUC..." />
                </div>
                <button type="button" className={ui.btn} onClick={() => setNuevoProv(true)}><Plus /> Nuevo</button>
              </div>
            )}
            {sunat && <span className={ui.hint} style={{ color: "var(--danger)" }}>{sunat}</span>}
          </div>
          {field("Código del proveedor", "codigo_proveedor", { span: 4, placeholder: "El que usa su página o lista", max: 40 })}

          <label className={`${ui.field} ${ui.span3}`}>
            <span className={ui.label}>Moneda del proveedor</span>
            <select className={ui.input} value={f.moneda} onChange={(e) => set("moneda", e.target.value)}>
              <option value="PEN">Soles (S/)</option>
              <option value="USD">Dólares (US$)</option>
            </select>
          </label>
          {field("Precio unitario (muestra)", "precio_venta", { span: 3, req: true, tipo: "num" })}
          {field("Precio x ciento (100 unid.)", "precio_ciento", { span: 3, tipo: "num" })}
          {field("Ciento desde", "desde_ciento", { span: 3, tipo: "num" })}
          <div className={ui.span3} />
          <label className={`${ui.check} ${ui.span3}`} style={{ alignSelf: "center" }}>
            <input type="checkbox" checked={incluyeIgv} onChange={(e) => setIncluyeIgv(e.target.checked)} />
            Los precios incluyen IGV
          </label>
          {field("Precio x millar (1000 unid.)", "precio_millar", { span: 3, tipo: "num" })}
          {field("Millar desde", "desde_millar", { span: 3, tipo: "num" })}

          {field("Color", "color", { span: 4, max: 40 })}
          {field("Stock del proveedor", "stock", { span: 4, tipo: "num" })}
          <div className={`${ui.field} ${ui.span4}`}>
            <span className={ui.label}>Foto</span>
            <div className={ui.row}>
              <button type="button" className={ui.btn} onClick={() => inputFoto.current?.click()}><ImagePlus /> {foto ? "Cambiar" : "Elegir"}</button>
              {foto && <span className={ui.hint} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 120 }}>{foto.name}</span>}
            </div>
            <input ref={inputFoto} type="file" accept="image/jpeg,image/png,image/webp" hidden
              onChange={(e) => { const x = e.target.files?.[0]; if (x && x.size > 3 * 1024 * 1024) setError("La foto pesa más de 3 MB"); else setFoto(x ?? null); e.target.value = ""; }} />
          </div>
        </div>
        {incluyeIgv && <p className={ui.hint}>Los precios se guardan sin IGV, porque el IGV se suma en la cotización.</p>}
        {error && <div className={ui.alert}><AlertCircle /> {error}</div>}
      </div>
    </Modal>
  );
}
