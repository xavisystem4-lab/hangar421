import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { EstadoPedido } from "@hangar421/shared";
import { PrismaService } from "../prisma/prisma.service";
import { ReportesService } from "../reportes/reportes.service";
import { InventarioService } from "../inventario/inventario.service";
import { hoyEnZona, limiteDelDia } from "../pedidos/ventas-consulta";
import { CorreoService } from "../correo/correo.service";
import { FECHA, HERRAMIENTAS, accionDeHerramienta, coincide, recortarParaModelo, resolverSucursal, tablaDeResultado, type SucursalBasica, type TablaChat } from "./the-hang.herramientas";

export interface Solicitante { empresaId: string; sucursalId?: string; rol: string }
export interface MensajeChat { rol: "usuario" | "the-hang"; texto: string }
/** Adjunto del mensaje actual. El ERP ya lo prepara: fotos reducidas a JPEG, videos convertidos
 *  en unos cuadros (fotos), hojas de cálculo y textos convertidos a texto. */
export interface Adjunto {
  tipo: "imagen" | "pdf" | "texto";
  nombre: string;
  mediaType?: string;
  /** base64 sin el prefijo data: (imagen y pdf). */
  datos?: string;
  /** Contenido para tipo "texto". */
  texto?: string;
}
export const MAX_ADJUNTOS = 8;
const TIPOS_IMAGEN = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_BASE64 = 6_000_000; // ~4.5 MB por archivo
const MAX_TEXTO_ADJUNTO = 80_000;

/** Bloques de contenido para la API a partir de los adjuntos (valida tipo y tamaño). */
export function bloquesDeAdjuntos(adjuntos: Adjunto[] | undefined): unknown[] {
  const lista = Array.isArray(adjuntos) ? adjuntos : [];
  if (lista.length > MAX_ADJUNTOS) throw new BadRequestException(`Máximo ${MAX_ADJUNTOS} archivos por mensaje`);
  return lista.map((a) => {
    const nombre = String(a?.nombre ?? "archivo").slice(0, 120);
    if (a?.tipo === "texto") {
      return { type: "text", text: `Archivo adjunto "${nombre}":\n${String(a.texto ?? "").slice(0, MAX_TEXTO_ADJUNTO)}` };
    }
    const datos = String(a?.datos ?? "");
    if (!datos || datos.length > MAX_BASE64 || !/^[A-Za-z0-9+/=\s]+$/.test(datos.slice(0, 200))) {
      throw new BadRequestException(`El archivo "${nombre}" está vacío o es demasiado grande`);
    }
    if (a.tipo === "imagen") {
      if (!TIPOS_IMAGEN.includes(String(a.mediaType))) throw new BadRequestException(`Formato de imagen no soportado en "${nombre}"`);
      return { type: "image", source: { type: "base64", media_type: a.mediaType, data: datos } };
    }
    if (a.tipo === "pdf") return { type: "document", source: { type: "base64", media_type: "application/pdf", data: datos } };
    throw new BadRequestException(`Tipo de archivo no soportado en "${nombre}"`);
  });
}

export interface RespuestaTheHang { respuesta: string; acciones: { etiqueta: string; href: string }[]; tablas: TablaChat[] }

type Bloque = { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> };
type MensajeApi = { role: "user" | "assistant"; content: string | unknown[] };

export const MAX_MENSAJE = 1000;
export const MAX_TEXTO_VOZ = 1500;
const INSTRUCCIONES_VOZ =
  "Habla en español de México como un chavo joven de unos 17 años: alegre, buena onda, relajado y muy natural, " +
  "con ritmo fluido y conversacional, como si platicaras con un amigo del trabajo. Pronuncia bien cantidades y pesos.";
const MAX_HISTORIAL = 10;
const MAX_VUELTAS = 6;

/**
 * The Hang: el agente del ERP. Recibe una pregunta en lenguaje natural ("ventas del latte del 1
 * al 15 de diciembre", "consumo de leche de noviembre en Mecánicos"), consulta los datos con
 * herramientas de solo lectura y responde en español con los números y un botón al reporte.
 *
 * Usa la API de Anthropic con `fetch` (sin SDK, como el resto de la infraestructura propia).
 * Sin ANTHROPIC_API_KEY responde 503 con un mensaje claro.
 */
@Injectable()
export class TheHangService {
  private readonly log = new Logger("TheHang");
  /** Se puede reemplazar en pruebas. */
  llamarModelo: (cuerpo: Record<string, unknown>) => Promise<{ content: Bloque[]; stop_reason: string }> = (c) => this.llamarApi(c);

  constructor(private prisma: PrismaService, private reportes: ReportesService, private inventario: InventarioService, private correo: CorreoService) {}

  get configurado() {
    return !!process.env.ANTHROPIC_API_KEY;
  }

  /** Voz con IA (OpenAI). Sin OPENAI_API_KEY el ERP usa la voz del navegador. */
  get vozIA() {
    return !!process.env.OPENAI_API_KEY;
  }

  /**
   * Convierte una respuesta en audio MP3 con voz de chavo joven (Galaviz, 15/12: "más natural,
   * como adolescente, más fluido"). gpt-4o-mini-tts acepta instrucciones de estilo; cuesta
   * ~1.5 centavos de dólar por minuto. El ERP cae a la voz del navegador si esto falla.
   */
  async voz(texto: string): Promise<Buffer> {
    const clave = process.env.OPENAI_API_KEY;
    if (!clave) throw new ServiceUnavailableException("La voz con IA no está activada (falta OPENAI_API_KEY).");
    const limpio = String(texto ?? "").replace(/\*\*/g, "").replace(/\p{Extended_Pictographic}/gu, "").trim().slice(0, MAX_TEXTO_VOZ);
    if (!limpio) throw new BadRequestException("No hay texto que decir");
    const resp = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: { Authorization: `Bearer ${clave}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.THE_HANG_VOZ_MODELO || "gpt-4o-mini-tts",
        voice: process.env.THE_HANG_VOZ || "ash",
        input: limpio,
        instructions: INSTRUCCIONES_VOZ,
        response_format: "mp3",
      }),
    });
    if (!resp.ok) {
      const detalle = await resp.text().catch(() => "");
      this.log.error(`OpenAI voz ${resp.status}: ${detalle.slice(0, 300)}`);
      throw new ServiceUnavailableException("La voz con IA no respondió.");
    }
    return Buffer.from(await resp.arrayBuffer());
  }

  async preguntar(datos: { mensaje: string; historial?: MensajeChat[]; sucursalId?: string | null; adjuntos?: Adjunto[]; modoVoz?: boolean }, quien: Solicitante): Promise<RespuestaTheHang> {
    const adjuntos = bloquesDeAdjuntos(datos.adjuntos);
    const mensaje = String(datos.mensaje ?? "").trim() || (adjuntos.length ? "Revisa lo que te adjunto." : "");
    if (!mensaje) throw new BadRequestException("Escribe qué necesitas");
    if (mensaje.length > MAX_MENSAJE) throw new BadRequestException(`Máximo ${MAX_MENSAJE} caracteres`);

    const sucursales = await this.prisma.sucursal.findMany({
      where: { empresaId: quien.empresaId },
      select: { id: true, nombre: true, timezone: true },
      orderBy: { nombre: "asc" },
    });
    const activa = datos.sucursalId && sucursales.some((s) => s.id === datos.sucursalId) ? datos.sucursalId : null;
    const zona = sucursales.find((s) => s.id === (activa ?? quien.sucursalId))?.timezone ?? sucursales[0]?.timezone ?? "America/Mexico_City";
    const hoy = hoyEnZona(zona);

    const mensajes: MensajeApi[] = [
      ...(datos.historial ?? []).slice(-MAX_HISTORIAL)
        .filter((m) => m && typeof m.texto === "string" && m.texto.trim())
        .map((m): MensajeApi => ({ role: m.rol === "usuario" ? "user" : "assistant", content: m.texto.slice(0, 4000) })),
      { role: "user", content: adjuntos.length ? [...adjuntos, { type: "text", text: mensaje }] : mensaje },
    ];
    // La API exige empezar con el usuario y alternar; se descarta lo que no cumpla.
    while (mensajes.length && mensajes[0].role !== "user") mensajes.shift();

    const sistema = [
      "Eres The Hang, el asistente del ERP de HANGAR 421 (cafetería con sucursales en Mexicali).",
      "Respondes SIEMPRE en español, breve y directo, con los números que te pidieron (cantidades con unidad, importes en pesos MXN con formato $1,234.50).",
      "Usa las herramientas para consultar datos reales; nunca inventes cifras. Si algo no está en los datos, dilo.",
      `Hoy es ${hoy} (zona ${zona}). Interpreta fechas relativas ("ayer", "la semana pasada", "noviembre", "del 1 al 15") con esa referencia. Si no dan año, usa el más reciente que ya pasó.`,
      `Sucursales: ${sucursales.map((s) => s.nombre).join(", ")}.`,
      activa
        ? `El usuario tiene activa la sucursal ${sucursales.find((s) => s.id === activa)?.nombre}; úsala salvo que pida otra o todas.`
        : quien.rol === "ADMIN_CORPORATIVO" ? "El usuario está viendo todas las sucursales." : "",
      "Para leches: el consumo está en insumos (Leche entera, Deslactosada, Avena, Almendra…). Las variantes de un producto (tamaño, leche) aparecen en ventas_por_producto.",
      "El usuario puede adjuntar fotos (conteos físicos, tickets, facturas, pantallas), cuadros de un video, PDFs y hojas de cálculo convertidas a texto: léelos con cuidado y, si lo piden, compáralos con los datos del ERP.",
      "El ERP ya le muestra al usuario una tabla con los datos que consultaste: en tu respuesta da el resumen y lo importante (totales, lo más alto, comparaciones), sin repetir fila por fila. Usa listas cortas con guiones cuando ayude. No uses tablas ni encabezados. Solo puedes consultar, no modificar nada.",
      datos.modoVoz
        ? "MODO CONVERSACIÓN POR VOZ: tu respuesta se leerá en voz alta. Contesta como un chavo joven, buena onda y natural (español de México, sin groserías), en 1 a 3 frases cortas, sin listas, sin asteriscos ni símbolos, con cantidades fáciles de decir (\"dos mil seiscientos pesos\" puede ir como $2,600)."
        : "",
    ].filter(Boolean).join("\n");

    const acciones = new Map<string, { etiqueta: string; href: string }>();
    const tablas = new Map<string, TablaChat>();
    for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
      const r = await this.llamarModelo({
        model: process.env.THE_HANG_MODELO || "claude-sonnet-5-5",
        max_tokens: 1200,
        system: sistema,
        tools: HERRAMIENTAS,
        messages: mensajes,
      });
      const usos = r.content.filter((b) => b.type === "tool_use");
      if (r.stop_reason !== "tool_use" || usos.length === 0) {
        const texto = r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
        return { respuesta: texto || "No encontré una respuesta. ¿Me lo dices de otra forma?", acciones: [...acciones.values()].slice(0, 3), tablas: [...tablas.values()].slice(-3) };
      }
      mensajes.push({ role: "assistant", content: r.content });
      const resultados = [];
      for (const uso of usos) {
        const entrada = uso.input ?? {};
        let contenido: string;
        try {
          const resultado = await this.ejecutar(uso.name as string, entrada, { sucursales, quien, activa, zona });
          contenido = JSON.stringify(recortarParaModelo(resultado));
          const tabla = tablaDeResultado(uso.name as string, resultado);
          if (tabla) tablas.set(tabla.titulo, tabla);
          const a = accionDeHerramienta(uso.name as string, entrada);
          if (a) acciones.set(a.href, a);
        } catch (e: any) {
          contenido = JSON.stringify({ error: e?.message ?? "No se pudo consultar" });
        }
        resultados.push({ type: "tool_result", tool_use_id: uso.id, content: contenido.slice(0, 30_000) });
      }
      mensajes.push({ role: "user", content: resultados });
    }
    return { respuesta: "La consulta se hizo muy larga. ¿La puedes dividir en partes?", acciones: [...acciones.values()].slice(0, 3), tablas: [...tablas.values()].slice(-3) };
  }

  /**
   * Manda por correo una tabla que trajo The Hang. El PDF y el Excel los arma el navegador (igual
   * que los demás reportes del ERP) y llegan en base64; el cuerpo lleva la tabla en HTML.
   */
  async enviarReporte(datos: { destinatarios: string | string[]; tabla: TablaChat; nota?: string; pdf?: string; excel?: string }, quien: Solicitante) {
    const destinatarios = CorreoService.normalizarDestinatarios(datos.destinatarios);
    if (destinatarios.length === 0) throw new BadRequestException("Escribe al menos un correo válido");
    if (destinatarios.length > 5) throw new BadRequestException("Máximo 5 destinatarios");
    const t = datos.tabla;
    if (!t?.titulo || !Array.isArray(t.columnas) || !Array.isArray(t.filas)) throw new BadRequestException("No hay reporte que enviar");
    const archivo = nombreArchivo(t.titulo);
    const adjuntos = [
      ...(datos.pdf ? [{ nombre: `${archivo}.pdf`, contenidoBase64: base64Valido(datos.pdf), tipo: "application/pdf" }] : []),
      ...(datos.excel ? [{ nombre: `${archivo}.xlsx`, contenidoBase64: base64Valido(datos.excel), tipo: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }] : []),
    ];
    const e = escaparHtml;
    const nota = String(datos.nota ?? "").trim().slice(0, 1000);
    const html = `<div style="font-family:Arial,sans-serif;color:#0b1e33">
<h2 style="margin:0 0 4px">HANGAR 421 · ${e(t.titulo)}</h2>
<p style="margin:0 0 14px;color:#64748b;font-size:13px">Reporte traído por The Hang, el asistente del ERP.</p>
${nota ? `<p style="margin:0 0 14px">${e(nota).replace(/\n/g, "<br>")}</p>` : ""}
<table style="border-collapse:collapse;font-size:13px">
<thead><tr>${t.columnas.map((c) => `<th style="text-align:left;padding:6px 10px;background:#0b1e33;color:#fff">${e(c)}</th>`).join("")}</tr></thead>
<tbody>${t.filas.slice(0, 500).map((f, i) => `<tr style="background:${i % 2 ? "#f6f7f8" : "#fff"}">${f.map((v) => `<td style="padding:5px 10px;border-bottom:1px solid #e5e7eb">${e(v)}</td>`).join("")}</tr>`).join("")}</tbody>
</table>
<p style="margin-top:18px;color:#94a3b8;font-size:11px">HANGAR 421 ERP · Desarrollado por SoftGala</p></div>`;
    const texto = [`HANGAR 421 · ${t.titulo}`, nota, "", t.columnas.join(" | "), ...t.filas.slice(0, 500).map((f) => f.join(" | "))].filter((l) => l !== undefined).join("\n");
    return this.correo.enviar({ destinatarios, asunto: `HANGAR 421 · ${t.titulo}`, html, texto, adjuntos }, quien.empresaId);
  }

  /** Ejecuta una herramienta con los permisos de quien pregunta. */
  private async ejecutar(nombre: string, e: Record<string, any>, ctx: { sucursales: (SucursalBasica & { timezone: string | null })[]; quien: Solicitante; activa: string | null; zona: string }) {
    const suc = resolverSucursal(e.sucursal, ctx.sucursales, ctx.quien, ctx.activa);
    if (suc.error) return { error: suc.error };
    const nombreSuc = suc.sucursalId ? ctx.sucursales.find((s) => s.id === suc.sucursalId)?.nombre : "Todas las sucursales";
    const rango = () => {
      if (!FECHA.test(e.desde ?? "") || !FECHA.test(e.hasta ?? "")) throw new Error("Fechas en formato AAAA-MM-DD");
      return { desde: limiteDelDia(e.desde, ctx.zona, "inicio"), hasta: limiteDelDia(e.hasta, ctx.zona, "fin") };
    };
    switch (nombre) {
      case "resumen_ventas": {
        const { desde, hasta } = rango();
        const where = { empresaId: ctx.quien.empresaId, ...(suc.sucursalId ? { sucursalId: suc.sucursalId } : {}), estado: EstadoPedido.COBRADO, createdAt: { gte: desde, lte: hasta } };
        const [agg, metodos] = await Promise.all([
          this.prisma.pedido.aggregate({ where, _sum: { total: true }, _count: { _all: true } }),
          this.prisma.pago.groupBy({ by: ["metodo"], where: { pedido: where }, _sum: { monto: true }, _count: true }),
        ]);
        const total = Number(agg._sum.total ?? 0);
        return {
          sucursal: nombreSuc, desde: e.desde, hasta: e.hasta, total, tickets: agg._count._all,
          ticketPromedio: agg._count._all ? Math.round((total / agg._count._all) * 100) / 100 : 0,
          porMetodo: metodos.map((m) => ({ metodo: m.metodo, monto: Number(m._sum.monto ?? 0), pagos: m._count })),
        };
      }
      case "ventas_por_producto": {
        const { desde, hasta } = rango();
        const filas = await this.reportes.ventasPorProducto(ctx.quien.empresaId, desde, hasta, suc.sucursalId ?? undefined);
        const filtradas = filas.filter((f) => coincide(e.producto, f.nombre, f.categoria, f.subcategoria)).sort((a, b) => b.cantidad - a.cantidad);
        return {
          sucursal: nombreSuc, desde: e.desde, hasta: e.hasta, productosDistintos: filtradas.length,
          totalPiezas: filtradas.reduce((s, f) => s + f.cantidad, 0),
          totalImporte: Math.round(filtradas.reduce((s, f) => s + f.importe, 0) * 100) / 100,
          productos: filtradas.map((f) => ({ nombre: f.nombre, categoria: f.categoria, cantidad: f.cantidad, importe: f.importe, tickets: f.tickets, variantes: f.variantes.slice(0, 8) })),
        };
      }
      case "consumo_insumos": {
        rango();
        const r = await this.inventario.consumoInsumos({ empresaId: ctx.quien.empresaId, sucursalIds: suc.sucursalId ? [suc.sucursalId] : [], desde: e.desde, hasta: e.hasta });
        const filas = r.filas.filter((f) => coincide(e.insumo, f.insumo));
        return {
          sucursal: nombreSuc, desde: r.rango.desde, hasta: r.rango.hasta, meses: r.meses,
          insumos: filas.map((f) => ({
            insumo: f.insumo, sucursal: f.sucursal, unidad: f.unidad,
            empaque: f.presentacionNombre && f.presentacionCantidad ? `${f.presentacionNombre} de ${f.presentacionCantidad} ${f.unidad}` : null,
            ventasPorMes: Object.fromEntries(Object.entries(f.porMes).map(([m, c]) => [m, c.ventas])),
            total: f.total,
          })),
        };
      }
      case "existencias": {
        const ids = suc.sucursalId ? [suc.sucursalId] : ctx.sucursales.map((s) => s.id);
        const filas = await this.prisma.inventarioSucursal.findMany({
          where: { sucursalId: { in: ids } },
          select: { sucursalId: true, existencia: true, minimo: true, insumo: { select: { nombre: true, unidadMedida: true } } },
        });
        return {
          sucursal: nombreSuc,
          insumos: filas.filter((f) => coincide(e.insumo, f.insumo.nombre)).map((f) => ({
            insumo: f.insumo.nombre, sucursal: ctx.sucursales.find((s) => s.id === f.sucursalId)?.nombre, existencia: Number(f.existencia), minimo: Number(f.minimo), unidad: f.insumo.unidadMedida,
          })),
        };
      }
      default:
        return { error: `Herramienta desconocida: ${nombre}` };
    }
  }

  private async llamarApi(cuerpo: Record<string, unknown>) {
    const clave = process.env.ANTHROPIC_API_KEY;
    if (!clave) throw new ServiceUnavailableException("The Hang todavía no está activado: falta la clave de la IA (ANTHROPIC_API_KEY) en el servidor.");
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": clave, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(cuerpo),
    });
    if (!resp.ok) {
      const detalle = await resp.text().catch(() => "");
      this.log.error(`Anthropic ${resp.status}: ${detalle.slice(0, 300)}`);
      throw new ServiceUnavailableException(resp.status === 429 ? "The Hang está muy ocupado, intenta en un momento." : "The Hang no pudo responder ahora. Intenta de nuevo.");
    }
    return (await resp.json()) as { content: Bloque[]; stop_reason: string };
  }
}

const escaparHtml = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const nombreArchivo = (titulo: string) =>
  titulo.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, "-").replace(/-+/g, "-").toLowerCase().slice(0, 80) || "reporte";
function base64Valido(b: string): string {
  const limpio = String(b).replace(/^data:[^,]*,/, "");
  if (limpio.length > 6_000_000 || !/^[A-Za-z0-9+/=]+$/.test(limpio.slice(0, 500))) throw new BadRequestException("Archivo adjunto inválido o demasiado grande");
  return limpio;
}
