"use client";

import { useEffect, useMemo, useState } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { apiFetch } from "@/lib/api";
import { StatTile } from "@/components/StatTile";
import { BotonesExportar } from "@/components/BotonesExportar";
import { guardarConDialogoWeb } from "@/components/ReporteInventario";

interface Cifras { ventas: number; merma: number; entradas: number; otrasSalidas: number }
interface Fila {
  insumoId: string;
  sucursalId: string;
  insumo: string;
  sucursal: string;
  unidad: string;
  presentacionNombre: string | null;
  presentacionCantidad: number | null;
  porMes: Record<string, Cifras>;
  total: Cifras;
}
interface Reporte {
  rango: { desde: string; hasta: string };
  meses: string[];
  sucursales: { id: string; nombre: string }[];
  filas: Fila[];
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const nombreMes = (m: string) => { const [a, mm] = m.split("-"); return `${MESES[Number(mm) - 1]} ${a}`; };
const num = (n: number) => (Number(n) || 0).toLocaleString("es-MX", { maximumFractionDigits: 1 });
const cero = (): Cifras => ({ ventas: 0, merma: 0, entradas: 0, otrasSalidas: 0 });
/** "12,400 ml" y, si se compra por empaque, "≈ 12.4 cartones". */
function empaques(f: Pick<Fila, "presentacionNombre" | "presentacionCantidad">, cantidad: number): string | null {
  if (!f.presentacionNombre || !f.presentacionCantidad || !cantidad) return null;
  return `≈ ${num(cantidad / f.presentacionCantidad)} ${f.presentacionNombre.toLowerCase()}`;
}
const esLeche = (nombre: string) => /leche|milk/i.test(nombre);

/**
 * Reportes → 🥛 Consumo de insumos (Antonio, 15/12): cuánto se consumió de cada insumo por mes y
 * por sucursal — en ventas (según receta, sin las cancelaciones), merma y entradas. Arranca con
 * "Solo leches" porque es lo que se pidió, pero sirve para cualquier insumo.
 */
export function ReporteConsumoInsumos({ sucursalId, sucursalNombre, desde, hasta, onRango }: {
  sucursalId: string; sucursalNombre?: string; desde: string; hasta: string; onRango: (desde: string, hasta: string) => void;
}) {
  const [datos, setDatos] = useState<Reporte | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [soloLeches, setSoloLeches] = useState(true);
  const [busqueda, setBusqueda] = useState("");

  useEffect(() => {
    setCargando(true);
    setError(null);
    const q = new URLSearchParams({ desde, hasta, ...(sucursalId ? { sucursalId } : {}) });
    apiFetch<Reporte>(`/inventario/consumo?${q}`)
      .then(setDatos)
      .catch((e) => setError(e?.message ?? "No se pudo cargar el consumo."))
      .finally(() => setCargando(false));
  }, [sucursalId, desde, hasta]);

  const filas = useMemo(() => {
    const b = busqueda.trim().toLowerCase();
    return (datos?.filas ?? []).filter((f) => (!soloLeches || esLeche(f.insumo)) && (!b || f.insumo.toLowerCase().includes(b)));
  }, [datos, soloLeches, busqueda]);

  /** Agrupadas por insumo; con varias sucursales se agrega una fila "Total" por insumo. */
  const grupos = useMemo(() => {
    const m = new Map<string, Fila[]>();
    for (const f of filas) m.set(f.insumoId, [...(m.get(f.insumoId) ?? []), f]);
    return [...m.values()].map((lista) => {
      if (lista.length < 2) return { filas: lista, total: null as Fila | null };
      const total: Fila = { ...lista[0], sucursalId: "", sucursal: "Total", porMes: {}, total: cero() };
      for (const f of lista) {
        for (const [mes, c] of Object.entries(f.porMes)) {
          const t = (total.porMes[mes] ??= cero());
          t.ventas += c.ventas; t.merma += c.merma; t.entradas += c.entradas; t.otrasSalidas += c.otrasSalidas;
        }
        total.total.ventas += f.total.ventas; total.total.merma += f.total.merma; total.total.entradas += f.total.entradas;
      }
      return { filas: lista, total };
    });
  }, [filas]);

  const meses = datos?.meses ?? [];
  const masConsumida = [...grupos].map((g) => g.total ?? g.filas[0]).sort((a, b) => b.total.ventas - a.total.ventas)[0];
  const hayFilas = grupos.length > 0;

  const hoy = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const rangos: [string, () => void][] = [
    ["Este mes", () => onRango(iso(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), iso(hoy))],
    ["Mes pasado", () => onRango(iso(new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1)), iso(new Date(hoy.getFullYear(), hoy.getMonth(), 0)))],
    ["Últimos 3 meses", () => onRango(iso(new Date(hoy.getFullYear(), hoy.getMonth() - 2, 1)), iso(hoy))],
    ["Este año", () => onRango(iso(new Date(hoy.getFullYear(), 0, 1)), iso(hoy))],
  ];

  const lugar = sucursalId ? (sucursalNombre ?? "Sucursal") : "Todas las sucursales";
  const titulo = `Consumo de ${soloLeches ? "leches" : "insumos"} por mes`;
  const periodo = `${desde.split("-").reverse().join("/")} al ${hasta.split("-").reverse().join("/")}`;
  const archivo = `consumo-${soloLeches ? "leches" : "insumos"}_${desde}_a_${hasta}`;
  const filasPlanas = grupos.flatMap((g) => (g.total ? [...g.filas, g.total] : g.filas));
  const encabezado = ["Insumo", "Sucursal", "Unidad", ...meses.map(nombreMes), "Total vendido", "Merma", "Entradas"];
  const filaExport = (f: Fila) => [f.insumo, f.sucursal, f.unidad, ...meses.map((m) => f.porMes[m]?.ventas ?? 0), f.total.ventas, f.total.merma, f.total.entradas];

  async function exportarExcel() {
    const libro = XLSX.utils.book_new();
    const hoja = XLSX.utils.aoa_to_sheet([[`HANGAR 421 · ${titulo}`], ["Sucursal", lugar], ["Periodo", periodo], [], encabezado, ...filasPlanas.map(filaExport)]);
    hoja["!cols"] = encabezado.map((_, i) => ({ wch: i === 0 ? 28 : i === 1 ? 18 : 12 }));
    XLSX.utils.book_append_sheet(libro, hoja, "Consumo");
    const tipo = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const buffer = XLSX.write(libro, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    await guardarConDialogoWeb(new Blob([buffer], { type: tipo }), `${archivo}.xlsx`, [{ description: "Libro de Excel", accept: { [tipo]: [".xlsx"] } }]);
  }
  async function exportarPdf() {
    const doc = new jsPDF({ unit: "pt", format: "letter", orientation: "landscape" });
    doc.setFont("helvetica", "bold"); doc.setFontSize(17); doc.setTextColor(11, 30, 51);
    doc.text(`HANGAR 421 · ${titulo}`, 40, 46);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(107, 114, 128);
    doc.text(`${lugar} · ${periodo} · Cantidades consumidas en ventas (según receta), por mes`, 40, 64);
    autoTable(doc, {
      startY: 80, head: [encabezado],
      body: filasPlanas.map((f) => filaExport(f).map((v, i) => (i < 3 ? String(v) : num(Number(v))))),
      headStyles: { fillColor: [11, 30, 51] }, styles: { fontSize: 8, cellPadding: 3 }, margin: { left: 40, right: 40 },
      didParseCell: (c) => { if (c.section === "body" && c.row.raw && (c.row.raw as string[])[1] === "Total") c.cell.styles.fontStyle = "bold"; },
    });
    await guardarConDialogoWeb(doc.output("blob"), `${archivo}.pdf`, [{ description: "Documento PDF", accept: { "application/pdf": [".pdf"] } }]);
  }

  const chip = (activo: boolean) => ({
    padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 999,
    background: activo ? "var(--h421-navy)" : "transparent", color: activo ? "#fff" : "var(--h421-navy-texto)",
    border: `1px solid ${activo ? "var(--h421-navy)" : "var(--h421-gray-200)"}`,
  }) as const;
  const celda = { padding: 8, textAlign: "right" as const, whiteSpace: "nowrap" as const };

  return (
    <div style={{ marginTop: 12 }}>
      {error && <div className="card" style={{ color: "var(--h421-red-texto)", marginBottom: 12 }}>{error}</div>}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        {rangos.map(([t, fn]) => <button key={t} onClick={fn} style={chip(false)}>{t}</button>)}
        <span style={{ flex: 1 }} />
        <button onClick={() => setSoloLeches(true)} style={chip(soloLeches)}>🥛 Solo leches</button>
        <button onClick={() => setSoloLeches(false)} style={chip(!soloLeches)}>Todos los insumos</button>
        <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar insumo…" style={{ padding: 8, minWidth: 180 }} />
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
        <StatTile etiqueta="Sucursal" valor={lugar} />
        <StatTile etiqueta="Meses en el reporte" valor={String(meses.length || "—")} acento="var(--h421-blue)" />
        {masConsumida && masConsumida.total.ventas > 0 && (
          <StatTile etiqueta={`Más consumido: ${masConsumida.insumo}`} valor={`${num(masConsumida.total.ventas)} ${masConsumida.unidad}`} acento="var(--h421-green)" />
        )}
      </div>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>🥛 {titulo} · {lugar}</h3>
          <BotonesExportar onPdf={exportarPdf} onExcel={exportarExcel} deshabilitado={!hayFilas} />
        </div>
        <p style={{ fontSize: 12, color: "var(--h421-gray-400)" }}>
          Cada mes muestra lo que se consumió en <b>ventas</b> según las recetas (ya sin las canceladas). Merma y entradas son del periodo completo.
        </p>
        {cargando && !datos ? (
          <p style={{ color: "var(--h421-gray-400)" }}>Cargando…</p>
        ) : grupos.length === 0 ? (
          <p style={{ color: "var(--h421-gray-400)" }}>{soloLeches ? "No hay consumo de leches en este rango." : "No hay consumo de insumos en este rango."}</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--h421-gray-200)" }}>
                  <th style={{ padding: 8 }}>Insumo</th>
                  <th style={{ padding: 8 }}>Sucursal</th>
                  {meses.map((m) => <th key={m} style={{ ...celda, textTransform: "capitalize" }}>{nombreMes(m)}</th>)}
                  <th style={celda}>Total vendido</th>
                  <th style={celda}>Merma</th>
                  <th style={celda}>Entradas</th>
                </tr>
              </thead>
              <tbody>
                {grupos.flatMap((g) => (g.total ? [...g.filas, g.total] : g.filas).map((f, i, lista) => {
                  const esTotal = f.sucursal === "Total" && !f.sucursalId;
                  const ultima = i === lista.length - 1;
                  return (
                    <tr key={`${f.insumoId}-${f.sucursalId || "total"}`} style={{ borderBottom: ultima ? "2px solid var(--h421-gray-200)" : "1px solid var(--h421-gray-200)", fontWeight: esTotal ? 800 : undefined, background: esTotal ? "rgba(11,30,51,0.04)" : undefined }}>
                      <td style={{ padding: 8, fontWeight: 700 }}>{i === 0 ? f.insumo : ""}</td>
                      <td style={{ padding: 8, color: esTotal ? undefined : "var(--h421-gray-400)" }}>{f.sucursal}</td>
                      {meses.map((m) => {
                        const v = f.porMes[m]?.ventas ?? 0;
                        const e = empaques(f, v);
                        return (
                          <td key={m} style={celda}>
                            {v ? `${num(v)} ${f.unidad}` : "—"}
                            {e && <div style={{ fontSize: 11, color: "var(--h421-gray-400)", fontWeight: 400 }}>{e}</div>}
                          </td>
                        );
                      })}
                      <td style={{ ...celda, fontWeight: 800 }}>
                        {num(f.total.ventas)} {f.unidad}
                        {empaques(f, f.total.ventas) && <div style={{ fontSize: 11, color: "var(--h421-gray-400)", fontWeight: 400 }}>{empaques(f, f.total.ventas)}</div>}
                      </td>
                      <td style={{ ...celda, color: f.total.merma ? "var(--h421-red-texto)" : "var(--h421-gray-400)" }}>{f.total.merma ? `${num(f.total.merma)} ${f.unidad}` : "—"}</td>
                      <td style={{ ...celda, color: "var(--h421-gray-400)" }}>{f.total.entradas ? `${num(f.total.entradas)} ${f.unidad}` : "—"}</td>
                    </tr>
                  );
                }))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
