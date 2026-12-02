"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { CategoriaProducto, Producto } from "@hangar421/shared";
import { apiFetch } from "@/lib/api";
import { useAuthCrm } from "@/lib/authClient";
import { filtrarProductos } from "@/lib/catalogoFiltro";
import { PanelReceta } from "@/components/PanelReceta";

/**
 * ERP → 📖 Recetario: la receta de cada producto en un módulo aparte del Catálogo. A la
 * izquierda todos los productos con cuántos insumos tiene su receta y su costo (los que no tienen
 * receta resaltados, porque no descuentan nada del inventario); a la derecha la receta del
 * elegido. `?producto=<id>` abre directo uno (así llega el Catálogo después de dar de alta).
 */

interface Insumo { id: string; nombre: string; unidadMedida: string; esPreparacion?: boolean; costoUnitario?: string | number; activo?: boolean }
interface FilaReceta { productoId: string; insumoId: string; cantidad: number | string }

const dinero = (n: number) => `$${n.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Recetario() {
  const { contexto } = useAuthCrm();
  const params = useSearchParams();
  const [categorias, setCategorias] = useState<CategoriaProducto[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [insumos, setInsumos] = useState<Insumo[]>([]);
  const [recetas, setRecetas] = useState<FilaReceta[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const [categoria, setCategoria] = useState("");
  const [soloSinReceta, setSoloSinReceta] = useState(false);
  const [elegido, setElegido] = useState<Producto | null>(null);
  const empresaId = contexto?.usuario.empresaId ?? "";

  const cargarRecetas = useCallback(async () => {
    if (!empresaId) return;
    const r = await apiFetch<{ porProducto: FilaReceta[] }>(`/inventario/recetas?empresaId=${empresaId}`).catch(() => ({ porProducto: [] }));
    setRecetas(r.porProducto ?? []);
  }, [empresaId]);

  useEffect(() => {
    if (!empresaId) return;
    apiFetch<CategoriaProducto[]>(`/catalogo/categorias?empresaId=${empresaId}`).then(setCategorias).catch(() => undefined);
    apiFetch<Producto[]>(`/catalogo/productos?empresaId=${empresaId}`).then((l) => {
      const activos = l.filter((p) => p.activo !== false).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
      setProductos(activos);
      const pedido = params.get("producto");
      if (pedido) setElegido(activos.find((p) => p.id === pedido) ?? null);
    }).catch(() => undefined);
    apiFetch<Insumo[]>(`/inventario/insumos?empresaId=${empresaId}`).then((l) => setInsumos(l.filter((i) => i.activo !== false))).catch(() => undefined);
    cargarRecetas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId]);

  const costoInsumo = useMemo(() => new Map(insumos.map((i) => [i.id, Number(i.costoUnitario ?? 0) || 0])), [insumos]);
  const resumen = useMemo(() => {
    const m = new Map<string, { insumos: number; costo: number }>();
    for (const r of recetas) {
      const g = m.get(r.productoId) ?? { insumos: 0, costo: 0 };
      g.insumos += 1;
      g.costo += Number(r.cantidad) * (costoInsumo.get(r.insumoId) ?? 0);
      m.set(r.productoId, g);
    }
    return m;
  }, [recetas, costoInsumo]);

  const visibles = useMemo(
    () => filtrarProductos(productos, categoria, busqueda).filter((p) => !soloSinReceta || !resumen.has(p.id)),
    [productos, categoria, busqueda, soloSinReceta, resumen],
  );
  const sinReceta = productos.filter((p) => !resumen.has(p.id)).length;
  const nombreCategoria = (id: string) => categorias.find((c) => c.id === id)?.nombre ?? "";

  return (
    <div>
      <h1 style={{ margin: 0 }}>📖 Recetario</h1>
      <p style={{ color: "var(--h421-gray-400)", fontSize: 13, margin: "4px 0 12px" }}>
        La receta de cada producto: lo que se descuenta del inventario en cada venta. {productos.length} productos ·{" "}
        <strong style={{ color: sinReceta ? "var(--h421-amber-texto)" : undefined }}>{sinReceta} sin receta</strong>.
      </p>

      <div className="h421-grid-2col" style={{ display: "grid", gridTemplateColumns: elegido ? "1.3fr 1fr" : "1fr", gap: 16, alignItems: "start" }}>
        <div className="card">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            <input placeholder="Buscar producto…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)}
              style={{ flex: 2, minWidth: 180, padding: 9, borderRadius: 8, border: "1px solid var(--h421-gray-200)" }} />
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)} style={{ flex: 1, minWidth: 150, padding: 9 }}>
              <option value="">Todas las categorías</option>
              {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
            <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 13 }}>
              <input type="checkbox" checked={soloSinReceta} onChange={(e) => setSoloSinReceta(e.target.checked)} /> Solo sin receta
            </label>
          </div>
          <div style={{ maxHeight: "70vh", overflowY: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--h421-gray-400)", fontSize: 12 }}>
                  <th style={{ padding: 6 }}>Producto</th>
                  <th style={{ padding: 6 }}>Receta</th>
                  <th style={{ padding: 6, textAlign: "right" }}>Costo</th>
                  <th style={{ padding: 6, textAlign: "right" }}>Precio</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((p) => {
                  const r = resumen.get(p.id);
                  const activo = elegido?.id === p.id;
                  return (
                    <tr key={p.id} onClick={() => setElegido(p)}
                      style={{ cursor: "pointer", borderTop: "1px solid var(--h421-gray-200)", background: activo ? "var(--h421-gray-50)" : undefined }}>
                      <td style={{ padding: 6 }}>
                        <div style={{ fontWeight: 700 }}>{p.nombre}</div>
                        <div style={{ fontSize: 11, color: "var(--h421-gray-400)" }}>{[nombreCategoria(p.categoriaId), p.subcategoria].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td style={{ padding: 6 }}>
                        {r ? `${r.insumos} insumo${r.insumos === 1 ? "" : "s"}` : <span style={{ color: "var(--h421-amber-texto)", fontWeight: 700 }}>⚠ Sin receta</span>}
                      </td>
                      <td style={{ padding: 6, textAlign: "right" }}>{r && r.costo > 0 ? dinero(r.costo) : "—"}</td>
                      <td style={{ padding: 6, textAlign: "right" }}>{dinero(Number(p.precioBase) || 0)}</td>
                    </tr>
                  );
                })}
                {visibles.length === 0 && (
                  <tr><td colSpan={4} style={{ padding: 10, color: "var(--h421-gray-400)" }}>No hay productos con esos filtros.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {elegido && (
          <PanelReceta
            empresaId={empresaId}
            producto={elegido}
            productos={productos}
            insumos={insumos}
            onCerrar={() => setElegido(null)}
            onCambio={(p) => {
              cargarRecetas();
              if (p) {
                setElegido(p);
                setProductos((l) => l.map((x) => (x.id === p.id ? { ...x, ...p } : x)));
              }
            }}
          />
        )}
      </div>
    </div>
  );
}

export default function RecetarioPage() {
  return (
    <Suspense fallback={<p style={{ color: "var(--h421-gray-400)" }}>Cargando…</p>}>
      <Recetario />
    </Suspense>
  );
}
