import { Module } from "@nestjs/common";
import { OrigenesClienteController } from "./origenes-cliente.controller";
import { OrigenesClienteService } from "./origenes-cliente.service";

@Module({
  controllers: [OrigenesClienteController],
  providers: [OrigenesClienteService],
  exports: [OrigenesClienteService],
})
export class OrigenesClienteModule {}
