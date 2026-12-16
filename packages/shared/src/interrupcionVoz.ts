/**
 * Interrumpir a The Hang (asistente del ERP) mientras habla.
 *
 * Galaviz (15/12): "cuando hable la IA deje de hablar y escuche lo que tenga que decir, a menos
 * que le diga que continúe". Mientras The Hang lee su respuesta el micrófono sigue abierto, y el
 * micrófono también oye su propia voz por las bocinas. Eso NO debe contar como interrupción.
 *
 * Primera versión (comparar palabras exactas) fallaba con cantidades: el texto dice "1.4 kg" o
 * "3,613 g", la voz lo lee "uno punto cuatro kilogramos" / "tres mil seiscientos trece gramos" y
 * el reconocimiento lo escribe de otra forma todavía; además el reconocimiento cambia algunas
 * palabras ("duplicado" → "duplicada"). Galaviz (15/12): "al hablar la IA él mismo se escucha y
 * lo escribe". Ahora:
 *  - números, unidades y palabras de relleno no cuentan para ningún lado;
 *  - las demás palabras se comparan de forma aproximada contra lo que está leyendo;
 *  - para cortarlo hacen falta al menos dos palabras nuevas, o una orden ("espera", "alto",
 *    "oye"…) que no venga en lo que está leyendo.
 * Funciones puras, sin navegador.
 */

export function palabrasDeVoz(texto: string): string[] {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

const RELLENO = new Set(
  (
    "a al ante con de del desde e el en entre es esta este esto estos esas eso hay la las le les lo los me mi mis o " +
    "para pero por que se si sea ser son su sus te tu tus u un una uno unos unas y ya yo ahi asi aqui como mas muy " +
    "no ni nos o sea pues entonces bueno eh ah este mmm"
  ).split(" "),
);
const NUMEROS = new Set(
  (
    "cero uno una dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete " +
    "dieciocho diecinueve veinte veinti veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete " +
    "veintiocho veintinueve treinta cuarenta cincuenta sesenta setenta ochenta noventa cien ciento cientos doscientos " +
    "doscientas trescientos trescientas cuatrocientos cuatrocientas quinientos quinientas seiscientos seiscientas " +
    "setecientos setecientas ochocientos ochocientas novecientos novecientas mil miles millon millones medio media " +
    "punto coma porciento cientos"
  ).split(" "),
);
const UNIDADES = new Set(
  (
    "kg kilo kilos kilogramo kilogramos g gr grs gramo gramos l lt lts litro litros ml mililitro mililitros pz pza pzas " +
    "pieza piezas unidad unidades pesos peso mxn"
  ).split(" "),
);
/** Palabras con las que alguien le pide que se calle. Cuentan solas si no vienen en lo que lee. */
const ORDENES = new Set("espera esperate esperame alto detente callate para oye oiga hey stop basta momento hang".split(" "));

function esNeutra(p: string): boolean {
  return /^\d+$/.test(p) || RELLENO.has(p) || NUMEROS.has(p) || UNIDADES.has(p) || p.length < 2;
}

function distancia(a: string, b: string): number {
  const fila = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let previa = fila[0];
    fila[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = fila[j];
      fila[j] = Math.min(fila[j] + 1, fila[j - 1] + 1, previa + (a[i - 1] === b[j - 1] ? 0 : 1));
      previa = temp;
    }
  }
  return fila[b.length];
}

/** ¿Se parece a alguna palabra de lo que está leyendo? (plurales, género, errores del reconocimiento) */
function estaEnLoLeido(p: string, leido: Set<string>): boolean {
  if (leido.has(p)) return true;
  for (const l of leido) {
    const corta = Math.min(p.length, l.length);
    if (corta >= 4) {
      let comun = 0;
      while (comun < corta && p[comun] === l[comun]) comun++;
      if (comun >= Math.min(5, corta)) return true;
    }
    if (p.length >= 4 && Math.abs(p.length - l.length) <= 2 && distancia(p, l) <= (p.length >= 7 ? 2 : 1)) return true;
  }
  return false;
}

/** Palabras de lo oído que no salen de lo que The Hang está leyendo (sin números ni relleno). */
export function palabrasNuevas(oido: string, hablado: string): string[] {
  const leido = new Set(palabrasDeVoz(hablado));
  return palabrasDeVoz(oido).filter((p) => !esNeutra(p) || (ORDENES.has(p) && !leido.has(p))).filter((p) => !estaEnLoLeido(p, leido));
}

/** ¿Lo oído es su propia voz (o solo ruido/números)? */
export function esEco(oido: string, hablado: string): boolean {
  return palabrasNuevas(oido, hablado).length === 0;
}

/** ¿La persona empezó a hablarle? Dos palabras nuevas, o una orden como "espera" u "oye". */
export function esVozDeLaPersona(oido: string, hablado: string): boolean {
  const nuevas = palabrasNuevas(oido, hablado);
  return nuevas.length >= 2 || nuevas.some((p) => ORDENES.has(p));
}

const CONTINUAR = new Set(["continua", "continue", "continuale", "sigue", "siguele", "seguir", "adelante", "prosigue"]);

/**
 * ¿Pidió que siga hablando? ("continúa", "sigue", "no, nada, continúa", "síguele por favor").
 * Solo frases cortas: "continúa con el reporte de ventas de ayer" es una pregunta nueva.
 */
export function pideContinuar(dicho: string): boolean {
  const p = palabrasDeVoz(dicho);
  if (p.length === 0 || p.length > 5) return false;
  return p.some((x) => CONTINUAR.has(x));
}
