"use client";

import { useEffect, useState } from "react";
import type { Modificador, Producto } from "@hangar421/shared";
import { apiFetch } from "@/lib/api";
import { OpcionesInsumo } from "@/components/PanelPreparaciones";
import { LecheDeBebida } from "@/components/LecheDeBebida";

/**
 * Receta de un producto (ERP → 📖 Recetario): lo que descuenta del inventario cada venta, los
 * gramos de leche de las bebidas y lo que consume cada opción de sus modificadores. Se puede
 * partir de la receta de otro producto («Copiar de…»).
 *
 * Lo que consume una opción (Tipo de leche → Avena) se edita AQUÍ solo para este producto: antes
 * cambiaba la receta general de la opción y con ella todos los productos que la usan (reporte de
 * Antonio). Mientras un producto no tenga receta propia de una opción, usa la general.
 */

interface Insumo { id: string; nombre: string; unidadMedida: string; esPreparacion?: boolean; costoUnitario?: string | number }
interface RecetaItemDto { id: string; insumoId: string; cantidad: string; insumo: { nombre: string; unidadMedida: string; costoUnitario?: string | number } }
/** Receta de UNA opción de modificador: lo que consume cuando el cliente elige esa opción. */
interface RecetaOpcionDto {
  opcionId: string;
  opcion: string;
  activo: boolean;
  modificadorId: string;
  modificador: string;
  /** true: este producto tiene su propia receta para la opción (no la general). */
  propia?: boolean;
  /** Lo que se descuenta EN ESTE producto al elegir la opción. */
  receta: { insumoId: string; nombre: string; unidadMedida: string; cantidad: number }[];
  recetaGeneral?: { insumoId: string; nombre: string; unidadMedida: string; cantidad: number }[];
}

const dinero = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function PanelReceta({ empresaId, producto, productos, insumos, onCerrar, onCambio }: {
  empresaId: string;
  producto: Producto;
  /** Para «Copiar la receta de…». */
  productos: Producto[];
  insumos: Insumo[];
  onCerrar: () => void;
  /** Se llama tras cualquier cambio (para refrescar la lista) y con el producto si cambió su leche. */
  onCambio: (p?: Producto) => void;
}) {
  const [receta, setReceta] = useState<RecetaItemDto[]>([]);
  const [recetaOpciones, setRecetaOpciones] = useState<RecetaOpcionDto[]>([]);
  const [nuevoPorOpcion, setNuevoPorOpcion] = useState<Record<string, { insumoId: string; cantidad: string }>>({});
  const [nuevoItem, setNuevoItem] = useState({ insumoId: "", cantidad: "" });
  const [copiando, setCopiando] = useState(false);
  const [copiarDe, setCopiarDe] = useState("");
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [modificadores, setModificadores] = useState<Modificador[]>([]);
  const [modsDelProducto, setModsDelProducto] = useState<string[]>([]);
  const [guardandoMods, setGuardandoMods] = useState(false);
  const [verMods, setVerMods] = useState(false);

  async function recargar() {
    const [items, opciones] = await Promise.all([
      apiFetch<RecetaItemDto[]>(`/inventario/productos/${producto.id}/receta`),
      apiFetch<RecetaOpcionDto[]>(`/inventario/productos/${producto.id}/receta-modificadores`).catch(() => [] as RecetaOpcionDto[]),
    ]);
    setReceta(items);
    setRecetaOpciones(opciones);
  }

  useEffect(() => {
    if (!empresaId) return;
    apiFetch<Modificador[]>(`/catalogo/modificadores?empresaId=${empresaId}`).then(setModificadores).catch(() => undefined);
  }, [empresaId]);

  useEffect(() => {
    setMensaje(null);
    setCopiarDe("");
    setVerMods(false);
    setModsDelProducto(producto.modificadores?.map((m) => m.id) ?? []);
    recargar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [producto.id]);

  async function agregarItemReceta() {
    if (!nuevoItem.insumoId || !(Number(nuevoItem.cantidad) > 0)) return;
    await apiFetch(`/inventario/productos/${producto.id}/receta`, {
      method: "POST",
      body: JSON.stringify({ items: [{ insumoId: nuevoItem.insumoId, cantidad: Number(nuevoItem.cantidad) }] }),
    });
    setNuevoItem({ insumoId: "", cantidad: "" });
    await recargar();
    onCambio();
  }

  async function quitarItemReceta(id: string) {
    await apiFetch(`/inventario/receta/${id}`, { method: "DELETE" });
    setReceta((r) => r.filter((x) => x.id !== id));
    onCambio();
  }

  /** Copia los insumos de otro producto (se suman a los que ya tenga; los repetidos toman la cantidad copiada). */
  async function copiar() {
    if (!copiarDe) return;
    setCopiando(true);
    try {
      const origen = await apiFetch<RecetaItemDto[]>(`/inventario/productos/${copiarDe}/receta`);
      if (origen.length === 0) { setMensaje("Ese producto no tiene receta para copiar."); return; }
      await apiFetch(`/inventario/productos/${producto.id}/receta`, {
        method: "POST",
        body: JSON.stringify({ items: origen.map((i) => ({ insumoId: i.insumoId, cantidad: Number(i.cantidad) })) }),
      });
      const otro = productos.find((p) => p.id === copiarDe);
      setMensaje(`✓ Se copiaron ${origen.length} insumo(s) de «${otro?.nombre ?? "otro producto"}». Ajusta lo que cambie.`);
      setCopiarDe("");
      await recargar();
      onCambio();
    } finally {
      setCopiando(false);
    }
  }

  /** Guarda lo que consume la opción SOLO en este producto (`[]` = volver a la receta general). */
  async function guardarRecetaOpcion(opcionId: string, items: { insumoId: string; cantidad: number }[]) {
    setRecetaOpciones(await apiFetch<RecetaOpcionDto[]>(`/inventario/productos/${producto.id}/opciones/${opcionId}/receta`, {
      method: "POST", body: JSON.stringify({ items }),
    }));
    onCambio();
  }

  /** Qué modificadores pregunta el producto (Tipo de leche, Jarabe…): sin ellos no hay qué descontar. */
  async function alternarModificador(id: string) {
    const nuevos = modsDelProducto.includes(id) ? modsDelProducto.filter((x) => x !== id) : [...modsDelProducto, id];
    setGuardandoMods(true);
    try {
      await apiFetch(`/catalogo/productos/${producto.id}/modificadores`, { method: "PUT", body: JSON.stringify({ modificadorIds: nuevos }) });
      setModsDelProducto(nuevos);
      await recargar();
      onCambio({ ...producto, modificadores: modificadores.filter((m) => nuevos.includes(m.id)) });
    } catch (e: any) {
      setMensaje(e?.message ?? "No se pudieron guardar los modificadores.");
    } finally {
      setGuardandoMods(false);
    }
  }

  async function agregarAOpcion(o: RecetaOpcionDto) {
    const borrador = nuevoPorOpcion[o.opcionId];
    const insumoId = borrador?.insumoId;
    const cantidad = Number(borrador?.cantidad);
    if (!insumoId || !(cantidad > 0)) return;
    const items = [...o.receta.filter((r) => r.insumoId !== insumoId).map((r) => ({ insumoId: r.insumoId, cantidad: r.cantidad })), { insumoId, cantidad }];
    await guardarRecetaOpcion(o.opcionId, items);
    setNuevoPorOpcion((n) => ({ ...n, [o.opcionId]: { insumoId: "", cantidad: "" } }));
  }

  async function quitarDeOpcion(o: RecetaOpcionDto, insumoId: string) {
    const restantes = o.receta.filter((r) => r.insumoId !== insumoId).map((r) => ({ insumoId: r.insumoId, cantidad: r.cantidad }));
    // Una lista vacía significa «volver a la receta general» (ver definirRecetaOpcionDeProducto).
    if (restantes.length === 0 && !confirm("Si quitas el último insumo, esta opción vuelve a usar la receta general en este producto. ¿Continuar?")) return;
    await guardarRecetaOpcion(o.opcionId, restantes);
  }

  const costoDe = (insumoId: string) => Number(insumos.find((i) => i.id === insumoId)?.costoUnitario ?? 0) || 0;
  const costo = receta.reduce((s, r) => s + Number(r.cantidad) * costoDe(r.insumoId), 0);
  const precio = Number(producto.precioBase) || 0;
  const esBebidaConLeche = recetaOpciones.some((o) => /leche/i.test(o.modificador)) || producto.lecheBase != null;

  return (
    <div className="card" style={{ position: "sticky", top: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ marginTop: 0 }}>🧾 {producto.nombre}</h3>
        <button onClick={onCerrar} style={{ background: "none", color: "var(--h421-gray-400)" }} aria-label="Cerrar">✕</button>
      </div>
      <p style={{ fontSize: 12, color: "var(--h421-gray-400)", marginTop: -6 }}>
        Lo de aquí se descuenta solo del inventario cada vez que se vende este producto.
      </p>
      {receta.length > 0 && costo > 0 && (
        <div style={{ display: "flex", gap: 14, fontSize: 13, background: "var(--h421-gray-50)", borderRadius: 8, padding: "8px 10px", marginBottom: 8, flexWrap: "wrap" }}>
          <span>Costo de receta: <strong>{dinero(costo)}</strong></span>
          {precio > 0 && <span>Precio: <strong>{dinero(precio)}</strong></span>}
          {precio > 0 && <span>Costo / precio: <strong>{Math.round((costo / precio) * 1000) / 10}%</strong></span>}
        </div>
      )}

      {receta.length === 0 && <p style={{ color: "var(--h421-amber-texto)", fontSize: 13, fontWeight: 700 }}>⚠ Sin receta: este producto no descuenta nada del inventario.</p>}
      {receta.map((r) => (
        <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid var(--h421-gray-200)", fontSize: 14, gap: 8 }}>
          <span>{r.insumo.nombre} — <strong>{Number(r.cantidad)}</strong> {r.insumo.unidadMedida}</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {costoDe(r.insumoId) > 0 && <span style={{ fontSize: 12, color: "var(--h421-gray-400)" }}>{dinero(Number(r.cantidad) * costoDe(r.insumoId))}</span>}
            <button onClick={() => quitarItemReceta(r.id)} style={{ background: "var(--h421-red-bg)", color: "var(--h421-red-texto)", padding: "4px 8px", fontSize: 12 }}>Quitar</button>
          </span>
        </div>
      ))}

      {insumos.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--h421-gray-400)", marginTop: 10 }}>No hay insumos dados de alta — créalos primero en <strong>Inventario</strong>.</p>
      ) : (
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <select value={nuevoItem.insumoId} onChange={(e) => setNuevoItem((n) => ({ ...n, insumoId: e.target.value }))} style={{ flex: 2, padding: 8 }}>
            <option value="">+ Agregar insumo…</option>
            <OpcionesInsumo insumos={insumos} />
          </select>
          <input placeholder={insumos.find((i) => i.id === nuevoItem.insumoId)?.unidadMedida ?? "Cantidad"} type="number" min={0} step="any" value={nuevoItem.cantidad}
            onChange={(e) => setNuevoItem((n) => ({ ...n, cantidad: e.target.value }))}
            onKeyDown={(e) => { if (e.key === "Enter") agregarItemReceta(); }}
            style={{ flex: 1, padding: 8, borderRadius: 8, border: "1px solid var(--h421-gray-200)" }} />
          <button onClick={agregarItemReceta} style={{ background: "var(--h421-green)", color: "#fff", padding: "0 14px" }}>+</button>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <select value={copiarDe} onChange={(e) => setCopiarDe(e.target.value)} style={{ flex: 1, padding: 8, fontSize: 13 }}>
          <option value="">Copiar la receta de otro producto…</option>
          {productos.filter((p) => p.id !== producto.id).map((p) => <option key={p.id} value={p.id}>{p.nombre}{p.subcategoria ? ` · ${p.subcategoria}` : ""}</option>)}
        </select>
        <button disabled={!copiarDe || copiando} onClick={copiar} style={{ background: "var(--h421-navy)", color: "#fff", padding: "0 12px", fontSize: 13, opacity: !copiarDe || copiando ? 0.5 : 1 }}>
          {copiando ? "Copiando…" : "Copiar"}
        </button>
      </div>
      {mensaje && <p style={{ fontSize: 13, color: "var(--h421-green)", margin: "8px 0 0" }}>{mensaje}</p>}
      <p style={{ fontSize: 12, color: "var(--h421-gray-400)", margin: "8px 0 0" }}>
        No olvides vaso, tapa y popote (fríos: de plástico; calientes: de cartón).
      </p>

      {esBebidaConLeche && (
        <LecheDeBebida producto={producto} onGuardado={(p) => onCambio(p)} />
      )}

      {/* Modificadores que pregunta el producto: sin «Tipo de leche» o «Jarabe» no hay qué descontar. */}
      <div style={{ marginTop: 22, borderTop: "2px solid var(--h421-gray-200)", paddingTop: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <h4 style={{ margin: 0 }}>Qué le pregunta al cliente</h4>
          <button onClick={() => setVerMods((v) => !v)} style={{ background: "var(--h421-gray-50)", padding: "4px 10px", fontSize: 12 }}>
            {verMods ? "Listo" : "✏️ Cambiar"}
          </button>
        </div>
        <p style={{ fontSize: 12, color: "var(--h421-gray-400)", margin: "4px 0 8px" }}>
          {modsDelProducto.length === 0
            ? "No pregunta nada. Si lleva leche o jarabe, agrega «Tipo de leche» o «Jarabe» para que se descuente lo que elija el cliente."
            : modificadores.filter((m) => modsDelProducto.includes(m.id)).map((m) => m.nombre).join(" · ")}
        </p>
        {verMods && (
          <div style={{ maxHeight: 240, overflowY: "auto", border: "1px solid var(--h421-gray-200)", borderRadius: 8, opacity: guardandoMods ? 0.6 : 1 }}>
            {modificadores.map((m) => {
              const activo = modsDelProducto.includes(m.id);
              return (
                <label key={m.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "7px 10px", borderBottom: "1px solid var(--h421-gray-200)", cursor: "pointer", background: activo ? "var(--h421-gray-50)" : "transparent" }}>
                  <input type="checkbox" checked={activo} disabled={guardandoMods} onChange={() => alternarModificador(m.id)} style={{ marginTop: 3 }} />
                  <span style={{ fontSize: 13 }}>
                    <strong>{m.nombre}</strong>
                    <div style={{ color: "var(--h421-gray-400)", fontSize: 12 }}>{m.opciones.map((o) => o.nombre).join(", ")}</div>
                  </span>
                </label>
              );
            })}
            {modificadores.length === 0 && <p style={{ fontSize: 13, color: "var(--h421-gray-400)", padding: 10, margin: 0 }}>No hay modificadores dados de alta (se crean en Catálogo).</p>}
          </div>
        )}
      </div>

      {/* Receta POR OPCIÓN de modificador: se descuenta solo la opción que eligió el cliente. */}
      {recetaOpciones.length > 0 && (
        <div style={{ marginTop: 18, borderTop: "2px solid var(--h421-gray-200)", paddingTop: 14 }}>
          <h4 style={{ margin: "0 0 4px" }}>Según lo que elija el cliente</h4>
          <p style={{ fontSize: 12, color: "var(--h421-gray-400)", margin: "0 0 10px" }}>
            Lo que consume cada opción <strong>en este producto</strong>. Se descuenta solo la opción elegida, además de la receta de arriba.
            Lo que cambies aquí <strong>solo cambia {producto.nombre}</strong>; los demás productos no se tocan.
            {esBebidaConLeche && <> Los gramos de leche los manda «Leche de la bebida».</>}
          </p>
          {[...new Set(recetaOpciones.map((o) => o.modificadorId))].map((modId) => {
            const opciones = recetaOpciones.filter((o) => o.modificadorId === modId);
            return (
              <div key={modId} style={{ marginBottom: 14 }}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{opciones[0].modificador}</div>
                {opciones.map((o) => (
                  <div key={o.opcionId} style={{ border: `1px solid ${o.propia ? "var(--h421-amber)" : "var(--h421-gray-200)"}`, borderRadius: 8, padding: 8, marginBottom: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 4 }}>
                      <span style={{ fontSize: 13, fontWeight: 600 }}>
                        {o.opcion}{o.activo ? "" : " (dada de baja)"}
                        {o.receta.length === 0 && <span style={{ color: "var(--h421-gray-400)", fontWeight: 400 }}> — sin insumo asignado</span>}
                      </span>
                      {o.propia ? (
                        <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--h421-amber-texto)" }}>Solo en este producto</span>
                          <button title="Volver a usar la receta general de esta opción"
                            onClick={() => { if (confirm(`¿Volver a la receta general de «${o.opcion}» en ${producto.nombre}?`)) guardarRecetaOpcion(o.opcionId, []); }}
                            style={{ background: "var(--h421-gray-50)", padding: "2px 8px", fontSize: 11 }}>↺ General</button>
                        </span>
                      ) : (
                        <span style={{ fontSize: 11, color: "var(--h421-gray-400)" }}>Receta general</span>
                      )}
                    </div>
                    {o.receta.map((r) => (
                      <div key={r.insumoId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, padding: "3px 0" }}>
                        <span>{r.nombre} — {r.cantidad} {r.unidadMedida}</span>
                        <button onClick={() => quitarDeOpcion(o, r.insumoId)} style={{ background: "var(--h421-red-bg)", color: "var(--h421-red-texto)", padding: "2px 8px", fontSize: 12 }}>Quitar</button>
                      </div>
                    ))}
                    {insumos.length > 0 && (
                      <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                        <select value={nuevoPorOpcion[o.opcionId]?.insumoId ?? ""}
                          onChange={(e) => setNuevoPorOpcion((n) => ({ ...n, [o.opcionId]: { insumoId: e.target.value, cantidad: n[o.opcionId]?.cantidad ?? "" } }))}
                          style={{ flex: 2, padding: 6, fontSize: 13 }}>
                          <option value="">{o.receta.length ? "Agregar o cambiar insumo…" : "Insumo…"}</option>
                          <OpcionesInsumo insumos={insumos} />
                        </select>
                        <input placeholder="Cantidad" type="number" value={nuevoPorOpcion[o.opcionId]?.cantidad ?? ""}
                          onChange={(e) => setNuevoPorOpcion((n) => ({ ...n, [o.opcionId]: { insumoId: n[o.opcionId]?.insumoId ?? "", cantidad: e.target.value } }))}
                          style={{ flex: 1, padding: 6, borderRadius: 8, border: "1px solid var(--h421-gray-200)", fontSize: 13 }} />
                        <button onClick={() => agregarAOpcion(o)} style={{ background: "var(--h421-green)", color: "#fff", padding: "0 12px" }}>+</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
