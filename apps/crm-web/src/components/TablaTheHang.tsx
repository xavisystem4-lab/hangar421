"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { apiFetch } from "@/lib/api";
import { guardarConDialogoWeb } from "@/components/ReporteInventario";

/**
 * Reporte que The Hang trae al chat (Galaviz, 15/12): vista previa, pantalla completa,
 * exportación a PDF/Excel y envío por correo con la configuración de Administración → Correo.
 */

export interface TablaHang { titulo: string; columnas: string[]; filas: (string | number)[][]; mas?: number }

const FILAS_EN_CHAT = 10;
const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const archivo = (t: TablaHang) =>
  t.titulo.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 ._-]+/g, " ").trim().replace(/\s+/g, "-").replace(/-+/g, "-").toLowerCase().slice(0, 80) || "reporte";
const generado = () => new Date().toLocaleString("es-MX", { dateStyle: "long", timeStyle: "short" });

function pdfDe(t: TablaHang): jsPDF {
  const doc = new jsPDF({ unit: "pt", format: "letter", orientation: t.columnas.length > 4 ? "landscape" : "portrait" });
  const ancho = doc.internal.pageSize.getWidth();
  doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.setTextColor(11, 30, 51);
  doc.text(`HANGAR 421 · ${t.titulo}`, 40, 46, { maxWidth: ancho - 80 });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(107, 114, 128);
  doc.text(`Generado por The Hang el ${generado()}`, 40, 66);
  doc.setDrawColor(232, 163, 61); doc.setLineWidth(2); doc.line(40, 74, ancho - 40, 74);
  autoTable(doc, {
    startY: 86, head: [t.columnas], body: t.filas.map((f) => f.map(String)),
    headStyles: { fillColor: [11, 30, 51] }, styles: { fontSize: 9, cellPadding: 4 }, margin: { left: 40, right: 40 },
    columnStyles: Object.fromEntries(t.columnas.map((_, i) => [i, { halign: i === 0 ? "left" : "right" }])),
    didDrawPage: () => {
      doc.setFontSize(8); doc.setTextColor(156, 163, 175);
      doc.text("HANGAR 421 ERP · Desarrollado por SoftGala", 40, doc.internal.pageSize.getHeight() - 20);
    },
  });
  return doc;
}

function excelDe(t: TablaHang): ArrayBuffer {
  const libro = XLSX.utils.book_new();
  const hoja = XLSX.utils.aoa_to_sheet([[`HANGAR 421 · ${t.titulo}`], [`Generado por The Hang el ${generado()}`], [], t.columnas, ...t.filas]);
  hoja["!cols"] = t.columnas.map((c, i) => ({ wch: Math.max(12, Math.min(40, Math.max(c.length, ...t.filas.map((f) => String(f[i] ?? "").length)) + 2)) }));
  XLSX.utils.book_append_sheet(libro, hoja, "Reporte");
  return XLSX.write(libro, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

const aBase64 = (buffer: ArrayBuffer) => {
  let bin = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

async function descargarPdf(t: TablaHang) {
  await guardarConDialogoWeb(pdfDe(t).output("blob"), `${archivo(t)}.pdf`, [{ description: "Documento PDF", accept: { "application/pdf": [".pdf"] } }]);
}
async function descargarExcel(t: TablaHang) {
  await guardarConDialogoWeb(new Blob([excelDe(t)], { type: TIPO_XLSX }), `${archivo(t)}.xlsx`, [{ description: "Libro de Excel", accept: { [TIPO_XLSX]: [".xlsx"] } }]);
}

function Herramientas({ t, onGrande, onCorreo }: { t: TablaHang; onGrande?: () => void; onCorreo: () => void }) {
  const [ocupado, setOcupado] = useState<string | null>(null);
  const correr = async (q: string, fn: () => Promise<void>) => { setOcupado(q); try { await fn(); } finally { setOcupado(null); } };
  return (
    <div className="h421-hang-tabla-barra">
      {onGrande && <button className="h421-hang-btn-grande" onClick={onGrande} title="Ver en pantalla completa">⛶ Ver en grande</button>}
      <button className="h421-hang-btn-pdf" onClick={() => correr("pdf", () => descargarPdf(t))} disabled={!!ocupado}>{ocupado === "pdf" ? "Generando…" : "📄 PDF"}</button>
      <button className="h421-hang-btn-excel" onClick={() => correr("xls", () => descargarExcel(t))} disabled={!!ocupado}>{ocupado === "xls" ? "Generando…" : "📊 Excel"}</button>
      <button className="h421-hang-btn-correo" onClick={onCorreo}>✉️ Correo</button>
    </div>
  );
}

function EnviarCorreo({ t, onCerrar }: { t: TablaHang; onCerrar: () => void }) {
  const [para, setPara] = useState("");
  const [nota, setNota] = useState("");
  const [conPdf, setConPdf] = useState(true);
  const [conExcel, setConExcel] = useState(true);
  const [estado, setEstado] = useState<{ tipo: "ok" | "error" | "enviando"; texto?: string } | null>(null);

  async function enviar() {
    setEstado({ tipo: "enviando" });
    try {
      const r = await apiFetch<{ enviadoA: string[] }>("/the-hang/enviar-reporte", {
        method: "POST",
        body: JSON.stringify({
          destinatarios: para, nota, tabla: t,
          pdf: conPdf ? aBase64(pdfDe(t).output("arraybuffer")) : undefined,
          excel: conExcel ? aBase64(excelDe(t)) : undefined,
        }),
      });
      setEstado({ tipo: "ok", texto: `Enviado a ${r.enviadoA.join(", ")}` });
    } catch (e: any) {
      setEstado({ tipo: "error", texto: e?.message ?? "No se pudo enviar" });
    }
  }

  return (
    <div className="h421-hang-correo">
      <div className="h421-hang-correo-titulo">✉️ Enviar por correo</div>
      <input value={para} onChange={(e) => setPara(e.target.value)} placeholder="correo@ejemplo.com, otro@ejemplo.com" autoFocus />
      <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} placeholder="Mensaje (opcional)" />
      <div className="h421-hang-correo-opciones">
        <label><input type="checkbox" checked={conPdf} onChange={(e) => setConPdf(e.target.checked)} /> Adjuntar PDF</label>
        <label><input type="checkbox" checked={conExcel} onChange={(e) => setConExcel(e.target.checked)} /> Adjuntar Excel</label>
      </div>
      {estado?.texto && <div className="h421-hang-correo-estado" data-tipo={estado.tipo}>{estado.tipo === "ok" ? "✅ " : "⚠️ "}{estado.texto}</div>}
      <div className="h421-hang-correo-botones">
        <button onClick={onCerrar}>{estado?.tipo === "ok" ? "Listo" : "Cancelar"}</button>
        {estado?.tipo !== "ok" && (
          <button className="h421-hang-correo-enviar" onClick={enviar} disabled={!para.trim() || estado?.tipo === "enviando"}>
            {estado?.tipo === "enviando" ? "Enviando…" : "Enviar"}
          </button>
        )}
      </div>
    </div>
  );
}

/** Tabla completa en pantalla grande, con filtro. */
function VisorGrande({ t, onCerrar }: { t: TablaHang; onCerrar: () => void }) {
  const [filtro, setFiltro] = useState("");
  const [correo, setCorreo] = useState(false);
  // Esc cierra la vista en grande (si está abierto el envío por correo, primero cierra ese).
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (correo) setCorreo(false);
      else onCerrar();
    };
    window.addEventListener("keydown", tecla, true);
    return () => window.removeEventListener("keydown", tecla, true);
  }, [correo, onCerrar]);
  const filas = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    return q ? t.filas.filter((f) => f.some((v) => String(v).toLowerCase().includes(q))) : t.filas;
  }, [t, filtro]);
  return (
    <div className="h421-hang-visor" role="dialog" aria-label={t.titulo} onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="h421-hang-visor-caja">
        <header>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/the-hang.png" alt="" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="h421-hang-visor-titulo">{t.titulo}</div>
            <div className="h421-hang-visor-sub">{t.filas.length} filas · traído por The Hang</div>
          </div>
          <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Filtrar…" />
          <button className="h421-hang-visor-cerrar" onClick={onCerrar} aria-label="Cerrar">×</button>
        </header>
        <Herramientas t={{ ...t, filas }} onCorreo={() => setCorreo(true)} />
        {correo && <EnviarCorreo t={{ ...t, filas }} onCerrar={() => setCorreo(false)} />}
        <div className="h421-hang-visor-tabla">
          <table>
            <thead><tr>{t.columnas.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
            <tbody>{filas.map((f, i) => <tr key={i}>{f.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
          </table>
          {filas.length === 0 && <p style={{ padding: 16, color: "var(--h421-gray-400)" }}>Nada coincide con “{filtro}”.</p>}
        </div>
      </div>
    </div>
  );
}

/** Lo que se ve dentro de la burbuja de The Hang. */
export function TablaTheHang({ t }: { t: TablaHang }) {
  const [grande, setGrande] = useState(false);
  const [correo, setCorreo] = useState(false);
  const restantes = t.filas.length - FILAS_EN_CHAT;
  return (
    <div className="h421-hang-tabla">
      <div className="h421-hang-tabla-titulo">📊 {t.titulo}</div>
      <div style={{ overflowX: "auto" }}>
        <table>
          <thead><tr>{t.columnas.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
          <tbody>{t.filas.slice(0, FILAS_EN_CHAT).map((f, i) => <tr key={i}>{f.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {restantes > 0 && <button className="h421-hang-tabla-mas" onClick={() => setGrande(true)}>Ver las {t.filas.length} filas →</button>}
      <Herramientas t={t} onGrande={() => setGrande(true)} onCorreo={() => setCorreo((c) => !c)} />
      {correo && <EnviarCorreo t={t} onCerrar={() => setCorreo(false)} />}
      {grande && createPortal(<VisorGrande t={t} onCerrar={() => setGrande(false)} />, document.body)}
    </div>
  );
}
