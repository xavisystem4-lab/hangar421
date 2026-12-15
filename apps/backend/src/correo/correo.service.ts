import { BadRequestException, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from "@nestjs/common";
import * as nodemailer from "nodemailer";
import { PrismaService } from "../prisma/prisma.service";
import { CifradoService } from "../common/crypto/cifrado.service";
import { construirMime, correoDelIdToken, firmarState, urlAutorizacionGmail, verificarState } from "./gmail-api";

export const CIFRADO_CORREO = "CIFRADO_CORREO";

export interface AdjuntoCorreo {
  nombre: string;
  /** Contenido en base64 (así viaja desde el navegador, que es quien genera el PDF). */
  contenidoBase64: string;
  tipo: string;
}

export interface CorreoSaliente {
  destinatarios: string[];
  asunto: string;
  html: string;
  texto?: string;
  adjuntos?: AdjuntoCorreo[];
}

export type ProveedorCorreo = "gmail" | "outlook" | "otro";
export type SeguridadSmtp = "STARTTLS" | "SSL" | "NINGUNA";

export interface EstadoCorreo {
  configurado: boolean;
  /** De dónde sale la configuración: la empresa la capturó en Admin → Correo, o variables del servidor. */
  origen: "empresa" | "servidor" | null;
  proveedor: "smtp" | "resend" | "gmail" | null;
  remitente: string | null;
  /** Qué falta configurar, en palabras para el administrador. */
  detalle: string;
}

/** Lo que ve/edita el admin en Admin → Correo (la contraseña nunca viaja de regreso). */
export interface ConfiguracionCorreoVista {
  existe: boolean;
  proveedor: ProveedorCorreo;
  host: string;
  puerto: number;
  seguridad: SeguridadSmtp;
  usuario: string;
  tienePassword: boolean;
  remitenteNombre: string;
  remitenteCorreo: string;
  activo: boolean;
  ultimaPruebaEn: string | null;
  ultimaPruebaOk: boolean | null;
  ultimoError: string | null;
  /** Si no hay configuración de la empresa, qué tiene el servidor por variables de entorno. */
  servidor: EstadoCorreo;
  /** Envío por la API de Gmail: si el servidor lo permite y si la empresa ya lo conectó. */
  gmail: { disponible: boolean; conectado: boolean; cuenta: string | null };
}

export interface GuardarConfiguracionCorreo {
  proveedor: ProveedorCorreo;
  host: string;
  puerto: number;
  seguridad: SeguridadSmtp;
  usuario: string;
  /** Vacía o ausente = conservar la guardada. */
  password?: string;
  remitenteNombre?: string;
  remitenteCorreo?: string;
  activo?: boolean;
}

/** Valores por defecto por proveedor — los mismos que ofrece el formulario del ERP. */
export const PRESETS_CORREO: Record<ProveedorCorreo, { host: string; puerto: number; seguridad: SeguridadSmtp }> = {
  gmail: { host: "smtp.gmail.com", puerto: 587, seguridad: "STARTTLS" },
  outlook: { host: "smtp.office365.com", puerto: 587, seguridad: "STARTTLS" },
  otro: { host: "", puerto: 587, seguridad: "STARTTLS" },
};

interface TransporteResuelto {
  origen: "empresa" | "servidor";
  tipo: "smtp" | "resend" | "gmail";
  /** Para tipo "gmail": la empresa dueña del refresh_token (caché del access_token). */
  empresaId?: string;
  gmailRefresh?: string;
  remitente: string;
  remitenteNombre?: string;
  smtp?: { host: string; puerto: number; seguridad: SeguridadSmtp; usuario: string; password: string };
  resendApiKey?: string;
}

const CORREO_VALIDO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Envío de correo del ERP (reportes de inventario, lista de compras). La configuración sale, en
 * este orden:
 *
 *  1. Lo que la empresa capturó en **Admin → Correo** (tabla configuracion_correo; contraseña
 *     cifrada con CORREO_CIFRADO_KEY o, si no existe, PAGOS_CIFRADO_KEY).
 *  2. Variables de entorno del servidor: SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS (+
 *     CORREO_REMITENTE opcional) o RESEND_API_KEY + CORREO_REMITENTE. Ver docs/correo.md.
 *
 * Si no hay ninguna, `estado()` lo dice y el ERP ofrece abrir el correo del usuario con el PDF.
 */
@Injectable()
export class CorreoService {
  private readonly logger = new Logger(CorreoService.name);

  constructor(
    @Optional() private readonly prisma?: PrismaService,
    @Optional() @Inject(CIFRADO_CORREO) private readonly cifrado?: CifradoService,
  ) {}

  // ---------------------------------------------------------------- configuración por empresa

  async obtenerConfiguracion(empresaId: string): Promise<ConfiguracionCorreoVista> {
    const fila = this.prisma ? await this.prisma.configuracionCorreo.findUnique({ where: { empresaId } }) : null;
    const servidor = this.estadoServidor();
    const gmail = { disponible: CorreoService.gmailDisponible(), conectado: !!fila?.gmailRefreshCifrado, cuenta: fila?.gmailCuenta ?? null };
    if (!fila) {
      return {
        existe: false, proveedor: "gmail", ...PRESETS_CORREO.gmail, usuario: "", tienePassword: false,
        remitenteNombre: "", remitenteCorreo: "", activo: true, ultimaPruebaEn: null, ultimaPruebaOk: null, ultimoError: null, servidor, gmail,
      };
    }
    return {
      gmail,
      existe: true,
      proveedor: (fila.proveedor as ProveedorCorreo) ?? "otro",
      host: fila.host,
      puerto: fila.puerto,
      seguridad: (fila.seguridad as SeguridadSmtp) ?? "STARTTLS",
      usuario: fila.usuario,
      tienePassword: !!fila.passwordCifrado,
      remitenteNombre: fila.remitenteNombre ?? "",
      remitenteCorreo: fila.remitenteCorreo ?? "",
      activo: fila.activo,
      ultimaPruebaEn: fila.ultimaPruebaEn?.toISOString() ?? null,
      ultimaPruebaOk: fila.ultimaPruebaOk,
      ultimoError: fila.ultimoError,
      servidor,
    };
  }

  async guardarConfiguracion(empresaId: string, datos: GuardarConfiguracionCorreo, actualizadoPorId?: string): Promise<ConfiguracionCorreoVista> {
    if (!this.prisma || !this.cifrado) throw new ServiceUnavailableException("El servidor no puede guardar la configuración de correo (falta la llave de cifrado).");
    const proveedor: ProveedorCorreo = (["gmail", "outlook", "otro"] as ProveedorCorreo[]).includes(datos.proveedor) ? datos.proveedor : "otro";
    const seguridad: SeguridadSmtp = (["STARTTLS", "SSL", "NINGUNA"] as SeguridadSmtp[]).includes(datos.seguridad) ? datos.seguridad : "STARTTLS";
    const host = String(datos.host ?? "").trim() || PRESETS_CORREO[proveedor].host;
    const puerto = Number(datos.puerto) || PRESETS_CORREO[proveedor].puerto;
    const usuario = String(datos.usuario ?? "").trim();
    const remitenteCorreo = String(datos.remitenteCorreo ?? "").trim().toLowerCase() || usuario.toLowerCase();
    if (!host) throw new BadRequestException("Captura el servidor SMTP.");
    if (!(puerto > 0 && puerto < 65536)) throw new BadRequestException("El puerto no es válido.");
    if (!usuario) throw new BadRequestException("Captura el correo (usuario) de la cuenta que envía.");
    if (!CORREO_VALIDO.test(remitenteCorreo)) throw new BadRequestException("El correo remitente no es válido.");

    const actual = await this.prisma.configuracionCorreo.findUnique({ where: { empresaId } });
    const password = String(datos.password ?? "");
    const passwordCifrado = password ? this.cifrado.cifrar(password) : actual?.passwordCifrado ?? null;
    if (!passwordCifrado && !actual?.gmailRefreshCifrado) throw new BadRequestException("Captura la contraseña (en Gmail, la «contraseña de aplicación»).");

    const comunes = {
      proveedor, host, puerto, seguridad, usuario, passwordCifrado,
      remitenteNombre: String(datos.remitenteNombre ?? "").trim() || null,
      remitenteCorreo,
      activo: datos.activo ?? true,
      actualizadoPorId: actualizadoPorId ?? null,
    };
    await this.prisma.configuracionCorreo.upsert({
      where: { empresaId },
      update: { ...comunes, ...(password ? { ultimaPruebaEn: null, ultimaPruebaOk: null, ultimoError: null } : {}) },
      create: { empresaId, ...comunes },
    });
    this.logger.log(`Configuración de correo de la empresa ${empresaId} guardada (${proveedor}, ${host}:${puerto}, ${usuario})`);
    return this.obtenerConfiguracion(empresaId);
  }

  /** Manda un correo de prueba con la configuración guardada y deja el resultado en la fila. */
  async enviarPrueba(empresaId: string, destinatario: string, nombreUsuario?: string) {
    const destinatarios = CorreoService.normalizarDestinatarios(destinatario);
    if (destinatarios.length === 0) throw new BadRequestException("Captura un correo válido para la prueba.");
    const fecha = new Date().toLocaleString("es-MX", { timeZone: "America/Mexico_City", dateStyle: "long", timeStyle: "short" });
    try {
      const r = await this.enviar({
        destinatarios,
        asunto: "Prueba de correo · HANGAR 421 ERP",
        html: `<div style="font-family:Arial,sans-serif;color:#111318"><h2 style="color:#0b1e33">HANGAR 421</h2><p>Este es un correo de prueba enviado desde el ERP el ${fecha}${nombreUsuario ? ` por ${nombreUsuario}` : ""}.</p><p>Si lo estás leyendo, el envío de reportes de inventario y listas de compras ya funciona. ✅</p></div>`,
        texto: `Correo de prueba del ERP HANGAR 421 (${fecha}). Si lo lees, el envío ya funciona.`,
      }, empresaId);
      await this.registrarPrueba(empresaId, true, null);
      return { ok: true, enviadoA: r.enviadoA, proveedor: r.proveedor, origen: r.origen };
    } catch (e) {
      const mensaje = (e as Error)?.message ?? "Error desconocido";
      await this.registrarPrueba(empresaId, false, mensaje);
      throw e;
    }
  }

  private async registrarPrueba(empresaId: string, ok: boolean, error: string | null) {
    if (!this.prisma) return;
    try {
      await this.prisma.configuracionCorreo.updateMany({ where: { empresaId }, data: { ultimaPruebaEn: new Date(), ultimaPruebaOk: ok, ultimoError: error?.slice(0, 500) ?? null } });
    } catch {
      /* sin fila (configuración solo por servidor): no hay dónde anotarlo */
    }
  }

  // ---------------------------------------------------------------- resolución y estado

  private async transporteDe(empresaId?: string): Promise<TransporteResuelto | null> {
    if (empresaId && this.prisma && this.cifrado) {
      const fila = await this.prisma.configuracionCorreo.findUnique({ where: { empresaId } });
      // Gmail por API (HTTPS) primero: en Railway Hobby el SMTP está bloqueado.
      if (fila?.activo && fila.gmailRefreshCifrado && fila.gmailCuenta && CorreoService.gmailDisponible()) {
        return {
          origen: "empresa", tipo: "gmail", empresaId,
          remitente: fila.gmailCuenta, remitenteNombre: fila.remitenteNombre ?? undefined,
          gmailRefresh: this.cifrado.descifrar(fila.gmailRefreshCifrado),
        };
      }
      if (fila?.activo && fila.passwordCifrado) {
        return {
          origen: "empresa",
          tipo: "smtp",
          remitente: fila.remitenteCorreo ?? fila.usuario,
          remitenteNombre: fila.remitenteNombre ?? undefined,
          smtp: { host: fila.host, puerto: fila.puerto, seguridad: fila.seguridad as SeguridadSmtp, usuario: fila.usuario, password: this.cifrado.descifrar(fila.passwordCifrado) },
        };
      }
    }
    return this.transporteServidor();
  }

  private transporteServidor(): TransporteResuelto | null {
    const env = process.env;
    if (env.RESEND_API_KEY && env.CORREO_REMITENTE) {
      return { origen: "servidor", tipo: "resend", remitente: env.CORREO_REMITENTE, remitenteNombre: env.CORREO_REMITENTE_NOMBRE, resendApiKey: env.RESEND_API_KEY };
    }
    if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
      const puerto = Number(env.SMTP_PORT ?? 587);
      const seguridad: SeguridadSmtp = env.SMTP_SECURE ? (env.SMTP_SECURE === "true" ? "SSL" : "STARTTLS") : puerto === 465 ? "SSL" : "STARTTLS";
      return {
        origen: "servidor", tipo: "smtp", remitente: env.CORREO_REMITENTE ?? env.SMTP_USER, remitenteNombre: env.CORREO_REMITENTE_NOMBRE,
        smtp: { host: env.SMTP_HOST, puerto, seguridad, usuario: env.SMTP_USER, password: env.SMTP_PASS },
      };
    }
    return null;
  }

  /** Estado de la configuración por variables de entorno del servidor (sin mirar la base). */
  estadoServidor(): EstadoCorreo {
    const env = process.env;
    const t = this.transporteServidor();
    if (t) return { configurado: true, origen: "servidor", proveedor: t.tipo, remitente: t.remitente, detalle: t.tipo === "resend" ? "Resend configurado en el servidor." : `SMTP ${t.smtp?.host} configurado en el servidor.` };
    if (env.RESEND_API_KEY) return { configurado: false, origen: null, proveedor: "resend", remitente: null, detalle: "Falta CORREO_REMITENTE (un correo de un dominio verificado en Resend)." };
    if (env.SMTP_HOST) {
      const faltan = ["SMTP_USER", "SMTP_PASS"].filter((v) => !env[v]);
      return { configurado: false, origen: null, proveedor: "smtp", remitente: null, detalle: `Falta configurar ${faltan.join(" y ")} en el servidor.` };
    }
    return { configurado: false, origen: null, proveedor: null, remitente: null, detalle: "Sin correo configurado: captúralo en Admin → Correo (solo administradores) o con variables SMTP_* en el servidor." };
  }

  /** Estado efectivo para una empresa: su configuración propia o, si no, la del servidor. */
  async estado(empresaId?: string): Promise<EstadoCorreo> {
    const t = await this.transporteDe(empresaId);
    if (!t) return this.estadoServidor();
    return {
      configurado: true,
      origen: t.origen,
      proveedor: t.tipo,
      remitente: t.remitente,
      detalle: t.tipo === "gmail" ? `Gmail por API (${t.remitente}).` : t.origen === "empresa" ? `Correo de la empresa (${t.smtp?.host}).` : t.tipo === "resend" ? "Resend configurado en el servidor." : `SMTP ${t.smtp?.host} configurado en el servidor.`,
    };
  }

  /** Separa "a@x.com, b@y.com; c@z.com" en direcciones válidas y únicas. */
  static normalizarDestinatarios(entrada: string | string[]): string[] {
    const lista = Array.isArray(entrada) ? entrada : String(entrada ?? "").split(/[,;\s]+/);
    const vistos = new Set<string>();
    for (const d of lista) {
      const limpio = d.trim().toLowerCase();
      if (limpio && CORREO_VALIDO.test(limpio)) vistos.add(limpio);
    }
    return [...vistos];
  }

  // ---------------------------------------------------------------- envío

  async enviar(correo: CorreoSaliente, empresaId?: string): Promise<{ enviadoA: string[]; proveedor: "smtp" | "resend" | "gmail"; origen: "empresa" | "servidor" }> {
    const t = await this.transporteDe(empresaId);
    if (!t) throw new ServiceUnavailableException(this.estadoServidor().detalle);
    const destinatarios = CorreoService.normalizarDestinatarios(correo.destinatarios);
    if (destinatarios.length === 0) throw new ServiceUnavailableException("No hay destinatarios válidos.");

    try {
      if (t.tipo === "gmail") await this.enviarConGmail(t, destinatarios, correo);
      else if (t.tipo === "resend") await this.enviarConResend(t, destinatarios, correo);
      else await this.enviarConSmtp(t, destinatarios, correo);
    } catch (e) {
      if (e instanceof ServiceUnavailableException) throw e;
      throw new ServiceUnavailableException(CorreoService.explicarError(e, t));
    }
    this.logger.log(`Correo "${correo.asunto}" enviado por ${t.tipo} (${t.origen}) a ${destinatarios.join(", ")}`);
    return { enviadoA: destinatarios, proveedor: t.tipo, origen: t.origen };
  }

  /** Traduce los errores típicos de SMTP a algo que el administrador pueda corregir. */
  static explicarError(e: unknown, t: TransporteResuelto): string {
    const err = e as { code?: string; responseCode?: number; message?: string };
    const msg = err?.message ?? String(e);
    if (err?.responseCode === 535 || /invalid login|username and password not accepted|authentication failed|5\.7\.8/i.test(msg)) {
      return t.smtp?.host.includes("gmail")
        ? "Gmail rechazó el usuario o la contraseña. Usa una «contraseña de aplicación» (Cuenta de Google → Seguridad → Verificación en 2 pasos → Contraseñas de aplicaciones), no la contraseña normal."
        : "El servidor de correo rechazó el usuario o la contraseña.";
    }
    if (err?.code === "ECONNECTION" || err?.code === "ETIMEDOUT" || err?.code === "ESOCKET" || /ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(msg)) {
      return `No se pudo conectar a ${t.smtp?.host}:${t.smtp?.puerto}. Revisa el servidor, el puerto y la seguridad (587 STARTTLS o 465 SSL).`;
    }
    if (/wrong version number|ssl/i.test(msg)) return "La seguridad no coincide con el puerto: usa STARTTLS con 587 o SSL con 465.";
    return `No se pudo enviar: ${msg.slice(0, 300)}`;
  }

  private async enviarConSmtp(t: TransporteResuelto, destinatarios: string[], correo: CorreoSaliente) {
    const smtp = t.smtp!;
    const transporte = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.puerto,
      secure: smtp.seguridad === "SSL",
      ignoreTLS: smtp.seguridad === "NINGUNA",
      requireTLS: smtp.seguridad === "STARTTLS",
      auth: { user: smtp.usuario, pass: smtp.password },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
    await transporte.sendMail({
      from: t.remitenteNombre ? `"${t.remitenteNombre.replace(/"/g, "'")}" <${t.remitente}>` : t.remitente,
      to: destinatarios.join(", "),
      subject: correo.asunto,
      text: correo.texto,
      html: correo.html,
      attachments: (correo.adjuntos ?? []).map((a) => ({ filename: a.nombre, content: a.contenidoBase64, encoding: "base64", contentType: a.tipo })),
    });
  }

  private async enviarConResend(t: TransporteResuelto, destinatarios: string[], correo: CorreoSaliente) {
    const respuesta = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${t.resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: t.remitenteNombre ? `${t.remitenteNombre} <${t.remitente}>` : t.remitente,
        to: destinatarios,
        subject: correo.asunto,
        html: correo.html,
        text: correo.texto,
        attachments: (correo.adjuntos ?? []).map((a) => ({ filename: a.nombre, content: a.contenidoBase64 })),
      }),
    });
    if (!respuesta.ok) {
      const cuerpo = await respuesta.text().catch(() => "");
      throw new ServiceUnavailableException(`Resend respondió ${respuesta.status}: ${cuerpo.slice(0, 300)}`);
    }
  }

  // ---------------------------------------------------------------- Gmail por API (HTTPS)

  /** Credenciales OAuth del servidor (Google Cloud → Credenciales → ID de cliente OAuth web). */
  static gmailDisponible(): boolean {
    return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  }

  private secretoState(): string {
    const s = process.env.JWT_ACCESS_SECRET || process.env.PAGOS_CIFRADO_KEY;
    if (!s) throw new ServiceUnavailableException("Falta JWT_ACCESS_SECRET en el servidor.");
    return s;
  }

  /** URL de Google para autorizar el envío. `volverA` es el ERP al que regresa al terminar. */
  async urlConectarGmail(empresaId: string, redirectUri: string, volverA: string): Promise<{ url: string }> {
    if (!CorreoService.gmailDisponible()) {
      throw new ServiceUnavailableException("Falta configurar GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en el servidor (ver docs/correo.md).");
    }
    const fila = this.prisma ? await this.prisma.configuracionCorreo.findUnique({ where: { empresaId } }) : null;
    const state = firmarState(`${empresaId}|${volverA}`, this.secretoState());
    return { url: urlAutorizacionGmail(process.env.GOOGLE_CLIENT_ID!, redirectUri, state, fila?.usuario || undefined) };
  }

  /** Callback de Google: canjea el código, guarda el refresh_token cifrado y dice a dónde volver. */
  async completarConexionGmail(code: string, state: string, redirectUri: string): Promise<{ volverA: string; ok: boolean; mensaje: string }> {
    const contenido = verificarState(state, this.secretoState());
    if (!contenido) return { volverA: "", ok: false, mensaje: "La autorización expiró o no es válida. Vuelve a intentarlo desde el ERP." };
    const corte = contenido.indexOf("|");
    const empresaId = contenido.slice(0, corte);
    const volverA = contenido.slice(corte + 1);
    if (!code) return { volverA, ok: false, mensaje: "Google no autorizó el envío." };
    if (!this.prisma || !this.cifrado) return { volverA, ok: false, mensaje: "El servidor no puede guardar la autorización (falta la llave de cifrado)." };

    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, redirect_uri: redirectUri, grant_type: "authorization_code" }),
    });
    const datos = (await r.json().catch(() => ({}))) as { refresh_token?: string; id_token?: string; access_token?: string; expires_in?: number; error_description?: string };
    if (!r.ok || !datos.refresh_token) {
      this.logger.warn(`Gmail OAuth: ${r.status} ${datos.error_description ?? "sin refresh_token"}`);
      return { volverA, ok: false, mensaje: datos.error_description ?? "Google no entregó el permiso de envío. Vuelve a intentarlo." };
    }
    const cuenta = correoDelIdToken(datos.id_token);
    if (!cuenta) return { volverA, ok: false, mensaje: "No se pudo saber qué cuenta de Google autorizó." };
    const gmailRefreshCifrado = this.cifrado.cifrar(datos.refresh_token);
    await this.prisma.configuracionCorreo.upsert({
      where: { empresaId },
      update: { gmailRefreshCifrado, gmailCuenta: cuenta, activo: true, ultimaPruebaEn: null, ultimaPruebaOk: null, ultimoError: null },
      create: { empresaId, proveedor: "gmail", host: PRESETS_CORREO.gmail.host, puerto: PRESETS_CORREO.gmail.puerto, seguridad: PRESETS_CORREO.gmail.seguridad, usuario: cuenta, remitenteCorreo: cuenta, gmailRefreshCifrado, gmailCuenta: cuenta },
    });
    if (datos.access_token) this.tokensGmail.set(empresaId, { token: datos.access_token, vence: Date.now() + ((datos.expires_in ?? 3600) - 120) * 1000 });
    this.logger.log(`Gmail por API conectado para la empresa ${empresaId} (${cuenta})`);
    return { volverA, ok: true, mensaje: `Conectado: los correos salen de ${cuenta}.` };
  }

  async desconectarGmail(empresaId: string) {
    this.tokensGmail.delete(empresaId);
    if (this.prisma) await this.prisma.configuracionCorreo.updateMany({ where: { empresaId }, data: { gmailRefreshCifrado: null, gmailCuenta: null } });
    return this.obtenerConfiguracion(empresaId);
  }

  private readonly tokensGmail = new Map<string, { token: string; vence: number }>();

  private async tokenGmail(t: TransporteResuelto): Promise<string> {
    const enCache = t.empresaId ? this.tokensGmail.get(t.empresaId) : undefined;
    if (enCache && enCache.vence > Date.now()) return enCache.token;
    const r = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, refresh_token: t.gmailRefresh!, grant_type: "refresh_token" }),
    });
    const datos = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (!r.ok || !datos.access_token) {
      throw new ServiceUnavailableException(datos.error === "invalid_grant"
        ? "Google revocó o venció el permiso de Gmail. En Admin → Correo vuelve a «Conectar con Google»."
        : `Google no entregó acceso para enviar (${r.status}).`);
    }
    if (t.empresaId) this.tokensGmail.set(t.empresaId, { token: datos.access_token, vence: Date.now() + ((datos.expires_in ?? 3600) - 120) * 1000 });
    return datos.access_token;
  }

  private async enviarConGmail(t: TransporteResuelto, destinatarios: string[], correo: CorreoSaliente) {
    const token = await this.tokenGmail(t);
    const raw = construirMime({ de: t.remitente, deNombre: t.remitenteNombre, para: destinatarios, asunto: correo.asunto, html: correo.html, texto: correo.texto, adjuntos: correo.adjuntos });
    const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    if (!r.ok) {
      const cuerpo = await r.text().catch(() => "");
      if (r.status === 401 && t.empresaId) this.tokensGmail.delete(t.empresaId);
      throw new ServiceUnavailableException(`Gmail respondió ${r.status}: ${cuerpo.slice(0, 300)}`);
    }
  }
}
