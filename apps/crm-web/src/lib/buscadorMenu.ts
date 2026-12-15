/**
 * Buscador de opciones del menú (Galaviz, 15/12): escribir "leche", "corte" o "inv" y llegar a la
 * pantalla sin recorrer las secciones. Busca por nombre, sección y palabras clave, sin importar
 * acentos ni mayúsculas.
 */

export interface OpcionBuscable {
  href: string;
  label: string;
  /** Sección o pantalla donde vive (se muestra como pista). */
  seccion: string;
  /** Sinónimos y cosas que la gente escribe para llegar aquí. */
  palabras?: string[];
}

export const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** Puntaje de una opción para el texto buscado (0 = no coincide). Gana el nombre sobre la palabra clave. */
export function puntaje(op: OpcionBuscable, texto: string): number {
  const q = normalizar(texto);
  if (!q) return 0;
  const nombre = normalizar(op.label);
  const palabras = (op.palabras ?? []).map(normalizar);
  const terminos = q.split(/\s+/).filter(Boolean);
  let total = 0;
  for (const t of terminos) {
    let mejor = 0;
    if (nombre.startsWith(t)) mejor = 100;
    else if (nombre.split(/\s+/).some((p) => p.startsWith(t))) mejor = 80;
    else if (nombre.includes(t)) mejor = 60;
    else if (palabras.some((p) => p.startsWith(t))) mejor = 45;
    else if (palabras.some((p) => p.includes(t))) mejor = 30;
    else if (normalizar(op.seccion).includes(t)) mejor = 15;
    if (!mejor) return 0; // todos los términos deben aparecer en algún lado
    total += mejor;
  }
  return total;
}

export function buscarOpciones<T extends OpcionBuscable>(opciones: T[], texto: string, max = 8): T[] {
  return opciones
    .map((op, i) => ({ op, i, p: puntaje(op, texto) }))
    .filter((x) => x.p > 0)
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .slice(0, max)
    .map((x) => x.op);
}

/** Avisa a una pantalla ya abierta que cambie de pestaña (p. ej. Reportes → Consumo de insumos):
 *  navegar a la misma ruta con otro ?vista= no vuelve a montar la página. */
export const EVENTO_VISTA = "h421-vista";
