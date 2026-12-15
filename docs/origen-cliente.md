# Origen del cliente ("¿De dónde viene?")

Pedido de Hangar (14/12/2026) para **Benito Juárez**: saber si el cliente viene del gimnasio, del
hotel o de otro lugar.

- **Configuración (ERP → Reportes → 📍 Origen de clientes):** cada sucursal tiene su lista de
  lugares (agregar, renombrar, ▲▼ para el orden, quitar / volver a poner). Solo administradores.
  Una sucursal **sin lugares no pregunta nada** (Mecánicos); con al menos uno, sí.
- **Tablet (APK POS):** debajo de "Poner nombre al pedido" sale "📍 ¿De dónde viene el cliente?"
  con un botón por lugar. Es **obligatorio**: "Cobrar" no avanza sin elegir uno. Los pedidos de
  DiDi no lo llevan. La lista baja con el catálogo (`GET /origenes-cliente?sucursalId=`).
- **Venta:** la tablet guarda `origen_cliente_id` / `origen_cliente` y los manda en el
  `PEDIDO/CREATE` (`origenClienteId`, `origenClienteNombre`). El ERP los guarda en
  `pedidos.origenClienteId` y `origenClienteNombre` (nombre congelado). Si el lugar no es de esa
  sucursal, se guarda solo el nombre: la venta nunca se rechaza por esto.
- **Reporte:** `GET /origenes-cliente/reporte?sucursalId&desde&hasta`: ventas cobradas e importe por
  lugar; las que no lo tienen salen como "Sin dato".
