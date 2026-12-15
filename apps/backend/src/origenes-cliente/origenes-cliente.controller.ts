import { Body, Controller, Get, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { RolUsuario } from "@hangar421/shared";
import { Roles } from "../common/decorators/roles.decorator";
import { Audit } from "../common/interceptors/audit.interceptor";
import { OrigenesClienteService } from "./origenes-cliente.service";

/** "¿De dónde viene el cliente?" — lista por sucursal (la tablet la baja) y reporte para el ERP. */
@ApiTags("origenes-cliente")
@Controller("origenes-cliente")
export class OrigenesClienteController {
  constructor(private origenes: OrigenesClienteService) {}

  @Get()
  listar(@Req() req: any, @Query("sucursalId") sucursalId: string, @Query("todos") todos?: string) {
    return this.origenes.listar(sucursalId, req.user, todos === "1" || todos === "true");
  }

  @Get("reporte")
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL, RolUsuario.SUPERVISOR)
  reporte(@Req() req: any, @Query("sucursalId") sucursalId: string, @Query("desde") desde?: string, @Query("hasta") hasta?: string) {
    return this.origenes.reporte({ sucursalId, desde, hasta }, req.user);
  }

  @Post()
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL)
  @Audit("ORIGEN_CLIENTE", "CREAR")
  crear(@Req() req: any, @Body() body: { sucursalId: string; nombre: string }) {
    return this.origenes.crear(body, req.user);
  }

  /** Renombrar, reordenar o dar de baja ({ activo: false }); nunca se borra. */
  @Patch(":id")
  @Roles(RolUsuario.ADMIN_CORPORATIVO, RolUsuario.ADMIN_SUCURSAL)
  @Audit("ORIGEN_CLIENTE", "ACTUALIZAR")
  actualizar(@Req() req: any, @Param("id") id: string, @Body() body: { nombre?: string; activo?: boolean; orden?: number }) {
    return this.origenes.actualizar(id, body, req.user);
  }
}
