/**
 * "¿De dónde viene el cliente?" — opción "Otro" con campo abierto.
 *
 * Galaviz (17/12): "en la opción de 'otro' deja ese campo abierto para que ellas escriban de dónde
 * viene en dado caso que no sea lo de la lista". El lugar elegido sigue siendo "Otro" (así el
 * reporte no se parte en una fila por cada cosa que escriban) y lo escrito viaja aparte como
 * `origenClienteDetalle`.
 */

export const MAX_DETALLE_ORIGEN = 60;

/** ¿Es la opción "Otro" de la lista? (Otro, Otros, Otra, "Otro lugar"…; sin importar acentos). */
export function esOrigenOtro(nombre: string | null | undefined): boolean {
  const n = String(nombre ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  return /^otr[oa]s?\b/.test(n);
}

/** Limpia lo que escribieron: espacios de más y largo máximo. Vacío → null. */
export function normalizarDetalleOrigen(texto: unknown): string | null {
  const t = String(texto ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_DETALLE_ORIGEN).trim();
  return t || null;
}
