"use client";

import { useEffect, useState } from "react";
import { MONEDERO_LIMITE_DEFAULT, inicioPeriodoMonedero, saldoMonedero } from "@hangar421/shared";
import { apiFetch } from "@/lib/api";

/**
 * Crédito de empleado (monedero) desde el ERP. Antes solo se daba de alta con la API
 * (`PUT /monedero/:usuarioId`), así que una empleada nueva no podía tener crédito sin ayuda
 * técnica. Las reglas (uno por nombre, tope > 0, día/hora válidos) las valida el backend
 * (MonederoService.configurar); aquí solo se capturan y se muestra su mensaje si algo no cuadra.
 */

const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

export interface MonederoRow {
  usuarioId: string;
  sucursalId: string | null;
  limite: string | number;
  diaReinicio: number;
  horaReinicio: number;
  minutoReinicio: number;
  activo: boolean;
  usuario: { nombre: string };
  sucursal: { nombre: string } | null;
}

interface MonederoTerminal {
  usuarioId: string;
  limite: number;
  diaReinicio: number;
  horaReinicio: number;
  minutoReinicio: number;
}

interface DatosTerminal {
  monederos: MonederoTerminal[];
  movimientos: { id: string; usuarioId: string; monto: number; fecha: string }[];
}

const dosDigitos = (n: number) => String(n).padStart(2, "0");

/** "Viernes 9:00 PM" */
export function textoReinicio(dia: number, hora: number, minuto = 0): string {
  const h12 = hora % 12 === 0 ? 12 : hora % 12;
  return `${DIAS[dia] ?? "?"} ${h12}:${dosDigitos(minuto)} ${hora < 12 ? "AM" : "PM"}`;
}

/** Saldo disponible de cada monedero activo en la semana de crédito actual (misma cuenta que la tablet). */
function saldos(datos: DatosTerminal | null): Record<string, number> {
  if (!datos) return {};
  const ahora = new Date();
  const salida: Record<string, number> = {};
  for (const m of datos.monederos) {
    const inicio = inicioPeriodoMonedero(ahora, { diaSemana: m.diaReinicio, hora: m.horaReinicio, minuto: m.minutoReinicio });
    const consumos = datos.movimientos.filter((x) => x.usuarioId === m.usuarioId).map((x) => ({ monto: x.monto, fecha: x.fecha }));
    salida[m.usuarioId] = saldoMonedero(m.limite, consumos, inicio);
  }
  return salida;
}

const btn = (fondo: string, color = "#fff") => ({ background: fondo, color, padding: "6px 10px", fontSize: 12 }) as const;

/**
 * Tarjeta dentro de "Editar usuario": activar el crédito a esta empleada o cambiar su tope y
 * reinicio. La sucursal del crédito es la del usuario que se está editando.
 */
export function PanelCreditoEmpleado({ usuarioId, nombre, sucursalId, sucursalNombre }: { usuarioId: string; nombre: string; sucursalId: string; sucursalNombre?: string }) {
  const [actual, setActual] = useState<MonederoRow | null>(null);
  const [cargando, setCargando] = useState(true);
  const [form, setForm] = useState({ limite: String(MONEDERO_LIMITE_DEFAULT), dia: "5", hora: "21:00" });
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState<{ ok: boolean; texto: string } | null>(null);

  async function cargar() {
    setCargando(true);
    const lista = await apiFetch<MonederoRow[]>("/monedero").catch(() => [] as MonederoRow[]);
    const m = lista.find((x) => x.usuarioId === usuarioId) ?? null;
    setActual(m);
    if (m) setForm({ limite: String(Number(m.limite)), dia: String(m.diaReinicio), hora: `${dosDigitos(m.horaReinicio)}:${dosDigitos(m.minutoReinicio)}` });
    else setForm({ limite: String(MONEDERO_LIMITE_DEFAULT), dia: "5", hora: "21:00" });
    setCargando(false);
  }

  useEffect(() => { setMensaje(null); cargar(); }, [usuarioId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function guardar(activo: boolean) {
    const [h, mi] = form.hora.split(":").map(Number);
    const limite = Number(form.limite);
    if (!(limite > 0)) { setMensaje({ ok: false, texto: "El tope tiene que ser mayor que $0." }); return; }
    setGuardando(true);
    setMensaje(null);
    try {
      await apiFetch(`/monedero/${usuarioId}`, {
        method: "PUT",
        body: JSON.stringify({
          activo, limite, diaReinicio: Number(form.dia), horaReinicio: h || 0, minutoReinicio: mi || 0,
          // Al activarlo o guardarlo queda en la sucursal que se está viendo: es donde la empleada
          // trabaja ahora (si estaba en otra, se mueve). Al apagarlo no se mueve.
          ...(activo ? { sucursalId } : {}),
        }),
      });
      setMensaje({ ok: true, texto: activo ? "✓ Crédito guardado. Las tablets lo toman en su siguiente sincronización (máx. 15 min)." : "Crédito apagado." });
      await cargar();
    } catch (e: any) {
      setMensaje({ ok: false, texto: e?.message ?? "No se pudo guardar." });
    } finally {
      setGuardando(false);
    }
  }

  const activo = !!actual?.activo;
  /** El crédito está en otra sucursal: la tablet de esta sucursal no se lo ofrece. */
  const enOtraSucursal = !!actual && !!actual.sucursalId && actual.sucursalId !== sucursalId;
  const campo = { padding: 8, borderRadius: 8, border: "1px solid var(--h421-gray-200)" } as const;

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h3 style={{ marginTop: 0 }}>👛 Crédito de empleado</h3>
      {cargando ? (
        <p style={{ color: "var(--h421-gray-400)", fontSize: 13 }}>Cargando…</p>
      ) : (
        <>
          <p style={{ fontSize: 13, margin: "0 0 10px", color: activo ? "var(--h421-green)" : "var(--h421-gray-400)" }}>
            {activo
              ? `Activo · tope $${Number(actual!.limite)} · se reinicia ${textoReinicio(actual!.diaReinicio, actual!.horaReinicio, actual!.minutoReinicio)}${actual!.sucursal ? ` · ${actual!.sucursal.nombre}` : ""}`
              : actual
                ? "Apagado: no le aparece en el botón 👛 Crédito empleado de la tablet."
                : `${nombre.split(" ")[0]} todavía no tiene crédito. Al activarlo podrá usarlo en la tablet de ${sucursalNombre ?? "su sucursal"}.`}
          </p>

          {activo && enOtraSucursal && (
            <p style={{ fontSize: 13, margin: "0 0 10px", color: "var(--h421-amber-texto)" }}>
              ⚠ Su crédito está en {actual!.sucursal?.nombre ?? "otra sucursal"}, así que la tablet de {sucursalNombre ?? "esta sucursal"} no se lo ofrece.
              Pulsa <strong>Mover crédito aquí</strong> para usarlo en {sucursalNombre ?? "esta sucursal"}.
            </p>
          )}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ fontSize: 12, color: "var(--h421-gray-400)", display: "grid", gap: 4 }}>
              Tope semanal ($)
              <input type="number" min={1} step={50} value={form.limite} onChange={(e) => setForm((f) => ({ ...f, limite: e.target.value }))} style={{ ...campo, width: 100 }} />
            </label>
            <label style={{ fontSize: 12, color: "var(--h421-gray-400)", display: "grid", gap: 4 }}>
              Se reinicia el
              <select value={form.dia} onChange={(e) => setForm((f) => ({ ...f, dia: e.target.value }))} style={campo}>
                {DIAS.map((d, i) => <option key={i} value={i}>{d}</option>)}
              </select>
            </label>
            <label style={{ fontSize: 12, color: "var(--h421-gray-400)", display: "grid", gap: 4 }}>
              a las
              <input type="time" value={form.hora} onChange={(e) => setForm((f) => ({ ...f, hora: e.target.value }))} style={campo} />
            </label>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <button onClick={() => guardar(true)} disabled={guardando} style={{ background: "var(--h421-green)", color: "#fff", padding: "8px 14px" }}>
              {guardando ? "Guardando…" : activo && enOtraSucursal ? "Mover crédito aquí" : activo ? "Guardar cambios" : "Activar crédito"}
            </button>
            {activo && (
              <button onClick={() => guardar(false)} disabled={guardando} style={{ background: "var(--h421-red-bg)", color: "var(--h421-red-texto)", padding: "8px 14px" }}>
                Apagar crédito
              </button>
            )}
          </div>

          {mensaje && (
            <p style={{ fontSize: 13, margin: "10px 0 0", color: mensaje.ok ? "var(--h421-green)" : "var(--h421-red-texto)" }}>{mensaje.texto}</p>
          )}
          <p style={{ fontSize: 12, color: "var(--h421-gray-400)", margin: "10px 0 0", lineHeight: 1.5 }}>
            Solo lo puede usar en su sucursal y dentro de su horario (si tiene uno abajo). Tiene que cubrir la cuenta completa, no se combina con
            descuentos y no suma a las ventas del día. Es uno solo por primer nombre.
          </p>
        </>
      )}
    </div>
  );
}

/** Lista de todas las empleadas con crédito (botón "👛 Crédito" de Usuarios), con lo que les queda esta semana. */
export function ListaCreditos({ onCerrar, onEditar }: { onCerrar: () => void; onEditar?: (usuarioId: string) => void }) {
  const [lista, setLista] = useState<MonederoRow[] | null>(null);
  const [disponible, setDisponible] = useState<Record<string, number>>({});
  const [verApagados, setVerApagados] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function cargar() {
    try {
      const [l, t] = await Promise.all([
        apiFetch<MonederoRow[]>("/monedero"),
        apiFetch<DatosTerminal>("/monedero/terminal").catch(() => null),
      ]);
      setLista(l);
      setDisponible(saldos(t));
    } catch (e: any) {
      setError(e?.message ?? "No se pudo cargar el crédito de empleados.");
    }
  }

  useEffect(() => { cargar(); }, []);

  async function alternar(m: MonederoRow) {
    setError(null);
    try {
      await apiFetch(`/monedero/${m.usuarioId}`, {
        method: "PUT",
        body: JSON.stringify({ activo: !m.activo, limite: Number(m.limite), diaReinicio: m.diaReinicio, horaReinicio: m.horaReinicio, minutoReinicio: m.minutoReinicio }),
      });
      await cargar();
    } catch (e: any) {
      setError(e?.message ?? "No se pudo cambiar.");
    }
  }

  const visibles = (lista ?? []).filter((m) => verApagados || m.activo);

  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <h3 style={{ marginTop: 0 }}>👛 Crédito de empleados</h3>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <label style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={verApagados} onChange={(e) => setVerApagados(e.target.checked)} /> Ver apagados
          </label>
          <button onClick={onCerrar} style={{ background: "none", color: "var(--h421-gray-400)" }}>✕</button>
        </div>
      </div>
      <p style={{ fontSize: 12, color: "var(--h421-gray-400)", margin: "0 0 10px" }}>
        Para darle crédito a una empleada nueva: búscala en su sucursal, pulsa <strong>Editar</strong> y en la tarjeta <strong>👛 Crédito de empleado</strong> pulsa <strong>Activar crédito</strong>.
      </p>
      {error && <p style={{ color: "var(--h421-red-texto)", fontSize: 13 }}>{error}</p>}
      {lista === null && !error && <p style={{ color: "var(--h421-gray-400)", fontSize: 13 }}>Cargando…</p>}
      {lista && (
        <div className="h421-tabla-wrap" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid var(--h421-gray-200)" }}>
                <th style={{ padding: 8 }}>Empleada</th>
                <th style={{ padding: 8 }}>Sucursal</th>
                <th style={{ padding: 8 }}>Tope</th>
                <th style={{ padding: 8 }}>Disponible</th>
                <th style={{ padding: 8 }}>Reinicio</th>
                <th style={{ padding: 8 }}>Estado</th>
                <th style={{ padding: 8 }}></th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((m) => (
                <tr key={m.usuarioId} style={{ borderBottom: "1px solid var(--h421-gray-200)" }}>
                  <td style={{ padding: 8 }}>{m.usuario.nombre}</td>
                  <td style={{ padding: 8 }}>{m.sucursal?.nombre ?? "—"}</td>
                  <td style={{ padding: 8 }}>${Number(m.limite)}</td>
                  <td style={{ padding: 8 }}>{m.activo && disponible[m.usuarioId] !== undefined ? `$${disponible[m.usuarioId].toFixed(2)}` : "—"}</td>
                  <td style={{ padding: 8, whiteSpace: "nowrap" }}>{textoReinicio(m.diaReinicio, m.horaReinicio, m.minutoReinicio)}</td>
                  <td style={{ padding: 8, color: m.activo ? "var(--h421-green)" : "var(--h421-gray-400)" }}>{m.activo ? "Activo" : "Apagado"}</td>
                  <td style={{ padding: 8, display: "flex", gap: 6 }}>
                    {onEditar && <button onClick={() => onEditar(m.usuarioId)} style={btn("var(--h421-navy)")}>Editar</button>}
                    <button onClick={() => alternar(m)} style={m.activo ? btn("var(--h421-red-bg)", "var(--h421-red-texto)") : btn("var(--h421-green)")}>
                      {m.activo ? "Apagar" : "Encender"}
                    </button>
                  </td>
                </tr>
              ))}
              {visibles.length === 0 && (
                <tr><td colSpan={7} style={{ padding: 16, color: "var(--h421-gray-400)", textAlign: "center" }}>Ninguna empleada tiene crédito activo.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
