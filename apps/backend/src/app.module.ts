import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";

import { PrismaModule } from "./prisma/prisma.module";
import { HealthModule } from "./health/health.module";
import { RealtimeModule } from "./realtime/realtime.module";
import { AuthModule } from "./auth/auth.module";
import { EmpresasModule } from "./empresas/empresas.module";
import { SucursalesModule } from "./sucursales/sucursales.module";
import { UsuariosModule } from "./usuarios/usuarios.module";
import { PerfilesModule } from "./perfiles/perfiles.module";
import { AreasImpresionModule } from "./areas-impresion/areas-impresion.module";
import { CatalogoModule } from "./catalogo/catalogo.module";
import { MesasModule } from "./mesas/mesas.module";
import { PedidosModule } from "./pedidos/pedidos.module";
import { CocinaModule } from "./cocina/cocina.module";
import { CajaModule } from "./caja/caja.module";
import { InventarioModule } from "./inventario/inventario.module";
import { ProveedoresModule } from "./proveedores/proveedores.module";
import { OrigenesClienteModule } from "./origenes-cliente/origenes-cliente.module";
import { TheHangModule } from "./the-hang/the-hang.module";
import { TraspasosModule } from "./traspasos/traspasos.module";
import { ClientesModule } from "./clientes/clientes.module";
import { ReportesModule } from "./reportes/reportes.module";
import { SyncModule } from "./sync/sync.module";
import { PagosModule } from "./pagos/pagos.module";
import { PlataformasModule } from "./plataformas/plataformas.module";
import { SolicitudesProductoModule } from "./solicitudes-producto/solicitudes-producto.module";
import { EnlaceNubeModule } from "./enlace-nube/enlace-nube.module";
import { MonederoModule } from "./monedero/monedero.module";
import { CorreoModule } from "./correo/correo.module";

import { JwtAuthGuard } from "./common/guards/jwt-auth.guard";
import { EmpresaScopeGuard } from "./common/guards/empresa-scope.guard";
import { SucursalAccessGuard } from "./common/guards/sucursal-access.guard";
import { RolesGuard } from "./common/guards/roles.guard";
import { AllExceptionsFilter } from "./common/filters/http-exception.filter";
import { AuditInterceptor } from "./common/interceptors/audit.interceptor";
import { CambiosErpInterceptor } from "./common/interceptors/cambios-erp.interceptor";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 120 }] }),
    PrismaModule,
    HealthModule,
    RealtimeModule,
    AuthModule,
    EmpresasModule,
    SucursalesModule,
    UsuariosModule,
    PerfilesModule,
    AreasImpresionModule,
    CatalogoModule,
    MesasModule,
    PedidosModule,
    CocinaModule,
    CajaModule,
    InventarioModule,
    ProveedoresModule,
    OrigenesClienteModule,
    TheHangModule,
    TraspasosModule,
    ClientesModule,
    ReportesModule,
    SyncModule,
    PagosModule,
    PlataformasModule,
    SolicitudesProductoModule,
    EnlaceNubeModule,
    MonederoModule,
    CorreoModule,
  ],
  providers: [
    // Orden: JWT primero (deja la sesión en request.user), luego el alcance de empresa, luego
    // roles — los tres globales; @Public() los sortea.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: EmpresaScopeGuard },
    { provide: APP_GUARD, useClass: SucursalAccessGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_INTERCEPTOR, useClass: CambiosErpInterceptor },
  ],
})
export class AppModule {}
