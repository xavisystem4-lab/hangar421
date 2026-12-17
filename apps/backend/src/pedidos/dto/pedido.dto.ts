import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { CanalOrigen, MetodoPago, TipoDescuento, TipoPedido } from "@hangar421/shared";

export class ModificadorSeleccionadoDto {
  @ApiProperty() @IsString() opcionModificadorId!: string;
}

/** Descuento decidido en la terminal (sin PIN: lo aplica el cajero). Un monto fijo o un porcentaje. */
export class DescuentoTerminalDto {
  @ApiProperty({ enum: TipoDescuento }) @IsEnum(TipoDescuento) tipo!: TipoDescuento;
  @ApiProperty() @IsNumber() @Min(0) valor!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() motivo?: string;
}

export class ItemPedidoDto {
  @ApiProperty() @IsString() productoId!: string;
  @ApiProperty() @IsInt() @Min(1) cantidad!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() notas?: string;
  @ApiPropertyOptional({ type: [ModificadorSeleccionadoDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ModificadorSeleccionadoDto)
  modificadores?: ModificadorSeleccionadoDto[];
  /** Promoción (precio especial) con la que la terminal vendió esta línea. El servidor recalcula
   *  el precio con la definición que él tiene; si no la encuentra, cobra el precio de catálogo. */
  @ApiPropertyOptional() @IsOptional() @IsString() promocionId?: string;
  /** Nombre y precio con que la terminal vendió la línea. Solo se usan si el producto no existe
   *  en el ERP (ver PedidosService.productoFueraDeCatalogo): la venta ya ocurrió y se registra
   *  con lo que se cobró, en vez de rechazarse para siempre. */
  @ApiPropertyOptional() @IsOptional() @IsString() nombreProducto?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() precioUnitario?: number;
  /** Descuento "por producto": solo esta línea. */
  @ApiPropertyOptional({ type: DescuentoTerminalDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DescuentoTerminalDto)
  descuento?: DescuentoTerminalDto;
}

/** Cortesía decidida en la terminal (con el PIN de un supervisor ya validado allí, igual que una
 *  cancelación — ver PedidosService.cancelarDesdeTerminal). */
export class CortesiaTerminalDto {
  /** Lo que sí paga el cliente (los extras que el cajero decidió cobrar). 0 = todo regalado. */
  @ApiProperty() @IsNumber() @Min(0) totalACobrar!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() motivo?: string;
}

export class CrearPedidoDto {
  /** id generado en el cliente (UUID v7) — permite offline-first e idempotencia. */
  @ApiProperty() @IsString() id!: string;
  @ApiProperty() @IsString() empresaId!: string;
  @ApiProperty() @IsString() sucursalId!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() mesaId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() clienteId?: string;
  @ApiProperty({ enum: TipoPedido }) @IsEnum(TipoPedido) tipo!: TipoPedido;
  @ApiPropertyOptional() @IsOptional() @IsInt() numComensales?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() meseroId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() dispositivoId?: string;

  /** Turno de caja al que pertenece la venta — lo manda la terminal, que ya lo sabe. Es lo que
   *  permite que el corte sepa qué ventas son suyas sin deducirlo por el cajero. */
  @ApiPropertyOptional() @IsOptional() @IsString() turnoId?: string;
  @ApiProperty({ enum: CanalOrigen }) @IsEnum(CanalOrigen) canalOrigen!: CanalOrigen;
  @ApiPropertyOptional() @IsOptional() @IsString() notasGenerales?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() idempotencyKey?: string;
  /** De dónde viene el cliente (solo en sucursales que lo preguntan, ver OrigenCliente). */
  @ApiPropertyOptional() @IsOptional() @IsString() origenClienteId?: string;
  /** Nombre del lugar tal como lo vio la tablet; respaldo si el id ya no es de esta sucursal. */
  @ApiPropertyOptional() @IsOptional() @IsString() origenClienteNombre?: string;
  /** Texto libre cuando el origen es "Otro" (ver @hangar421/shared origenCliente). */
  @ApiPropertyOptional() @IsOptional() @IsString() origenClienteDetalle?: string;
  /** true si se crea y se envía a cocina en un solo paso (p.ej. al llegar de la cola offline). */
  @ApiPropertyOptional() @IsOptional() enviarInmediato?: boolean;
  @ApiProperty({ type: [ItemPedidoDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ItemPedidoDto)
  items!: ItemPedidoDto[];

  @ApiPropertyOptional({ type: CortesiaTerminalDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => CortesiaTerminalDto)
  cortesia?: CortesiaTerminalDto;
  /** Supervisor que autorizó la cortesía en la terminal. */
  @ApiPropertyOptional() @IsOptional() @IsString() cortesiaAutorizadaPorId?: string;

  /** Descuento "general": toda la cuenta, después de los descuentos por producto. Con cortesía no aplica. */
  @ApiPropertyOptional({ type: DescuentoTerminalDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DescuentoTerminalDto)
  descuentoGeneral?: DescuentoTerminalDto;
}

export class AgregarItemsDto {
  @ApiProperty({ type: [ItemPedidoDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ItemPedidoDto)
  items!: ItemPedidoDto[];
}

export class CambiarEstadoItemDto {
  @ApiProperty() @IsString() estado!: string;
}

export class AplicarDescuentoDto {
  @ApiProperty({ enum: TipoDescuento }) @IsEnum(TipoDescuento) tipo!: TipoDescuento;
  @ApiProperty() @IsNumber() valor!: number;
  @ApiProperty() @IsString() motivo!: string;
  @ApiProperty() @IsString() autorizadoPorId!: string;
  /** Se valida server-side contra la contraseña real de `autorizadoPorId` (ver
   *  AuthService.verificarAutorizacion) — ver el comentario en PedidosService.aplicarDescuento. */
  @ApiProperty() @IsString() @MinLength(6) password!: string;
}

export class PagoDto {
  @ApiProperty({ enum: MetodoPago }) @IsEnum(MetodoPago) metodo!: MetodoPago;
  @ApiProperty() @IsNumber() @Min(0.01) monto!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() referencia?: string;
  /** Solo EFECTIVO_USD: dólares entregados y pesos por dólar (el cambio se da en pesos). */
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) montoUsd?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) tipoCambio?: number;
  /** Solo MONEDERO_EMPLEADO: la empleada (usuario) a cuyo monedero se carga el consumo. */
  @ApiPropertyOptional() @IsOptional() @IsString() empleadoId?: string;
}

export class CobrarPedidoDto {
  @ApiProperty({ type: [PagoDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PagoDto)
  pagos!: PagoDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() cajeroId?: string;
}

export class CancelarPedidoDto {
  @ApiProperty() @IsString() motivo!: string;
  @ApiProperty() @IsString() autorizadoPorId!: string;
  /** Se valida server-side contra la contraseña real de `autorizadoPorId` (ver
   *  AuthService.verificarAutorizacion) — este endpoint es alcanzable desde cualquier sesión
   *  del POS (cajero incluido), así que la contraseña es la autorización real, no el rol de
   *  quien esté logueado en la terminal. Contraseña (no PIN) a propósito: cancelar una cuenta
   *  es más consecuente que iniciar sesión rápido, así que pide un candado más fuerte. */
  @ApiProperty() @IsString() @MinLength(6) password!: string;
}
