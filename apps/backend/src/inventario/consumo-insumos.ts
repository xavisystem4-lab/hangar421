/**
 * Reporte "Consumo de insumos" (Antonio, 15/12: "¿en qué parte del sistema podría ver cuál es el
 * consumo de leche y de cuál tipo he tenido por mes, por sucursal?").
 *
 * Funciones puras: reciben los movimientos de inventario ya leídos y los agrupan por insumo,
 * sucursal y mes (en la zona horaria de la sucursal). Nada de Prisma aquí para poder probarlo.
 */

export interface MovimientoConsumo {
  sucursalId: string;
  insumoId: string;
  tipo: string;
  cantidad: number;
  motivo: string | null;
  createdAt: Date;
}

/** Lo que pasó con un insumo en un periodo. Todo en la unidad del insumo (g, ml, pz…). */
export interface CifrasConsumo {
  /** Lo que se fue en ventas (recetas), ya descontadas las cancelaciones. */
  ventas: number;
  /** Merma registrada (se tiró, se echó a perder…). */
  merma: number;
  /** Entradas: compras y entradas manuales, menos compras anuladas. */
  entradas: number;
  /** Salidas manuales que no son venta ni merma. */
  otrasSalidas: number;
}

export type Concepto = keyof CifrasConsumo | null;

/** A qué columna del reporte va cada movimiento. CONTEO, AJUSTE y traspasos no son consumo. */
export function conceptoDeMovimiento(tipo: string, motivo: string | null): { concepto: Concepto; signo: 1 | -1 } {
  const m = (motivo ?? "").trim().toLowerCase();
  switch (tipo) {
    case "SALIDA":
      if (m.startsWith("venta")) return { concepto: "ventas", signo: 1 };
      if (m.startsWith("anulación de compra") || m.startsWith("anulacion de compra")) return { concepto: "entradas", signo: -1 };
      return { concepto: "otrasSalidas", signo: 1 };
    case "ENTRADA":
      // Al cancelar un pedido se regresa lo que su receta había descontado.
      if (m.startsWith("cancelación del pedido") || m.startsWith("cancelacion del pedido")) return { concepto: "ventas", signo: -1 };
      return { concepto: "entradas", signo: 1 };
    case "MERMA":
      return { concepto: "merma", signo: 1 };
    default:
      return { concepto: null, signo: 1 };
  }
}

/** "2026-12" del instante en la zona horaria dada. */
export function mesEnZona(fecha: Date, zona: string): string {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: zona, year: "numeric", month: "2-digit" }).formatToParts(fecha);
  const anio = partes.find((p) => p.type === "year")?.value;
  const mes = partes.find((p) => p.type === "month")?.value;
  return `${anio}-${mes}`;
}

export interface FilaConsumo {
  insumoId: string;
  sucursalId: string;
  porMes: Record<string, CifrasConsumo>;
  total: CifrasConsumo;
}

const vacio = (): CifrasConsumo => ({ ventas: 0, merma: 0, entradas: 0, otrasSalidas: 0 });
const redondear = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Agrupa por (insumo, sucursal) y mes. `zonaDe` da la zona horaria de cada sucursal. Las filas
 * sin nada que reportar (solo conteos o ajustes) no salen. Devuelve también la lista de meses.
 */
export function agruparConsumo(movimientos: MovimientoConsumo[], zonaDe: (sucursalId: string) => string): { meses: string[]; filas: FilaConsumo[] } {
  const filas = new Map<string, FilaConsumo>();
  const meses = new Set<string>();
  for (const mov of movimientos) {
    const { concepto, signo } = conceptoDeMovimiento(mov.tipo, mov.motivo);
    if (!concepto) continue;
    const cantidad = Math.abs(Number(mov.cantidad) || 0) * signo;
    if (cantidad === 0) continue;
    const mes = mesEnZona(mov.createdAt, zonaDe(mov.sucursalId));
    meses.add(mes);
    const clave = `${mov.insumoId}|${mov.sucursalId}`;
    let fila = filas.get(clave);
    if (!fila) {
      fila = { insumoId: mov.insumoId, sucursalId: mov.sucursalId, porMes: {}, total: vacio() };
      filas.set(clave, fila);
    }
    const delMes = (fila.porMes[mes] ??= vacio());
    delMes[concepto] += cantidad;
    fila.total[concepto] += cantidad;
  }
  for (const fila of filas.values()) {
    for (const c of [fila.total, ...Object.values(fila.porMes)]) {
      c.ventas = redondear(c.ventas);
      c.merma = redondear(c.merma);
      c.entradas = redondear(c.entradas);
      c.otrasSalidas = redondear(c.otrasSalidas);
    }
  }
  return { meses: [...meses].sort(), filas: [...filas.values()] };
}
