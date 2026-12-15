import { createHmac, randomBytes, timingSafeEqual } from "crypto";

/**
 * Envío por la API de Gmail (HTTPS) — Galaviz, 15/12.
 *
 * Railway, en el plan Hobby, bloquea el SMTP de salida (puertos 25, 465, 587 y 2525), así que la
 * contraseña de aplicación de Gmail nunca llega a conectar. La API de Gmail va por HTTPS (443),
 * es gratuita y sigue saliendo de la misma cuenta. La empresa la autoriza una vez con "Conectar
 * con Google" en Admin → Correo; aquí solo hay funciones puras (URL, firma del `state`, MIME).
 */

export const ALCANCES_GMAIL = ["openid", "email", "https://www.googleapis.com/auth/gmail.send"];
const VIGENCIA_STATE_MS = 15 * 60_000;

/** `state` firmado: Google lo devuelve tal cual al callback, que no lleva sesión del ERP. */
export function firmarState(empresaId: string, secreto: string, ahora = Date.now()): string {
  const cuerpo = Buffer.from(JSON.stringify({ e: empresaId, x: ahora + VIGENCIA_STATE_MS, n: randomBytes(6).toString("hex") })).toString("base64url");
  const firma = createHmac("sha256", secreto).update(cuerpo).digest("base64url");
  return `${cuerpo}.${firma}`;
}

export function verificarState(state: string, secreto: string, ahora = Date.now()): string | null {
  const [cuerpo, firma] = String(state ?? "").split(".");
  if (!cuerpo || !firma) return null;
  const esperada = createHmac("sha256", secreto).update(cuerpo).digest("base64url");
  const a = Buffer.from(firma);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const datos = JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf8"));
    if (typeof datos?.e !== "string" || typeof datos?.x !== "number" || datos.x < ahora) return null;
    return datos.e;
  } catch {
    return null;
  }
}

export function urlAutorizacionGmail(clientId: string, redirectUri: string, state: string, cuenta?: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: ALCANCES_GMAIL.join(" "),
    access_type: "offline",
    // consent: así Google siempre entrega refresh_token, aunque la cuenta ya hubiera autorizado.
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    ...(cuenta ? { login_hint: cuenta } : {}),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** Correo de la cuenta que autorizó, leído del id_token (viene directo de Google por HTTPS). */
export function correoDelIdToken(idToken: string | undefined): string | null {
  try {
    const carga = JSON.parse(Buffer.from(String(idToken).split(".")[1], "base64url").toString("utf8"));
    return typeof carga?.email === "string" ? carga.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

const encabezadoUtf8 = (texto: string) => (/^[\x20-\x7e]*$/.test(texto) ? texto : `=?UTF-8?B?${Buffer.from(texto, "utf8").toString("base64")}?=`);
const lineas76 = (b64: string) => b64.replace(/(.{76})/g, "$1\r\n");

export interface MensajeMime {
  de: string;
  deNombre?: string;
  para: string[];
  asunto: string;
  html: string;
  texto?: string;
  adjuntos?: { nombre: string; contenidoBase64: string; tipo: string }[];
}

/** Mensaje MIME (texto + HTML + adjuntos) en base64url, como lo pide users.messages.send. */
export function construirMime(m: MensajeMime, frontera = `h421_${randomBytes(8).toString("hex")}`): string {
  const alt = `${frontera}_alt`;
  const de = m.deNombre ? `${encabezadoUtf8(m.deNombre.replace(/"/g, "'"))} <${m.de}>` : m.de;
  const partes: string[] = [
    `From: ${de}`,
    `To: ${m.para.join(", ")}`,
    `Subject: ${encabezadoUtf8(m.asunto)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${frontera}"`,
    "",
    `--${frontera}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    "",
    `--${alt}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    lineas76(Buffer.from(m.texto ?? m.html.replace(/<[^>]+>/g, " "), "utf8").toString("base64")),
    `--${alt}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    lineas76(Buffer.from(m.html, "utf8").toString("base64")),
    `--${alt}--`,
  ];
  for (const a of m.adjuntos ?? []) {
    const nombre = encabezadoUtf8(a.nombre.replace(/"/g, "'"));
    partes.push(
      `--${frontera}`,
      `Content-Type: ${a.tipo}; name="${nombre}"`,
      `Content-Disposition: attachment; filename="${nombre}"`,
      "Content-Transfer-Encoding: base64",
      "",
      lineas76(a.contenidoBase64.replace(/\s+/g, "")),
    );
  }
  partes.push(`--${frontera}--`, "");
  return Buffer.from(partes.join("\r\n"), "utf8").toString("base64url");
}
