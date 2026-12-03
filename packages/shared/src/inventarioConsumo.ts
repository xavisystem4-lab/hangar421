/**
 * Qué consume del inventario una venta — regla única para el ERP y para la tablet.
 *
 * El consumo de un renglón es la receta FIJA del producto (café, vaso) más la receta de cada
 * OPCIÓN de modificador elegida (leche de avena, shot extra), todo por la cantidad del renglón.
 *
 * Existe porque listar las cinco leches en la receta del Latte hacía que cada venta descontara
 * las cinco: la leche no es del producto, es de la opción que eligió el cliente.
 */

export interface LineaReceta {
  insumoId: string;
  cantidad: number;
}

export interface ItemParaConsumo {
  productoId: string;
  cantidad: number;
  /** Opciones de modificador elegidas en ESTE renglón; repetidas consumen varias veces. */
  modificadores?: { opcionModificadorId: string }[];
  /**
   * Leche que lleva ESTA bebida (ver lechePorBebida.ts). En las opciones de `opcionIds` (la leche
   * elegida) su línea principal —la de más cantidad: la leche; una proteína u otro extra se queda
   * igual— se cambia por `gramos` en vez de los 240 g fijos de la receta de la opción.
   */
  leche?: { gramos: number; opcionIds: string[]; insumoPorOmision?: string } | null;
}

export interface RecetasDisponibles {
  /** Receta fija por producto. */
  porProducto: Record<string, LineaReceta[]>;
  /** Receta por opción de modificador. */
  porOpcion: Record<string, LineaReceta[]>;
  /**
   * Receta de las PREPARACIONES que se hacen en la casa (Cold foam blue matcha = 35 g de crema
   * batida + 15 g de agave + 2 g de blue matcha), por UNA unidad de la preparación. Una
   * preparación se usa como cualquier insumo en otras recetas, y al vender se descuentan sus
   * ingredientes, no la preparación.
   */
  porPreparacion?: Record<string, LineaReceta[]>;
  /**
   * Receta de una opción PROPIA de un producto (clave `claveOpcionProducto(productoId, opcionId)`).
   * Si existe, MANDA sobre la receta general de la opción solo en ese producto: cambiar «Leche
   * de avena» en el Matcha ya no cambia el Latte ni los demás que usan la misma opción.
   */
  porOpcionProducto?: Record<string, LineaReceta[]>;
}

/** Clave de `porOpcionProducto`. */
export function claveOpcionProducto(productoId: string, opcionModificadorId: string): string {
  return `${productoId}|${opcionModificadorId}`;
}

/** Hasta cuántos niveles se abre una preparación dentro de otra (una salsa dentro de un relleno). */
export const PROFUNDIDAD_MAX_PREPARACION = 5;

/**
 * Cambia cada preparación por sus ingredientes (× la cantidad usada), en cascada. Lo que no es
 * preparación se queda igual. Un ciclo (A lleva B y B lleva A) o pasarse de profundidad deja la
 * línea como insumo normal en vez de colgarse: el ERP ya impide guardar ciclos, esto es la red.
 */
export function expandirPreparaciones(
  lineas: LineaReceta[],
  porPreparacion: Record<string, LineaReceta[]> | undefined,
): LineaReceta[] {
  if (!porPreparacion || Object.keys(porPreparacion).length === 0) return lineas;
  const salida: LineaReceta[] = [];
  const abrir = (insumoId: string, cantidad: number, camino: string[]) => {
    const receta = porPreparacion[insumoId];
    if (!receta || receta.length === 0 || camino.includes(insumoId) || camino.length >= PROFUNDIDAD_MAX_PREPARACION) {
      salida.push({ insumoId, cantidad });
      return;
    }
    for (const r of receta) abrir(r.insumoId, r.cantidad * cantidad, [...camino, insumoId]);
  };
  for (const l of lineas) abrir(l.insumoId, l.cantidad, []);
  return salida;
}

/**
 * ¿Guardar esta receta en la preparación crearía un ciclo? (Cold foam lleva Crema y Crema lleva
 * Cold foam.) Se revisa antes de guardar para que nunca llegue a la base.
 */
export function creaCicloDePreparacion(
  preparacionId: string,
  ingredientes: string[],
  porPreparacion: Record<string, LineaReceta[]>,
): boolean {
  const visitados = new Set<string>();
  const pendientes = [...ingredientes];
  while (pendientes.length > 0) {
    const id = pendientes.pop()!;
    if (id === preparacionId) return true;
    if (visitados.has(id)) continue;
    visitados.add(id);
    for (const r of porPreparacion[id] ?? []) pendientes.push(r.insumoId);
  }
  return false;
}

/** 4 decimales, como la columna de existencias: en gramos y mililitros el redondeo a 2 perdería
 *  fracciones reales de receta. */
function redondear4(n: number): number {
  return Math.round((n + Number.EPSILON) * 10_000) / 10_000;
}

/** Cambia la línea principal (la de más cantidad) de la receta de una leche por `gramos`. */
function conLeche(lineas: LineaReceta[], gramos: number): LineaReceta[] {
  if (lineas.length === 0 || !(gramos >= 0)) return lineas;
  let principal = 0;
  lineas.forEach((l, i) => { if (l.cantidad > lineas[principal].cantidad) principal = i; });
  return lineas.map((l, i) => (i === principal ? { insumoId: l.insumoId, cantidad: gramos } : l));
}

/**
 * Suma, insumo por insumo, lo que consumen los renglones de una venta. El resultado sale ordenado
 * por insumoId para que dos cálculos de la misma venta sean idénticos (y comparables en pruebas).
 */
export function consumoDeVenta(items: ItemParaConsumo[], recetas: RecetasDisponibles): LineaReceta[] {
  const porInsumo = new Map<string, number>();
  const sumar = (insumoId: string, cantidadUnitaria: number, veces: number) => {
    if (!(cantidadUnitaria > 0) || !(veces > 0)) return;
    porInsumo.set(insumoId, (porInsumo.get(insumoId) ?? 0) + cantidadUnitaria * veces);
  };

  const abrir = (lineas: LineaReceta[]) => expandirPreparaciones(lineas, recetas.porPreparacion);
  for (const item of items) {
    for (const r of abrir(recetas.porProducto[item.productoId] ?? [])) sumar(r.insumoId, r.cantidad, item.cantidad);
    // Bebida con leche vendida sin elegir leche: la leche por omisión con los gramos de la bebida.
    if (item.leche && item.leche.opcionIds.length === 0 && item.leche.insumoPorOmision) {
      for (const r of abrir([{ insumoId: item.leche.insumoPorOmision, cantidad: item.leche.gramos }])) sumar(r.insumoId, r.cantidad, item.cantidad);
    }
    for (const m of item.modificadores ?? []) {
      let lineas =
        recetas.porOpcionProducto?.[claveOpcionProducto(item.productoId, m.opcionModificadorId)] ??
        recetas.porOpcion[m.opcionModificadorId] ??
        [];
      if (item.leche && item.leche.opcionIds.includes(m.opcionModificadorId)) lineas = conLeche(lineas, item.leche.gramos);
      for (const r of abrir(lineas)) sumar(r.insumoId, r.cantidad, item.cantidad);
    }
  }

  return [...porInsumo.entries()]
    .map(([insumoId, cantidad]) => ({ insumoId, cantidad: redondear4(cantidad) }))
    .sort((a, b) => a.insumoId.localeCompare(b.insumoId));
}

export interface GrupoParaOmision {
  nombre: string;
  obligatorio: boolean;
  tipo: string;
  opciones: { id: string; orden: number; activo?: boolean }[];
}

/**
 * Opciones que se usan para el INVENTARIO cuando a un renglón le falta una opción obligatoria:
 * la primera (menor orden) de cada grupo obligatorio de selección única sin nada elegido.
 *
 * Pasaba con los pedidos de DiDi, que llegan sin opciones: un Pumpkin Spice Latte no elegía
 * "Caliente / Fría" y no se descontaba ni el vaso ni la tapa (salen de esa opción). Los grupos
 * de leche se dejan fuera: esos los cubre la leche por omisión con los gramos de la bebida.
 */
export function opcionesObligatoriasPorOmision(grupos: GrupoParaOmision[], elegidas: string[]): string[] {
  const yaElegidas = new Set(elegidas);
  const salida: string[] = [];
  for (const g of grupos) {
    if (!g.obligatorio || g.tipo !== "SELECCION_UNICA" || /leche/i.test(g.nombre)) continue;
    const activas = g.opciones.filter((o) => o.activo !== false);
    if (activas.length === 0 || activas.some((o) => yaElegidas.has(o.id))) continue;
    salida.push([...activas].sort((a, b) => a.orden - b.orden)[0].id);
  }
  return salida;
}

/** Agrupa filas planas (como vienen de la base) en el mapa que espera `consumoDeVenta`. */
export function agruparRecetas(
  filasProducto: { productoId: string; insumoId: string; cantidad: number }[],
  filasOpcion: { opcionModificadorId: string; insumoId: string; cantidad: number }[],
  filasPreparacion: { preparacionId: string; insumoId: string; cantidad: number }[] = [],
  filasOpcionProducto: { productoId: string; opcionModificadorId: string; insumoId: string; cantidad: number }[] = [],
): RecetasDisponibles {
  const porProducto: Record<string, LineaReceta[]> = {};
  const porOpcion: Record<string, LineaReceta[]> = {};
  const porPreparacion: Record<string, LineaReceta[]> = {};
  for (const f of filasProducto) (porProducto[f.productoId] ??= []).push({ insumoId: f.insumoId, cantidad: Number(f.cantidad) });
  for (const f of filasOpcion) (porOpcion[f.opcionModificadorId] ??= []).push({ insumoId: f.insumoId, cantidad: Number(f.cantidad) });
  for (const f of filasPreparacion) (porPreparacion[f.preparacionId] ??= []).push({ insumoId: f.insumoId, cantidad: Number(f.cantidad) });
  const porOpcionProducto: Record<string, LineaReceta[]> = {};
  for (const f of filasOpcionProducto) {
    (porOpcionProducto[claveOpcionProducto(f.productoId, f.opcionModificadorId)] ??= []).push({ insumoId: f.insumoId, cantidad: Number(f.cantidad) });
  }
  return { porProducto, porOpcion, porPreparacion, porOpcionProducto };
}
