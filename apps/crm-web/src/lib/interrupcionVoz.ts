/**
 * Interrumpir a The Hang mientras habla (Galaviz, 15/12: "cuando hable la IA deje de hablar y
 * escuche lo que tenga que decir, a menos que le diga que continúe hablando").
 *
 * Mientras The Hang lee su respuesta, el micrófono sigue abierto. El reto es que el micrófono
 * también oye la propia voz de The Hang por las bocinas: eso no debe contar como interrupción.
 * Estas funciones son puras para poder razonarlas sin navegador.
 */

export function palabras(texto: string): string[] {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9ñ\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * ¿Lo que oyó el micrófono es el eco de lo que The Hang está diciendo? Lo es si casi todas sus
 * palabras aparecen en el texto que se está leyendo.
 */
export function esEco(oido: string, hablado: string): boolean {
  const o = palabras(oido);
  if (o.length === 0) return true;
  const h = new Set(palabras(hablado));
  const coinciden = o.filter((p) => h.has(p)).length;
  return coinciden / o.length >= 0.6;
}

/** Suficiente para tomarlo como que la persona empezó a hablar (no un ruido suelto). */
export function esVozDeLaPersona(oido: string, hablado: string): boolean {
  const o = palabras(oido);
  const letras = o.join("").length;
  return letras >= 3 && !esEco(oido, hablado);
}

const CONTINUAR = new Set(["continua", "continue", "continuale", "sigue", "siguele", "seguir", "adelante", "prosigue"]);

/**
 * ¿Pidió que siga hablando? ("continúa", "sigue", "no, nada, continúa", "síguele por favor").
 * Solo frases cortas: "continúa con el reporte de ventas de ayer" es una pregunta nueva.
 */
export function pideContinuar(dicho: string): boolean {
  const p = palabras(dicho);
  if (p.length === 0 || p.length > 5) return false;
  return p.some((x) => CONTINUAR.has(x));
}
