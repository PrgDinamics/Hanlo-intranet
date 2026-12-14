"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertCircle, AlertTriangle, CheckCircle2, FileCode2, Plus, ScanSearch, Upload } from "lucide-react";
import { analizarGlobal, importarGlobal, type AnalisisGlobal } from "@/lib/acciones-importar";
import { armarDatosGlobal, puntajeCatalogo, tipoXmlGlobal, type TipoXmlGlobal } from "@/lib/global-xml";
import { Combobox, type ComboOpcion } from "@/components/ui/Combobox";
import { Modal } from "@/components/ui/Modal";
import { RegistroForm } from "@/components/crud/RegistroForm";
import { num } from "@/lib/format";
import ui from "@/components/ui/ui.module.css";
import s from "./importar.module.css";

const NOMBRE: Record<TipoXmlGlobal, string> = { catalogo: "Catálogo", stock: "Stock", precios: "Precios" };
const MAX_XML = 60 * 1024 * 1024;

export function CatalogoGlobal({ proveedores, consulta }: { proveedores: ComboOpcion[]; consulta: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [proveedor, setProveedor] = useState(() => proveedores.find((p) => /global/i.test(p.label))?.value ?? "");
  const [archivos, setArchivos] = useState<{ nombre: string; tipo: TipoXmlGlobal | null; usado: boolean }[]>([]);
  const [ruta, setRuta] = useState<string | null>(null);
  const [analisis, setAnalisis] = useState<AnalisisGlobal | null>(null);
  const [resultado, setResultado] = useState<{ ok: true; log: string[] } | { ok: false; error: string } | null>(null);
  const [ceroSiNoEsta, setCeroSiNoEsta] = useState(true);
  const [nuevoProv, setNuevoProv] = useState(false);
  const [arrastrando, setArrastrando] = useState(false);
  const [fase, setFase] = useState("");
  const [pending, start] = useTransition();

  const elegir = (lista: FileList | null | undefined) => {
    const fs = [...(lista ?? [])];
    if (!fs.length) return;
    setResultado(null); setAnalisis(null); setRuta(null); setArchivos([]);
    start(async () => {
      try {
        if (fs.some((f) => !/\.xml$/i.test(f.name))) return setAnalisis({ ok: false, error: "Elige solo los archivos .xml de Global" });
        if (fs.some((f) => f.size > MAX_XML)) return setAnalisis({ ok: false, error: "Uno de los archivos pesa demasiado para ser un XML de Global" });
        setFase("Leyendo los archivos...");
        const leidos = await Promise.all(fs.map(async (f) => {
          const t = await f.text();
          return { nombre: f.name, texto: t, tipo: tipoXmlGlobal(t) };
        }));
        const catalogos = leidos.filter((x) => x.tipo === "catalogo").sort((a, b) => puntajeCatalogo(b.texto) - puntajeCatalogo(a.texto));
        const catalogo = catalogos[0];
        const stock = leidos.find((x) => x.tipo === "stock");
        const precios = leidos.find((x) => x.tipo === "precios");
        const usados = new Set([catalogo, stock, precios].filter(Boolean));
        setArchivos(leidos.map((x) => ({ nombre: x.nombre, tipo: x.tipo, usado: usados.has(x) })));
        if (!catalogo) return setAnalisis({ ok: false, error: "Falta el archivo del catálogo (globalcatalog2.xml)" });
        setFase("Juntando catálogo, stock y precios...");
        const datos = armarDatosGlobal({ catalogo: catalogo.texto, stock: stock?.texto, precios: precios?.texto });
        const cuerpo = new Blob([JSON.stringify(datos)], { type: "application/json" });
        setFase(`Subiendo (${(cuerpo.size / 1024 / 1024).toFixed(1)} MB)...`);
        const { createClient } = await import("@/lib/supabase/client");
        const nombre = `${crypto.randomUUID()}.json`;
        const { error } = await createClient().storage.from("importaciones").upload(nombre, await cuerpo.arrayBuffer(), { contentType: "application/json" });
        if (error) return setAnalisis({ ok: false, error: "No se pudo subir el catálogo: " + error.message });
        setRuta(nombre);
        setFase("Revisando qué artículos ya existen...");
        setAnalisis(await analizarGlobal(nombre));
      } catch {
        setAnalisis({ ok: false, error: "No se pudieron leer los archivos. ¿Son los XML que envía Global?" });
      } finally {
        setFase("");
      }
    });
  };

  const importar = () => {
    if (!ruta) return;
    start(async () => {
      setFase("Importando artículos, precios y stock. Puede tardar unos minutos...");
      setResultado(await importarGlobal(ruta, proveedor, ceroSiNoEsta));
      setFase("");
      router.refresh();
    });
  };

  const ok = analisis?.ok ? analisis : null;
  const faltan = (["catalogo", "stock", "precios"] as TipoXmlGlobal[]).filter((t) => archivos.length && !archivos.some((a) => a.tipo === t));

  return (
    <div className={ui.stack}>
      <p className={ui.muted}>
        Sube juntos los archivos XML que envía Global Promo Items: el catálogo (globalcatalog2.xml), el stock (globalstock.xml) y los
        precios (globalprices.xml). Se cargan con el código GP + la referencia de Global, la foto de Global, el stock disponible por color
        y todos los precios aéreos por cantidad (500, 1000, 2000...). La cotización usa el del tramo que corresponde a la cantidad, y el
        primer tramo es el pedido mínimo: debajo de él se usa el precio de showroom (primer tramo + 25%, compra mínima S/ 200). Los precios de Global no incluyen IGV, así que se guardan tal cual. Al volver a importar se
        actualizan precios y stock sin duplicar artículos.
      </p>

      <div className={s.listaTop}>
        <div className={ui.field} style={{ flex: 1 }}>
          <span className={`${ui.label} ${ui.req}`}>Proveedor</span>
          <div className={ui.row}>
            <div style={{ flex: 1 }}>
              <Combobox options={proveedores} value={proveedor} onChange={setProveedor} placeholder="Buscar Global Promo Items..." />
            </div>
            <button className={ui.btn} onClick={() => setNuevoProv(true)} type="button"><Plus /> Nuevo</button>
          </div>
        </div>
        <label className={ui.check} style={{ alignSelf: "flex-end", paddingBottom: 8 }}>
          <input type="checkbox" checked={ceroSiNoEsta} onChange={(e) => setCeroSiNoEsta(e.target.checked)} />
          Lo que ya no aparece en el catálogo queda con stock 0
        </label>
      </div>

      <div
        className={`${s.drop} ${arrastrando ? s.dropOn : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setArrastrando(true); }}
        onDragLeave={() => setArrastrando(false)}
        onDrop={(e) => { e.preventDefault(); setArrastrando(false); elegir(e.dataTransfer.files); }}
        role="button"
        tabIndex={0}
      >
        <FileCode2 />
        <strong>{archivos.length ? `${archivos.length} archivo(s) XML` : "Arrastra aquí los XML de Global"}</strong>
        <span>{fase || (archivos.length ? "Haz clic o arrastra otros para reemplazarlos" : "o haz clic para elegirlos (puedes marcar varios a la vez)")}</span>
        <input ref={input} type="file" accept=".xml" multiple hidden onChange={(e) => { elegir(e.target.files); e.target.value = ""; }} />
      </div>

      {archivos.length > 0 && (
        <ul className={s.log}>
          {archivos.map((a) => (
            <li key={a.nombre}>
              {a.usado ? <CheckCircle2 /> : <AlertTriangle style={{ color: "var(--warn)" }} />} {a.nombre}:{" "}
              {a.tipo ? (a.usado ? NOMBRE[a.tipo] : `${NOMBRE[a.tipo]} repetido, no se usa`) : "no es un XML de Global, se ignora"}
            </li>
          ))}
        </ul>
      )}
      {faltan.length > 0 && faltan[0] !== "catalogo" && (
        <div className={ui.alert}><AlertTriangle /> Falta el archivo de {faltan.map((t) => NOMBRE[t].toLowerCase()).join(" y ")}: esos datos no se actualizarán.</div>
      )}

      {analisis && !analisis.ok && <div className={ui.alert}><AlertCircle /> {analisis.error}</div>}

      {ok && !resultado?.ok && (
        <div className={ui.card}>
          <div className={ui.cardHead}>
            <span className={ui.cardTitle}>
              <ScanSearch /> Vista previa
              <span className={ui.muted} style={{ fontWeight: 400 }}>
                · {num(ok.productos, 0)} productos · {num(ok.nuevos, 0)} nuevos · {num(ok.existentes, 0)} ya existen · {num(ok.conStock, 0)} con stock
              </span>
            </span>
            <button className={`${ui.btn} ${ui.primary}`} onClick={importar} disabled={pending || !proveedor}
              title={!proveedor ? "Elige primero el proveedor" : ""}>
              <Upload /> {pending ? "Importando..." : "Importar catálogo"}
            </button>
          </div>
          <div className={ui.cardBody}>
            {!proveedor && <div className={ui.alert} style={{ marginBottom: 10 }}><AlertCircle /> Elige arriba el proveedor (o créalo con Nuevo) para poder importar.</div>}
            <p className={ui.hint}>
              {ok.fechaPrecios ? <>Precios del <strong>{ok.fechaPrecios}</strong></> : "El archivo de precios no trae fecha"}
              {" "}· {num(ok.conPrecio, 0)} productos con precio · {num(ok.sinFoto, 0)} sin foto · stock disponible {num(ok.stockTotal, 0)}
            </p>
            {ok.diasPrecios !== null && ok.diasPrecios > 60 && (
              <div className={ui.alert} style={{ marginTop: 8 }}>
                <AlertTriangle /> Esta lista de precios no es reciente. Si Global tiene una más nueva, conviene pedirla antes de importar.
              </div>
            )}
            {ok.ejemplo && (
              <p className={ui.hint}>
                Ejemplo: {ok.ejemplo.codigo} {ok.ejemplo.descripcion} · costo <strong>S/ {num(ok.ejemplo.precio, 2)}</strong> sin IGV
                en su primer tramo
              </p>
            )}
          </div>
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead>
                <tr><th>Línea (categoría de Global)</th><th className={ui.num}>Productos</th><th className={ui.num}>Colores</th><th className={ui.num}>Fotos</th></tr>
              </thead>
              <tbody>
                {ok.hojas.map((h) => (
                  <tr key={h.nombre}>
                    <td className={ui.strong}>{h.linea}</td>
                    <td className={ui.num}>{num(h.productos, 0)}</td>
                    <td className={ui.num}>{num(h.colores, 0)}</td>
                    <td className={ui.num}>{num(h.fotos, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ok.avisos.length > 0 && (
            <div className={s.errores}>
              <div className={s.errHead}><AlertTriangle /> {ok.avisos.length} aviso(s)</div>
              <ul>{ok.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
            </div>
          )}
        </div>
      )}

      {resultado && !resultado.ok && <div className={ui.alert}><AlertCircle /> {resultado.error}</div>}
      {resultado?.ok && (
        <div className={ui.card}>
          <div className={ui.cardHead}>
            <span className={ui.cardTitle}><CheckCircle2 style={{ color: "var(--ok)" }} /> Catálogo importado</span>
          </div>
          <div className={ui.cardBody}>
            <ul className={s.log}>
              {resultado.log.map((l) => (
                <li key={l}>
                  <CheckCircle2 /> {l}
                  {/^[1-9][\d,]* artículo\(s\) nuevos/.test(l) && (
                    <> · <Link href="/articulos?nuevo=si" style={{ color: "var(--brand-ink)", fontWeight: 600 }}>Ver los nuevos</Link></>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <Modal open={nuevoProv} onClose={() => setNuevoProv(false)} title="Nuevo proveedor">
        {nuevoProv && (
          <RegistroForm
            modKey="proveedores"
            refs={{}}
            consulta={consulta}
            compact
            onCancel={() => setNuevoProv(false)}
            onSaved={(id) => { setNuevoProv(false); setProveedor(id); router.refresh(); }}
          />
        )}
      </Modal>
    </div>
  );
}
