import { Body, Controller, Delete, Get, Post, Put, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { Public } from "../common/decorators/public.decorator";
import { SuperusuarioGuard } from "../common/superusuario/superusuario";
import { ApiTags } from "@nestjs/swagger";
import { RolUsuario } from "@hangar421/shared";
import { JwtAuthGuard } from "../common/guards/jwt-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Audit } from "../common/interceptors/audit.interceptor";
import { CorreoService, PRESETS_CORREO, type GuardarConfiguracionCorreo } from "./correo.service";

/** Admin → Correo del ERP: solo el súper usuario (SoftGala), ver common/superusuario. */
@ApiTags("correo")
@UseGuards(JwtAuthGuard, RolesGuard, SuperusuarioGuard)
@Controller("correo")
export class CorreoController {
  constructor(private correo: CorreoService) {}

  @Get("configuracion")
  @Roles(RolUsuario.ADMIN_CORPORATIVO)
  obtener(@CurrentUser() user: { empresaId: string }) {
    return this.correo.obtenerConfiguracion(user.empresaId);
  }

  @Get("presets")
  @Roles(RolUsuario.ADMIN_CORPORATIVO)
  presets() {
    return PRESETS_CORREO;
  }

  // Sin @Audit: el body trae la contraseña en claro (se cifra antes de guardar) y no debe quedar
  // en AuditLog. El guardado se registra en el log del servidor sin la contraseña.
  @Put("configuracion")
  @Roles(RolUsuario.ADMIN_CORPORATIVO)
  guardar(@Body() body: GuardarConfiguracionCorreo, @CurrentUser() user: { empresaId: string; sub?: string }) {
    return this.correo.guardarConfiguracion(user.empresaId, body, user.sub);
  }

  @Post("prueba")
  @Roles(RolUsuario.ADMIN_CORPORATIVO)
  @Audit("CORREO", "ENVIAR_PRUEBA")
  prueba(@Body() body: { destinatario: string }, @CurrentUser() user: { empresaId: string; nombre?: string; email?: string }) {
    return this.correo.enviarPrueba(user.empresaId, body?.destinatario ?? "", user.nombre ?? user.email);
  }

  // ── Gmail por API (HTTPS) ─────────────────────────────────────────────────────────────────
  // Railway Hobby bloquea el SMTP; la API de Gmail va por HTTPS y es gratis. "Conectar con
  // Google" en Admin → Correo pide la URL, el administrador autoriza y Google regresa al callback.

  @Get("gmail/conectar")
  @Roles(RolUsuario.ADMIN_CORPORATIVO)
  @Audit("CORREO", "GMAIL_CONECTAR")
  conectarGmail(@Req() req: Request, @CurrentUser() user: { empresaId: string }) {
    return this.correo.urlConectarGmail(user.empresaId, urlCallback(req), origenErp(req));
  }

  @Delete("gmail")
  @Roles(RolUsuario.ADMIN_CORPORATIVO)
  @Audit("CORREO", "GMAIL_DESCONECTAR")
  desconectarGmail(@CurrentUser() user: { empresaId: string }) {
    return this.correo.desconectarGmail(user.empresaId);
  }

  /** Google redirige aquí sin sesión del ERP: la empresa viaja en el `state` firmado. */
  @Public()
  @Get("gmail/callback")
  async callbackGmail(@Req() req: Request, @Res() res: Response, @Query("code") code?: string, @Query("state") state?: string, @Query("error") error?: string) {
    const r = error
      ? { volverA: "", ok: false, mensaje: error === "access_denied" ? "Se canceló la autorización en Google." : `Google respondió: ${error}` }
      : await this.correo.completarConexionGmail(code ?? "", state ?? "", urlCallback(req));
    if (r.volverA) {
      const volverA = r.volverA;
      res.redirect(`${volverA.replace(/\/$/, "")}/correo?gmail=${r.ok ? "ok" : "error"}&mensaje=${encodeURIComponent(r.mensaje)}`);
      return;
    }
    res.status(r.ok ? 200 : 400).type("html").send(`<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px"><h2>${r.ok ? "✅" : "⚠️"} ${r.mensaje.replace(/</g, "&lt;")}</h2><p>Ya puedes cerrar esta ventana y volver al ERP.</p></body>`);
  }
}

/** La URL del callback tal como la ve Google (detrás del proxy de Railway llega por https). */
function urlCallback(req: Request): string {
  if (process.env.GOOGLE_REDIRECT_URI) return process.env.GOOGLE_REDIRECT_URI;
  const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host);
  return `${proto}://${host}/api/v1/correo/gmail/callback`;
}

/** El ERP que pidió conectar, para regresar ahí. Solo orígenes permitidos por CORS. */
function origenErp(req: Request): string {
  const candidato = String(req.headers.origin ?? "").trim() || (() => { try { return new URL(String(req.headers.referer)).origin; } catch { return ""; } })();
  const permitidos = (process.env.CORS_ORIGINS ?? "*").split(",").map((o) => o.trim()).filter(Boolean);
  if (!candidato || !/^https?:\/\//.test(candidato)) return "";
  return permitidos.includes("*") || permitidos.includes(candidato) ? candidato : "";
}
