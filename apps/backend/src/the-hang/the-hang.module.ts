import { Module } from "@nestjs/common";
import { InventarioModule } from "../inventario/inventario.module";
import { ReportesModule } from "../reportes/reportes.module";
import { TheHangController } from "./the-hang.controller";
import { TheHangService } from "./the-hang.service";

@Module({
  imports: [InventarioModule, ReportesModule],
  controllers: [TheHangController],
  providers: [TheHangService],
})
export class TheHangModule {}
