import { Body, Controller, Get, Header, Post, Req, StreamableFile } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { RolUsuario } from "@hangar421/shared";
import { Roles } from "../common/decorators/roles.decorator";
import { Audit } from "../common/interceptors/audit.interceptor";
import type { TablaChat } from "./the-hang.herramientas";
import { TheHangService, type Adjunto, type MensajeChat } from "./the-hang.service";

/** The Hang — agente del ERP: preguntas en lenguaje natural sobre ventas e inventario (solo lectura). */
@ApiTags("the-hang")
@Controller("the-hang")
export class TheHangController {
  constructor(private theHang: TheHangService) {}

  /** Para que el ERP sepa si mostrar el chat activo o el aviso de "falta activarlo". */
  @Get("estado")
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL, RolUsuario.SUPERVISOR)
  estado() {
    return { activo: this.theHang.configurado, vozIA: this.theHang.vozIA };
  }

  /** Cada pregunta cuesta una llamada a la IA: máximo 20 por minuto por usuario. */
  @Post("preguntar")
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL, RolUsuario.SUPERVISOR)
  preguntar(@Req() req: any, @Body() body: { mensaje: string; historial?: MensajeChat[]; sucursalId?: string | null; adjuntos?: Adjunto[]; modoVoz?: boolean }) {
    return this.theHang.preguntar(body ?? { mensaje: "" }, req.user);
  }

  /** Envía por correo (configuración de Administración → Correo) la tabla que trajo The Hang. */
  @Post("enviar-reporte")
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL, RolUsuario.SUPERVISOR)
  @Audit("THE_HANG", "ENVIAR_REPORTE")
  enviarReporte(@Req() req: any, @Body() body: { destinatarios: string | string[]; tabla: TablaChat; nota?: string; pdf?: string; excel?: string }) {
    return this.theHang.enviarReporte(body ?? ({} as any), req.user);
  }

  /** Audio MP3 con la voz de The Hang (OpenAI). 30 por minuto: cada respuesta se parte en pocas frases. */
  @Post("voz")
  @Throttle({ default: { ttl: 60_000, limit: 30 } })
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL, RolUsuario.SUPERVISOR)
  @Header("Content-Type", "audio/mpeg")
  @Header("Cache-Control", "private, max-age=86400")
  async voz(@Body() body: { texto: string }) {
    return new StreamableFile(await this.theHang.voz(body?.texto ?? ""));
  }
}
