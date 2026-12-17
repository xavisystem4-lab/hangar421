"use client";

import { Fragment, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useAuthCrm } from "@/lib/authClient";
import { StatTile } from "@/components/StatTile";
import { BarChart } from "@/components/BarChart";

const dinero = (n: number) => `$${(n ?? 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface Origen {
  id: string;
  nombre: string;
  orden: number;
  activo: boolean;
}

interface Reporte {
  rango: { desde: string; hasta: string };
  /** `detalles`: lo que escribieron en "Otro" (Galaviz 17/12). */
  filas: { origen: string; ventas: number; total: number; detalles?: { detalle: string; ventas: number; total: number }[] }[];
  totalVentas: number;
  ventasConDato: number;
}

/**
 * Reportes → 📍 Origen de clientes (Benito Juárez, 14/12): de dónde vienen los clientes
 * (gimnasio, hotel…). Los lugares se configuran aquí por sucursal; una sucursal sin lugares no
 * pregunta nada en la tablet, y una con lugares no deja cobrar sin elegir uno.
 */
export function ReporteOrigenClientes({ sucursalId, sucursalNombre, desde, hasta }: { sucursalId: string; sucursalNombre?: string; desde: string; hasta: string }) {
  const { contexto } = useAuthCrm();
  const puedeConfigurar = contexto?.rol === "ADMIN_CORPORATIVO" || contexto?.rol === "ADMIN_SUCURSAL";
  const [datos, setDatos] = useState<Reporte | null>(null);
  const [origenes, setOrigenes] = useState<Origen[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [nuevo, setNuevo] = useState("");
  const [editando, setEditando] = useState<{ id: string; nombre: string } | null>(null);
  const [recarga, setRecarga] = useState(0);

  useEffect(() => {
    if (!sucursalId) return;
    setCargando(true);
    setError(null);
    Promise.all([
      apiFetch<Reporte>(`/origenes-cliente/reporte?${new URLSearchParams({ sucursalId, desde, hasta })}`),
      apiFetch<Origen[]>(`/origenes-cliente?sucursalId=${sucursalId}&todos=1`),
    ])
      .then(([r, o]) => { setDatos(r); setOrigenes(o); })
      .catch((e) => setError(e?.message ?? "No se pudo cargar el origen de clientes."))
      .finally(() => setCargando(false));
  }, [sucursalId, desde, hasta, recarga]);

  async function accion(fn: () => Promise<unknown>) {
    setError(null);
    try { await fn(); setRecarga((n) => n + 1); } catch (e: any) { setError(e?.message ?? "No se pudo guardar."); }
  }

  const agregar = () => nuevo.trim() && accion(async () => {
    await apiFetch("/origenes-cliente", { method: "POST", body: JSON.stringify({ sucursalId, nombre: nuevo.trim() }) });
    setNuevo("");
  });
  const guardarNombre = () => editando && accion(async () => {
    await apiFetch(`/origenes-cliente/${editando.id}`, { method: "PATCH", body: JSON.stringify({ nombre: editando.nombre }) });
    setEditando(null);
  });
  const alternar = (o: Origen) => accion(() => apiFetch(`/origenes-cliente/${o.id}`, { method: "PATCH", body: JSON.stringify({ activo: !o.activo }) }));
  /** Sube o baja un lugar en el orden en que salen los botones en la tablet. */
  const mover = (i: number, delta: -1 | 1) => {
    const activos = origenes.filter((o) => o.activo);
    const j = i + delta;
    if (j < 0 || j >= activos.length) return;
    const lista = [...activos];
    [lista[i], lista[j]] = [lista[j], lista[i]];
    accion(() => Promise.all(lista.map((o, k) => (o.orden === k + 1 ? null : apiFetch(`/origenes-cliente/${o.id}`, { method: "PATCH", body: JSON.stringify({ orden: k + 1 }) })))));
  };

  if (!sucursalId) {
    return <div className="card" style={{ marginTop: 12 }}>Elige una sucursal arriba para ver de dónde vienen sus clientes.</div>;
  }

  const activos = origenes.filter((o) => o.activo);
  const inactivos = origenes.filter((o) => !o.activo);
  const filasConDato = (datos?.filas ?? []).filter((f) => f.origen !== "Sin dato");
  const pct = (n: number) => (datos && datos.ventasConDato > 0 ? `${Math.round((n / datos.ventasConDato) * 100)}%` : "—");
  const boton = (fondo: string, color = "#fff") => ({ background: fondo, color, padding: "6px 10px", fontSize: 12 }) as const;

  return (
    <div style={{ marginTop: 12 }}>
      {error && <div className="card" style={{ color: "var(--h421-red-texto)", marginBottom: 12 }}>{error}</div>}

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <StatTile etiqueta="Ventas con origen" valor={datos ? String(datos.ventasConDato) : "—"} />
        <StatTile etiqueta="Ventas sin dato" valor={datos ? String(datos.totalVentas - datos.ventasConDato) : "—"} acento="var(--h421-gray-400)" />
        {filasConDato[0] && <StatTile etiqueta={`Más clientes: ${filasConDato[0].origen}`} valor={pct(filasConDato[0].ventas)} acento="var(--h421-green)" />}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ marginTop: 0 }}>📍 ¿De dónde vienen los clientes? · {sucursalNombre ?? "Sucursal"}</h3>
        {cargando && !datos ? (
          <p style={{ color: "var(--h421-gray-400)" }}>Cargando…</p>
        ) : !datos || datos.totalVentas === 0 ? (
          <p style={{ color: "var(--h421-gray-400)" }}>No hay ventas cobradas en este rango.</p>
        ) : (
          <>
            {filasConDato.length > 0 && <BarChart data={filasConDato.map((f) => ({ etiqueta: f.origen, valor: f.ventas }))} formatoValor={(v) => `${v} ventas`} />}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14, marginTop: 12 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--h421-gray-200)" }}>
                  <th style={{ padding: 8 }}>Origen</th>
                  <th style={{ padding: 8, textAlign: "right" }}>Ventas</th>
                  <th style={{ padding: 8, textAlign: "right" }}>% de las ventas con origen</th>
                  <th style={{ padding: 8, textAlign: "right" }}>Importe</th>
                </tr>
              </thead>
              <tbody>
                {datos.filas.map((f) => (
                  <Fragment key={f.origen}>
                    <tr style={{ borderBottom: "1px solid var(--h421-gray-200)", color: f.origen === "Sin dato" ? "var(--h421-gray-400)" : undefined }}>
                      <td style={{ padding: 8 }}>{f.origen}</td>
                      <td style={{ padding: 8, textAlign: "right" }}>{f.ventas}</td>
                      <td style={{ padding: 8, textAlign: "right" }}>{f.origen === "Sin dato" ? "—" : pct(f.ventas)}</td>
                      <td style={{ padding: 8, textAlign: "right" }}>{dinero(f.total)}</td>
                    </tr>
                    {/* Lo que escribieron en "Otro", debajo de su fila. */}
                    {(f.detalles ?? []).map((d) => (
                      <tr key={`${f.origen}|${d.detalle}`} style={{ borderBottom: "1px solid var(--h421-gray-100)", fontSize: 13, color: "var(--h421-gray-500)" }}>
                        <td style={{ padding: "5px 8px 5px 26px" }}>· {d.detalle}</td>
                        <td style={{ padding: "5px 8px", textAlign: "right" }}>{d.ventas}</td>
                        <td style={{ padding: "5px 8px", textAlign: "right" }} />
                        <td style={{ padding: "5px 8px", textAlign: "right" }}>{dinero(d.total)}</td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
              </tbody>
            </table>
            <p style={{ fontSize: 12, color: "var(--h421-gray-400)", marginBottom: 0 }}>
              Debajo de "Otro" sale lo que escribieron en la tablet. "Sin dato": ventas de antes de activar la pregunta, pedidos de DiDi o ventas de una tablet sin actualizar.
            </p>
          </>
        )}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Lugares que pregunta la tablet</h3>
        <p style={{ fontSize: 13, color: "var(--h421-gray-400)", marginTop: 0 }}>
          {activos.length > 0
            ? `La tablet de ${sucursalNombre ?? "esta sucursal"} pregunta "¿De dónde viene el cliente?" y no deja cobrar sin elegir uno. Salen en este orden.`
            : `Sin lugares, la tablet de ${sucursalNombre ?? "esta sucursal"} no pregunta nada. Agrega al menos uno para empezar a preguntar.`}
        </p>
        {activos.map((o, i) => (
          <div key={o.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--h421-gray-200)" }}>
            {editando?.id === o.id ? (
              <>
                <input value={editando.nombre} maxLength={40} onChange={(e) => setEditando({ id: o.id, nombre: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && guardarNombre()} style={{ flex: 1, padding: 6 }} autoFocus />
                <button onClick={guardarNombre} style={boton("var(--h421-green)")}>Guardar</button>
                <button onClick={() => setEditando(null)} style={boton("var(--h421-gray-200)", "var(--h421-navy-texto)")}>Cancelar</button>
              </>
            ) : (
              <>
                <span style={{ flex: 1, fontWeight: 600 }}>{i + 1}. {o.nombre}</span>
                {puedeConfigurar && (
                  <>
                    <button onClick={() => mover(i, -1)} disabled={i === 0} title="Subir" style={boton("var(--h421-gray-200)", "var(--h421-navy-texto)")}>▲</button>
                    <button onClick={() => mover(i, 1)} disabled={i === activos.length - 1} title="Bajar" style={boton("var(--h421-gray-200)", "var(--h421-navy-texto)")}>▼</button>
                    <button onClick={() => setEditando({ id: o.id, nombre: o.nombre })} style={boton("var(--h421-navy)")}>Renombrar</button>
                    <button onClick={() => alternar(o)} style={boton("var(--h421-red-bg)", "var(--h421-red-texto)")}>Quitar</button>
                  </>
                )}
              </>
            )}
          </div>
        ))}
        {puedeConfigurar && (
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <input value={nuevo} maxLength={40} placeholder="Ej. Gimnasio, Hotel, Oficinas, Otro…" onChange={(e) => setNuevo(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && agregar()} style={{ flex: 1, padding: 8 }} />
            <button onClick={agregar} disabled={!nuevo.trim()} style={{ background: "var(--h421-green)", color: "#fff", padding: "8px 14px" }}>Agregar</button>
          </div>
        )}
        {puedeConfigurar && inactivos.length > 0 && (
          <p style={{ fontSize: 12, color: "var(--h421-gray-400)", marginBottom: 0 }}>
            Quitados: {inactivos.map((o, k) => (
              <span key={o.id}>{k > 0 && ", "}{o.nombre} (<button onClick={() => alternar(o)} style={{ background: "none", border: 0, padding: 0, color: "var(--h421-blue)", textDecoration: "underline", fontSize: 12 }}>volver a poner</button>)</span>
            ))}
          </p>
        )}
        <p style={{ fontSize: 12, color: "var(--h421-gray-400)", marginBottom: 0 }}>Las tablets toman los cambios en su siguiente sincronización del catálogo (unos minutos).</p>
      </div>
    </div>
  );
}
