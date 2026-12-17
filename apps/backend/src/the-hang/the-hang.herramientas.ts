/**
 * The Hang (agente del ERP, Galaviz 15/12): definición de las herramientas que puede usar el
 * modelo y utilidades puras (sin Prisma) para resolver sucursales, nombres y los enlaces que el
 * ERP muestra como botones. Todas las herramientas son de SOLO LECTURA.
 */

export const HERRAMIENTAS = [
  {
    name: "resumen_ventas",
    description: "Total vendido (solo pedidos cobrados), número de tickets, ticket promedio y desglose por método de pago en un rango de fechas.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "Fecha inicial AAAA-MM-DD (incluida)" },
        hasta: { type: "string", description: "Fecha final AAAA-MM-DD (incluida)" },
        sucursal: { type: "string", description: "Nombre de la sucursal. Omitir = la sucursal activa del usuario (o todas si está en 'Todas las sucursales')." },
      },
      required: ["desde", "hasta"],
    },
  },
  {
    name: "ventas_por_producto",
    description: "Productos vendidos (cantidad, importe y tickets, con variantes como leche o tamaño) en un rango de fechas. Se puede filtrar por nombre de producto o categoría.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "AAAA-MM-DD" },
        hasta: { type: "string", description: "AAAA-MM-DD" },
        sucursal: { type: "string" },
        producto: { type: "string", description: "Texto a buscar en el nombre o la categoría del producto (opcional)." },
      },
      required: ["desde", "hasta"],
    },
  },
  {
    name: "consumo_insumos",
    description: "Consumo de insumos por mes: lo que se fue en ventas según recetas (sin cancelaciones), la merma y las entradas/compras, en un rango de fechas. Se puede filtrar por nombre de insumo (p. ej. 'leche').",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "AAAA-MM-DD" },
        hasta: { type: "string", description: "AAAA-MM-DD" },
        sucursal: { type: "string" },
        insumo: { type: "string", description: "Texto a buscar en el nombre del insumo (opcional)." },
      },
      required: ["desde", "hasta"],
    },
  },
  {
    name: "existencias",
    description: "Existencia actual de insumos en el ERP (con mínimo), opcionalmente filtrado por nombre.",
    input_schema: {
      type: "object",
      properties: {
        sucursal: { type: "string" },
        insumo: { type: "string", description: "Texto a buscar en el nombre del insumo (opcional)." },
      },
    },
  },
  {
    name: "origen_clientes",
    description: "De dónde vienen los clientes: ventas cobradas agrupadas por el lugar de origen que la tablet le pregunta al cliente al cobrar (por ejemplo colonias, oficinas, escuelas o 'pasaba por aquí'), con número de ventas, importe y porcentaje, en un rango de fechas. Las ventas sin respuesta (antes de activar la pregunta, o de DiDi) salen como 'Sin dato'.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "AAAA-MM-DD" },
        hasta: { type: "string", description: "AAAA-MM-DD" },
        sucursal: { type: "string", description: "Nombre de la sucursal. Omitir = la sucursal activa (o todas)." },
      },
      required: ["desde", "hasta"],
    },
  },
] as const;

export type NombreHerramienta = (typeof HERRAMIENTAS)[number]["name"];

export const normalizar = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** ¿El texto buscado aparece en alguno de los campos? Todas las palabras deben aparecer. */
export function coincide(buscado: string | undefined, ...campos: (string | null | undefined)[]): boolean {
  const q = normalizar(buscado);
  if (!q) return true;
  const texto = campos.map(normalizar).join(" ");
  return q.split(/\s+/).every((t) => texto.includes(t));
}

export interface SucursalBasica { id: string; nombre: string }

/**
 * Sucursal que pide el modelo (por nombre o id). Devuelve `null` = todas las de la empresa.
 * Quien no es corporativo siempre queda en la suya, pida lo que pida.
 */
export function resolverSucursal(
  pedida: string | undefined,
  sucursales: SucursalBasica[],
  quien: { rol: string; sucursalId?: string },
  activa: string | null,
): { sucursalId: string | null; error?: string } {
  const corporativo = quien.rol === "ADMIN_CORPORATIVO";
  const propia = quien.sucursalId ?? activa ?? null;
  if (!corporativo) return { sucursalId: propia };
  const q = normalizar(pedida);
  if (!q) return { sucursalId: activa };
  if (/^(todas|ambas|las dos|consolidado|todas las sucursales)$/.test(q)) return { sucursalId: null };
  const encontrada = sucursales.find((s) => s.id === pedida) ?? sucursales.find((s) => coincide(q, s.nombre)) ?? sucursales.find((s) => normalizar(s.nombre).split(/\s+/).some((p) => q.includes(p) && p.length > 3));
  if (!encontrada) return { sucursalId: activa, error: `No encontré la sucursal "${pedida}". Sucursales: ${sucursales.map((s) => s.nombre).join(", ")}` };
  return { sucursalId: encontrada.id };
}

export const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Botón para abrir en el ERP el reporte que respondió la pregunta, con sus filtros. */
export function accionDeHerramienta(nombre: string, entrada: Record<string, unknown>): { etiqueta: string; href: string } | null {
  const desde = typeof entrada.desde === "string" && FECHA.test(entrada.desde) ? entrada.desde : null;
  const hasta = typeof entrada.hasta === "string" && FECHA.test(entrada.hasta) ? entrada.hasta : null;
  const rango = desde && hasta ? `&desde=${desde}&hasta=${hasta}` : "";
  switch (nombre) {
    case "resumen_ventas": return { etiqueta: "Abrir reporte de ventas", href: `/reportes?vista=ventas${rango}` };
    case "ventas_por_producto": return { etiqueta: "Abrir productos vendidos", href: `/reportes?vista=productos${rango}` };
    case "consumo_insumos": return { etiqueta: "Abrir consumo de insumos", href: `/reportes?vista=consumo${rango}` };
    case "existencias": return { etiqueta: "Abrir inventario", href: "/inventario" };
    case "origen_clientes": return { etiqueta: "Abrir origen de clientes", href: `/reportes?vista=origen${rango}` };
    default: return null;
  }
}

export interface TablaChat { titulo: string; columnas: string[]; filas: (string | number)[][]; mas?: number }

const pesos = (n: number) => `$${(Number(n) || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cant = (n: number, u = "") => `${(Number(n) || 0).toLocaleString("es-MX", { maximumFractionDigits: 1 })}${u ? ` ${u}` : ""}`;
const MAX_FILAS_TABLA = 500;

/** Resumen en tabla de lo que devolvió una herramienta, para "traer el reporte al chat". */
export function tablaDeResultado(nombre: string, r: any): TablaChat | null {
  if (!r || r.error) return null;
  const recorta = (filas: (string | number)[][]) => ({ filas: filas.slice(0, MAX_FILAS_TABLA), ...(filas.length > MAX_FILAS_TABLA ? { mas: filas.length - MAX_FILAS_TABLA } : {}) });
  const periodo = r.desde && r.hasta ? (r.desde === r.hasta ? r.desde : `${r.desde} al ${r.hasta}`) : "";
  switch (nombre) {
    case "resumen_ventas":
      return {
        titulo: `Ventas · ${r.sucursal} · ${periodo}`,
        columnas: ["Concepto", "Valor"],
        filas: [["Total vendido", pesos(r.total)], ["Tickets", r.tickets], ["Ticket promedio", pesos(r.ticketPromedio)],
          ...((r.porMetodo ?? []) as any[]).map((m) => [`  ${m.metodo}`, pesos(m.monto)])],
      };
    case "ventas_por_producto":
      return {
        titulo: `Productos vendidos · ${r.sucursal} · ${periodo}`,
        columnas: ["Producto", "Piezas", "Importe"],
        ...recorta(((r.productos ?? []) as any[]).map((p) => [p.nombre, p.cantidad, pesos(p.importe)])),
      };
    case "consumo_insumos": {
      const meses: string[] = r.meses ?? [];
      return {
        titulo: `Consumo de insumos · ${r.sucursal} · ${periodo}`,
        columnas: ["Insumo", "Sucursal", ...meses, "Total"],
        ...recorta(((r.insumos ?? []) as any[]).map((f) => [f.insumo, f.sucursal, ...meses.map((m) => (f.ventasPorMes?.[m] ? cant(f.ventasPorMes[m], f.unidad) : "—")), cant(f.total?.ventas, f.unidad)])),
      };
    }
    case "existencias":
      return {
        titulo: `Existencias · ${r.sucursal}`,
        columnas: ["Insumo", "Sucursal", "Existencia", "Mínimo"],
        ...recorta(((r.insumos ?? []) as any[]).map((f) => [f.insumo, f.sucursal ?? "", cant(f.existencia, f.unidad), cant(f.minimo, f.unidad)])),
      };
    case "origen_clientes":
      return {
        titulo: `Origen de clientes · ${r.sucursal} · ${periodo}`,
        columnas: r.porSucursal ? ["Origen", "Sucursal", "Ventas", "%", "Importe"] : ["Origen", "Ventas", "%", "Importe"],
        ...recorta(((r.origenes ?? []) as any[]).flatMap((f) => [
          r.porSucursal ? [f.origen, f.sucursal, f.ventas, `${f.porcentaje}%`, pesos(f.importe)] : [f.origen, f.ventas, `${f.porcentaje}%`, pesos(f.importe)],
          // Debajo de "Otro", lo que escribieron (sin % ni importe propio).
          ...((f.detalles ?? []) as any[]).map((d) => (r.porSucursal ? [`   · ${d.detalle}`, "", d.ventas, "", ""] : [`   · ${d.detalle}`, d.ventas, "", ""])),
        ])),
      };
    default:
      return null;
  }
}

/**
 * Agrupa las ventas por origen del cliente. El porcentaje se calcula sobre las ventas CON dato
 * ("Sin dato" no cuenta para el reparto: si casi nadie contestó, no debe aplastar a los demás).
 * Con varias sucursales, cada fila es origen + sucursal.
 */
export function agruparOrigenes(
  grupos: { sucursal: string; origen: string | null; detalle?: string | null; ventas: number; importe: number }[],
  porSucursal: boolean,
) {
  const mapa = new Map<string, { origen: string; sucursal: string; ventas: number; importe: number; detalles: { detalle: string; ventas: number }[] }>();
  for (const g of grupos) {
    const origen = g.origen?.trim() || "Sin dato";
    const clave = porSucursal ? `${origen}|${g.sucursal}` : origen;
    const f = mapa.get(clave) ?? { origen, sucursal: g.sucursal, ventas: 0, importe: 0, detalles: [] };
    f.ventas += g.ventas;
    // Lo que escribieron en "Otro": se suma por texto (sin importar mayúsculas).
    const det = g.detalle?.trim();
    if (det) {
      const d = f.detalles.find((x) => x.detalle.toLowerCase() === det.toLowerCase());
      if (d) d.ventas += g.ventas; else f.detalles.push({ detalle: det, ventas: g.ventas });
    }
    f.importe = Math.round((f.importe + g.importe) * 100) / 100;
    mapa.set(clave, f);
  }
  const filas = [...mapa.values()];
  const conDato = filas.filter((f) => f.origen !== "Sin dato").reduce((a, f) => a + f.ventas, 0);
  const sinDato = filas.filter((f) => f.origen === "Sin dato").reduce((a, f) => a + f.ventas, 0);
  const origenes = filas
    .map((f) => ({ ...f, detalles: f.detalles.sort((a, b) => b.ventas - a.ventas), porcentaje: f.origen === "Sin dato" || !conDato ? 0 : Math.round((f.ventas / conDato) * 1000) / 10 }))
    .sort((a, b) => (a.origen === "Sin dato" ? 1 : b.origen === "Sin dato" ? -1 : b.ventas - a.ventas));
  return { origenes, ventasConDato: conDato, ventasSinDato: sinDato, totalVentas: conDato + sinDato };
}

/** Lo que se le manda al modelo: las listas recortadas para no gastar de más (la tabla completa
 *  ya la ve el usuario en el chat). */
export function recortarParaModelo(r: any): any {
  if (!r || typeof r !== "object") return r;
  const copia = { ...r };
  for (const [k, v] of Object.entries(copia)) {
    if (Array.isArray(v) && v.length > 40) copia[k] = [...v.slice(0, 40), { nota: `…y ${v.length - 40} filas más (ordenadas por cantidad); el usuario las ve completas en la tabla` }];
  }
  return copia;
}
