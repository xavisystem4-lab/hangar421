import * as XLSX from "xlsx";

/**
 * Prepara en el navegador lo que se adjunta a The Hang, para que viaje ligero y la IA lo pueda
 * leer: fotos reducidas a JPEG, videos convertidos en algunos cuadros (la IA ve imágenes, no
 * video), PDF tal cual y hojas de cálculo/textos convertidos a texto.
 */

export interface AdjuntoListo {
  tipo: "imagen" | "pdf" | "texto";
  nombre: string;
  mediaType?: string;
  datos?: string;
  texto?: string;
  /** Miniatura para mostrar en el chat (data URL). */
  vista?: string;
}

const LADO_MAX = 1568;
const MAX_PDF = 4_400_000;
const MAX_TEXTO = 80_000;
const CUADROS_VIDEO = 4;

export const ACEPTA = "image/*,video/*,application/pdf,.pdf,.csv,.txt,.json,.xlsx,.xls";

const base64DeDataUrl = (u: string) => u.slice(u.indexOf(",") + 1);

function leer(archivo: File, como: "dataUrl" | "texto" | "buffer"): Promise<string | ArrayBuffer> {
  return new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string | ArrayBuffer);
    r.onerror = () => mal(new Error(`No se pudo leer "${archivo.name}"`));
    if (como === "dataUrl") r.readAsDataURL(archivo);
    else if (como === "texto") r.readAsText(archivo);
    else r.readAsArrayBuffer(archivo);
  });
}

function aJpeg(fuente: CanvasImageSource, ancho: number, alto: number, lado = LADO_MAX): string {
  const escala = Math.min(1, lado / Math.max(ancho, alto));
  const c = document.createElement("canvas");
  c.width = Math.round(ancho * escala);
  c.height = Math.round(alto * escala);
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(fuente, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.85);
}

async function imagen(archivo: File): Promise<AdjuntoListo> {
  const url = URL.createObjectURL(archivo);
  try {
    const img = await new Promise<HTMLImageElement>((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error(`"${archivo.name}" no es una imagen que pueda abrir`));
      i.src = url;
    });
    const dataUrl = aJpeg(img, img.naturalWidth, img.naturalHeight);
    return { tipo: "imagen", nombre: archivo.name, mediaType: "image/jpeg", datos: base64DeDataUrl(dataUrl), vista: dataUrl };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function video(archivo: File): Promise<AdjuntoListo[]> {
  const url = URL.createObjectURL(archivo);
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.src = url;
  try {
    await new Promise<void>((ok, mal) => {
      v.onloadeddata = () => ok();
      v.onerror = () => mal(new Error(`No se pudo abrir el video "${archivo.name}" (prueba con MP4)`));
    });
    const dur = Number.isFinite(v.duration) ? v.duration : 0;
    const cuadros: AdjuntoListo[] = [];
    for (let i = 0; i < CUADROS_VIDEO; i++) {
      const t = dur ? (dur * (i + 0.5)) / CUADROS_VIDEO : 0;
      await new Promise<void>((ok) => { v.onseeked = () => ok(); v.currentTime = t; if (!dur) ok(); });
      const dataUrl = aJpeg(v, v.videoWidth, v.videoHeight, 1024);
      const seg = Math.round(t);
      cuadros.push({
        tipo: "imagen", mediaType: "image/jpeg", datos: base64DeDataUrl(dataUrl), vista: dataUrl,
        nombre: `${archivo.name} · cuadro ${i + 1}/${CUADROS_VIDEO} (${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, "0")})`,
      });
      if (!dur) break;
    }
    return cuadros;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function hoja(archivo: File): Promise<AdjuntoListo> {
  const libro = XLSX.read(await leer(archivo, "buffer"), { type: "array" });
  const texto = libro.SheetNames.map((n) => `--- Hoja: ${n} ---\n${XLSX.utils.sheet_to_csv(libro.Sheets[n])}`).join("\n\n");
  return { tipo: "texto", nombre: archivo.name, texto: texto.slice(0, MAX_TEXTO) };
}

/** Convierte un archivo en uno o varios adjuntos listos para enviar. */
export async function prepararAdjunto(archivo: File): Promise<AdjuntoListo[]> {
  const nombre = archivo.name.toLowerCase();
  if (archivo.type.startsWith("image/")) return [await imagen(archivo)];
  if (archivo.type.startsWith("video/")) return video(archivo);
  if (archivo.type === "application/pdf" || nombre.endsWith(".pdf")) {
    if (archivo.size > MAX_PDF) throw new Error(`"${archivo.name}" pesa más de 4 MB`);
    return [{ tipo: "pdf", nombre: archivo.name, datos: base64DeDataUrl(String(await leer(archivo, "dataUrl"))) }];
  }
  if (/\.(xlsx|xls)$/.test(nombre)) return [await hoja(archivo)];
  if (/\.(csv|txt|json)$/.test(nombre) || archivo.type.startsWith("text/")) {
    return [{ tipo: "texto", nombre: archivo.name, texto: String(await leer(archivo, "texto")).slice(0, MAX_TEXTO) }];
  }
  throw new Error(`No puedo leer "${archivo.name}". Usa fotos, videos, PDF, Excel, CSV o texto.`);
}

/** Tamaño aproximado que viajará (para no pasar el límite del servidor). */
export const pesoAdjuntos = (lista: AdjuntoListo[]) => lista.reduce((s, a) => s + (a.datos?.length ?? 0) + (a.texto?.length ?? 0), 0);
export const PESO_MAXIMO = 7_000_000;
