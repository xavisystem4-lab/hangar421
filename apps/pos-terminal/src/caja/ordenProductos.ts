/**
 * Orden de los productos en los botones de Venta (Admin → Catálogo → ↕ Ordenar). Antonio
 * (Hangar, 14/12) pidió tener arriba las bebidas más vendidas y poder reacomodarlas. El orden es
 * del catálogo de la empresa (viaja al ERP como `producto.orden`), así que vale para todas las
 * tablets.
 */

export interface ProductoOrdenable {
  id: string;
  nombre: string;
  orden: number;
}

/** Más vendidos primero. Los empates (o los que no se han vendido) conservan el orden actual. */
export function ordenarPorVentas<T extends ProductoOrdenable>(productos: T[], ventas: Record<string, number>): T[] {
  return [...productos].sort(
    (a, b) => (ventas[b.id] ?? 0) - (ventas[a.id] ?? 0) || a.orden - b.orden || a.nombre.localeCompare(b.nombre),
  );
}

/** Mueve un producto una posición arriba (-1) o abajo (+1). Fuera de rango no cambia nada. */
export function moverProducto<T>(lista: T[], indice: number, delta: -1 | 1): T[] {
  const destino = indice + delta;
  if (indice < 0 || indice >= lista.length || destino < 0 || destino >= lista.length) return lista;
  const copia = [...lista];
  [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
  return copia;
}

/**
 * Número de orden para cada producto según su posición (10, 20, 30…). Con huecos de 10 un
 * producto nuevo puede quedar entre dos sin renumerar todo. Solo regresa los que cambian.
 */
export function nuevosOrdenes(lista: ProductoOrdenable[]): { id: string; orden: number }[] {
  return lista
    .map((p, i) => ({ id: p.id, orden: (i + 1) * 10, antes: p.orden }))
    .filter((x) => x.orden !== x.antes)
    .map(({ id, orden }) => ({ id, orden }));
}
