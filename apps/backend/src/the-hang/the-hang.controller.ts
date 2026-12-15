import { Body, Controller, Get, Post, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { RolUsuario } from "@hangar421/shared";
import { Roles } from "../common/decorators/roles.decorator";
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
    return { activo: this.theHang.configurado };
  }

  /** Cada pregunta cuesta una llamada a la IA: máximo 20 por minuto por usuario. */
  @Post("preguntar")
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL, RolUsuario.SUPERVISOR)
  preguntar(@Req() req: any, @Body() body: { mensaje: string; historial?: MensajeChat[]; sucursalId?: string | null; adjuntos?: Adjunto[]; modoVoz?: boolean }) {
    return this.theHang.preguntar(body ?? { mensaje: "" }, req.user);
  }
}
