import { useEffect, useMemo, useState } from "react";
import { Alert, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from "react-native";
import { CanalOrigen, MetodoPago, TipoPedido, calcularUsoMonedero, cobroEnDolares, round2, type TotalesPedido } from "@hangar421/shared";
import { carritoMezclaDidi, esVentaDidi } from "../caja/origenVenta";
import { useCarritoStore } from "../store/carritoStore";
import { useAuthLocalStore } from "../store/authLocalStore";
import { usarColores } from "../store/temaStore";
import { abrirBaseDeDatos } from "../db/database";
import { confirmarVenta } from "../db/ventasRepo";
import { marcarPedidoDidiCobrado } from "../db/pedidosDidiRepo";
import { sincronizarPronto } from "../sync/syncEngine";
import { turnoAbierto } from "../db/turnosRepo";
import { listarMetodosPago, etiquetaMetodoPago } from "../db/metodosPagoRepo";
import { guardarTicketAlCobrar, imprimirTicket, ticketAlCobrar } from "../printing/imprimirTicket";
import { comandaActiva, imprimirComanda } from "../printing/imprimirComanda";
import { ModalAutorizacion } from "../components/ModalAutorizacion";
import type { Autorizador } from "../auth/autorizacion";
import { extrasCobrables, motivoCortesia, totalesConCortesia } from "../caja/cortesia";
import { PERMISOS_TERMINAL, tienePermiso } from "../auth/permisosTerminal";
import { SIN_DESCUENTOS, etiquetaDescuento, hayDescuentos, totalesConDescuentos, type DescuentosVenta } from "../caja/descuentoVenta";
import type { EmpleadaConCredito } from "../caja/creditoEmpleado";
import { empleadasDeSucursal, motivoNoDisponible, textoReinicio } from "../caja/creditoEmpleado";
import { obtenerOCrearSucursalIdLocal } from "../db/dispositivoLocal";
import { armarPagosMixtos, type EntradaMixta } from "../caja/pagoMixto";
import { ModalPagoMixto } from "../components/ModalPagoMixto";
import { listarMonederosConSaldo } from "../db/monederoRepo";
import { refrescarMonederos } from "../sync/terminalErp";
import { ModalDescuento } from "../components/ModalDescuento";
import { ModalCreditoEmpleado } from "../components/ModalCreditoEmpleado";

const ICONO: Record<MetodoPago, string> = {
  [MetodoPago.EFECTIVO]: "💵",
  [MetodoPago.EFECTIVO_USD]: "🇺🇸",
  [MetodoPago.TARJETA]: "💳",
  [MetodoPago.TRANSFERENCIA]: "🏦",
  [MetodoPago.QR]: "▦",
  [MetodoPago.OTRO]: "•",
  [MetodoPago.EN_LINEA]: "📱",
  [MetodoPago.MONEDERO_EMPLEADO]: "👛",
};

// Orden de calculadora/cajero: 1-2-3 arriba y la fila final punto-cero-borrar, con el
// cero centrado bajo el 8 — es donde lo busca el pulgar por costumbre. Antes empezaba en 7
// (orden de teclado numérico de PC), que en una tablet de mostrador obliga a mirar.
/** Acento naranja del cobro, el mismo del Comandero Móvil: método activo, recuadro de "Paga con"
 *  y botón Cancelar. Solo cambia el aspecto; el comportamiento de la pantalla es el de siempre. */
const NARANJA = "#FF6A13";

const TECLAS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "borrar"];

/** Cobro — nunca toca la red: la venta se escribe local primero SIEMPRE (a diferencia del
 *  Comandero, que intenta en línea primero contra una Estación LAN). La confirmación es
 *  irrevocable en cuanto `confirmarVenta` resuelve: la transacción SQLite ya es atómica por sí
 *  sola. La impresión (Fase 2e) queda deliberadamente FUERA de esta pantalla — nunca bloquea ni
 *  puede hacer fallar una venta ya confirmada. */
export function PosCobroScreen({ onCerrar, onCobrado }: { onCerrar: () => void; onCobrado: (ventaId: string, folio: number, total: number) => void }) {
  const { items, totales, limpiar, nombreCliente, origenCliente, pedidoDidiId } = useCarritoStore();
  const { usuario } = useAuthLocalStore();
  const colores = usarColores();
  const estilos = useMemo(() => crearEstilos(colores), [colores]);
  const totalesCarrito = totales();

  // Cortesía: la casa regala los productos; el cajero decide qué extras sí se cobran. Requiere el
  // PIN de un supervisor (mismo criterio que una cancelación). Con cortesía activa, todo lo de
  // abajo (cambio, teclado, confirmar) trabaja sobre lo que de verdad paga el cliente.
  const [cortesia, setCortesia] = useState<Autorizador | null>(null);
  const [pidiendoPinCortesia, setPidiendoPinCortesia] = useState(false);
  const [extrasCobrados, setExtrasCobrados] = useState<string[]>([]);
  const extras = useMemo(() => extrasCobrables(items), [items]);

  // Descuentos del cajero (general y/o por producto, sin PIN). Incompatibles con la cortesía, que ya
  // regala la venta: al activar una se quita la otra.
  const [descuentos, setDescuentos] = useState<DescuentosVenta>(SIN_DESCUENTOS);
  const [mostrandoDescuento, setMostrandoDescuento] = useState(false);
  const conDescuentos = hayDescuentos(descuentos);
  const calculoDescuentos = useMemo(() => totalesConDescuentos(items, descuentos), [items, descuentos]);
  const totalesBase: TotalesPedido = conDescuentos
    ? { subtotal: calculoDescuentos.subtotal, descuentoTotal: calculoDescuentos.descuentoTotal, impuesto: 0, total: calculoDescuentos.total }
    : totalesCarrito;
  const t = cortesia ? totalesConCortesia(totalesCarrito, items, extrasCobrados) : totalesBase;

  // Crédito de empleado: el monedero de la empleada paga lo que alcance de la cuenta y el resto se
  // cobra con el método de pago de abajo. El saldo se calcula (límite − consumos desde el último
  // reinicio), así que siempre sale de lo último guardado en la tablet.
  const [empleadas, setEmpleadas] = useState<EmpleadaConCredito[]>([]);
  const [empleadaId, setEmpleadaId] = useState<string | null>(null);
  const [mostrandoCredito, setMostrandoCredito] = useState(false);
  const empleada = empleadas.find((e) => e.usuarioId === empleadaId) ?? null;
  // Su crédito es solo en su sucursal: esta es la de la tablet.
  const [sucursalActual, setSucursalActual] = useState<string | null>(null);
  useEffect(() => {
    abrirBaseDeDatos().then(obtenerOCrearSucursalIdLocal).then(setSucursalActual).catch(() => undefined);
  }, []);
  const uso = empleada ? calcularUsoMonedero(t.total, empleada.saldo) : { montoMonedero: 0, restante: t.total };
  /** Lo que queda por cobrar con efectivo/tarjeta/etc. después del descuento y del monedero. */
  const totalOtro = uso.restante;
  /** false = no hay nada que cobrar con un método (cortesía total, monedero que cubre todo o 100% de descuento). */
  const hayRestante = !((cortesia || empleada || conDescuentos) && totalOtro === 0);
  const hayAjustes = !!cortesia || conDescuentos || !!empleada;

  // Venta del grupo DIDI: se marca como DiDi para separarla en el corte. En ese caso el método
  // de pago no viene preseleccionado: hay que preguntar cómo pagó (efectivo, tarjeta…).
  const categoriasCarrito = items.map((i) => i.categoria);
  const esDidi = esVentaDidi(categoriasCarrito);
  const mezclaDidi = carritoMezclaDidi(categoriasCarrito);
  const [metodoElegido, setMetodoElegido] = useState(false);
  const faltaElegirMetodo = esDidi && !metodoElegido && hayRestante;

  const [metodos, setMetodos] = useState<{ valor: MetodoPago; etiqueta: string; icono: string }[]>([]);
  const [metodoActivo, setMetodoActivo] = useState<MetodoPago>(MetodoPago.EFECTIVO);
  const [montoInput, setMontoInput] = useState("0");
  // Pago mixto (efectivo una parte, tarjeta o transferencia otra…): null = un solo método.
  const [mixto, setMixto] = useState<EntradaMixta[] | null>(null);
  const [mostrandoMixto, setMostrandoMixto] = useState(false);
  // Propina (en pesos), igual que en el Comandero Móvil: el teclado escribe en el recuadro activo.
  // Se suma a lo que paga el cliente y queda anotada en el pago ("Propina $20.00"); la venta sigue
  // valiendo su total. En efectivo cuenta para el corte porque ese dinero entra al cajón.
  const [propinaInput, setPropinaInput] = useState("0");
  const [editando, setEditando] = useState<"paga" | "propina">("paga");
  // Autorización / últimos 4 dígitos de la terminal del banco, o folio de la transferencia.
  const [referencia, setReferencia] = useState("");
  const [procesando, setProcesando] = useState(false);
  // Imprimir el ticket del cliente al confirmar, sin preguntar después. Se recuerda entre
  // ventas (config local) y se cambia aquí mismo o en Admin → Impresora.
  const [imprimirAlCobrar, setImprimirAlCobrar] = useState(false);
  useEffect(() => {
    abrirBaseDeDatos().then(ticketAlCobrar).then(setImprimirAlCobrar).catch(() => undefined);
  }, []);
  async function cambiarImprimirAlCobrar(valor: boolean) {
    setImprimirAlCobrar(valor);
    const db = await abrirBaseDeDatos();
    await guardarTicketAlCobrar(db, valor).catch(() => undefined);
  }
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const db = await abrirBaseDeDatos();
      const habilitados = await listarMetodosPago(db, true);
      setMetodos(habilitados.map((m) => ({ valor: m.tipo, etiqueta: etiquetaMetodoPago[m.tipo], icono: ICONO[m.tipo] })));
      if (habilitados[0]) setMetodoActivo(habilitados[0].tipo);
    })();
  }, []);

  // En una venta de DiDi se ofrece además "Pagado en línea" (el cliente ya pagó en la app): no es
  // un método configurable del dispositivo, solo tiene sentido para el grupo DIDI.
  // Va PRIMERO y viene preseleccionado: un pedido entregado por DiDi Food ya está pagado en la app.
  // Cobrarlo como "Tarjeta" inflaba la tarjeta del corte y no cuadraba con la terminal (Clip).
  const metodosDelCobro = esDidi
    ? [{ valor: MetodoPago.EN_LINEA, etiqueta: etiquetaMetodoPago[MetodoPago.EN_LINEA], icono: ICONO[MetodoPago.EN_LINEA] }, ...metodos]
    : metodos;
  useEffect(() => {
    if (!esDidi) return;
    setMetodoElegido(true);
    setMetodoActivo(MetodoPago.EN_LINEA);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [esDidi]);

  // Pesos por dólar del turno abierto (se pregunta al abrir caja). Sin él no se cobra en dólares.
  const [tipoCambio, setTipoCambio] = useState<number | null>(null);
  useEffect(() => {
    abrirBaseDeDatos().then(turnoAbierto).then((turno) => setTipoCambio(turno?.tipoCambioUsd ?? null)).catch(() => undefined);
  }, []);

  // El teclado ya no arma pagos parciales: es solo "con cuánto paga el cliente", para calcular el
  // cambio. Dejarlo en 0 significa pago exacto — ver `montoCobrado`. En dólares se teclean los
  // dólares entregados y no hay "exacto": hay que escribirlos.
  const recibido = Number(montoInput || 0);
  const enDolares = metodoActivo === MetodoPago.EFECTIVO_USD;
  const conTeclado = metodoActivo === MetodoPago.EFECTIVO || enDolares;
  // La propina solo se captura con teclado (efectivo en pesos o dólares).
  const propina = conTeclado && hayRestante && !mixto ? round2(Number(propinaInput || 0)) : 0;
  const aPagar = round2(totalOtro + propina);
  const cobroUsd = cobroEnDolares(aPagar, recibido, tipoCambio ?? 0);
  // Solo en efectivo cuenta lo tecleado; con tarjeta o transferencia siempre es el total exacto.
  const montoCobrado = metodoActivo === MetodoPago.EFECTIVO && recibido > 0 ? recibido : aPagar;
  const resultadoMixto = mixto ? armarPagosMixtos(totalOtro, mixto, tipoCambio) : null;
  const restante = !hayRestante ? 0 : resultadoMixto ? (resultadoMixto.error ? 0.01 : resultadoMixto.faltante) : enDolares ? (cobroUsd.suficiente ? 0 : Math.max(cobroUsd.faltanteMxn, 0.01)) : Math.max(0, aPagar - montoCobrado);
  const cambio = resultadoMixto ? resultadoMixto.cambio : enDolares ? cobroUsd.cambioMxn : Math.max(0, montoCobrado - aPagar);

  // En métodos distintos de efectivo el importe es el total exacto: si la cortesía cambia el total,
  // el monto mostrado debe seguirlo.
  useEffect(() => {
    if (!conTeclado) setMontoInput(totalOtro.toFixed(2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalOtro]);

  // Si cambia lo que se debe pagar (descuento o empleada), lo tecleado en "Paga con" ya no aplica.
  useEffect(() => {
    if (conTeclado) setMontoInput("0");
    // Lo repartido en un pago mixto era para el total anterior: se vuelve a capturar.
    setMixto(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empleadaId, descuentos, totalOtro]);

  async function recargarEmpleadas() {
    setEmpleadas(await listarMonederosConSaldo(await abrirBaseDeDatos()));
  }
  useEffect(() => {
    recargarEmpleadas().catch(() => undefined);
  }, []);

  /** Abre el buscador con lo que ya hay y, en paralelo, trae del ERP los consumos hechos en otras
   *  tablets/sucursales (si hay red) para que el saldo sea lo más al día posible. */
  function abrirCredito() {
    // El crédito de empleado no lleva descuento (regla del negocio).
    if (conDescuentos) {
      Alert.alert("Crédito de empleado", "Una venta con crédito de empleado no puede llevar descuento. Quita el descuento para usar el crédito.");
      return;
    }
    setMostrandoCredito(true);
    refrescarMonederos().then(recargarEmpleadas).catch(() => undefined);
  }

  function alternarCortesia() {
    if (cortesia) {
      setCortesia(null);
      setExtrasCobrados([]);
      return;
    }
    setPidiendoPinCortesia(true);
  }

  function alternarExtra(clave: string) {
    setExtrasCobrados((actuales) => (actuales.includes(clave) ? actuales.filter((c) => c !== clave) : [...actuales, clave]));
  }

  function elegirMetodo(metodo: MetodoPago) {
    // En un pedido de DiDi, cobrar con otro método se confirma: casi siempre es un error y
    // descuadra el corte contra la terminal de tarjeta.
    if (esDidi && metodo !== MetodoPago.EN_LINEA) {
      Alert.alert(
        "Pedido de DiDi",
        `Los pedidos de DiDi Food ya vienen pagados en la app ("Pagado en línea"). ¿De verdad el cliente pagó aquí con ${etiquetaMetodoPago[metodo]}?`,
        [
          { text: "No, fue en línea", style: "cancel", onPress: () => aplicarMetodo(MetodoPago.EN_LINEA) },
          { text: "Sí, pagó aquí", onPress: () => aplicarMetodo(metodo) },
        ],
      );
      return;
    }
    aplicarMetodo(metodo);
  }

  function aplicarMetodo(metodo: MetodoPago) {
    setMixto(null);
    setMetodoElegido(true);
    setMetodoActivo(metodo);
    // En efectivo el cajero teclea con cuánto le pagan; en los demás métodos el importe es
    // siempre el total exacto, así que no hay nada que teclear.
    setMontoInput(metodo === MetodoPago.EFECTIVO || metodo === MetodoPago.EFECTIVO_USD ? "0" : totalOtro.toFixed(2));
    setReferencia("");
    setPropinaInput("0");
    setEditando("paga");
  }

  function presionarTecla(tecla: string) {
    (editando === "propina" ? setPropinaInput : setMontoInput)((m) => {
      if (tecla === "borrar") return m.length > 1 ? m.slice(0, -1) : "0";
      if (tecla === ".") return m.includes(".") ? m : `${m}.`;
      return m === "0" ? tecla : m + tecla;
    });
  }

  async function confirmar() {
    if (!usuario) return;
    setError(null);
    // Un solo pago con el método activo. Si el cajero no tecleó nada se cobra el total exacto:
    // es el caso mayoritario y ahorra teclear el importe que ya está en pantalla.
    // Una cortesía completa (total $0) no lleva pago: no entró dinero por ningún método.
    // Fuera de efectivo no hay cambio: se registra el total exacto, con la referencia que haya
    // dado la terminal del banco o la transferencia (viaja al ERP en `pagos.referencia`).
    //
    // `monto` es siempre lo que el pago cubre (el total): lo entregado va aparte, para el ticket.
    // Antes en efectivo se guardaba lo entregado y el corte esperaba de más el cambio devuelto.
    // El saldo pudo cambiar desde que se eligió a la empleada (otra venta en esta tablet, o un
    // consumo que llegó del ERP): se vuelve a calcular y, si ya no cuadra, se pide revisar el cobro.
    if (empleada) {
      const frescas = await listarMonederosConSaldo(await abrirBaseDeDatos());
      const actual = frescas.find((e) => e.usuarioId === empleada.usuarioId);
      const usoActual = actual ? calcularUsoMonedero(t.total, actual.saldo) : null;
      const motivo = actual ? motivoNoDisponible(actual, sucursalActual, new Date(), t.total) : "Ya no tiene crédito en esta tablet";
      if (motivo) {
        setEmpleadas(frescas);
        setEmpleadaId(null);
        setError(`${empleada.nombre}: ${motivo}. No se puede usar su crédito.`);
        return;
      }
      if (conDescuentos) {
        setError("Una venta con crédito de empleado no puede llevar descuento.");
        return;
      }
      if (!usoActual || usoActual.montoMonedero !== uso.montoMonedero) {
        setEmpleadas(frescas);
        setError("El saldo de la empleada cambió. Revisa el cobro y confirma de nuevo.");
        return;
      }
    }
    const notaPropina = propina > 0 ? `Propina $${propina.toFixed(2)}` : undefined;
    const pago =
      metodoActivo === MetodoPago.EFECTIVO
        ? { metodo: metodoActivo, monto: aPagar, montoRecibido: montoCobrado, referencia: notaPropina }
        : enDolares
          ? { metodo: metodoActivo, monto: aPagar, montoUsd: recibido, tipoCambio: tipoCambio ?? undefined, referencia: notaPropina }
          : { metodo: metodoActivo, monto: totalOtro, referencia: referencia.trim() || undefined };
    if (hayRestante && !resultadoMixto && enDolares && !cobroUsd.suficiente) {
      setError(tipoCambio ? `Los dólares no alcanzan: faltan $${cobroUsd.faltanteMxn.toFixed(2)}.` : "Falta el tipo de cambio del dólar: fíjalo en Caja.");
      return;
    }
    // Crédito de empleado: un pago con lo que cubre el monedero + (si falta) otro con el método elegido.
    const pagoMonedero = empleada && uso.montoMonedero > 0
      ? [{ metodo: MetodoPago.MONEDERO_EMPLEADO, monto: uso.montoMonedero, referencia: `Crédito empleado: ${empleada.nombre}`, empleadoId: empleada.usuarioId }]
      : [];
    if (resultadoMixto && hayRestante && (resultadoMixto.error || resultadoMixto.faltante > 0)) {
      setError(resultadoMixto.error ?? `El pago mixto no cubre la cuenta: faltan $${resultadoMixto.faltante.toFixed(2)}.`);
      return;
    }
    const pagosFinales = [
      ...pagoMonedero,
      ...(resultadoMixto && hayRestante ? resultadoMixto.pagos : aPagar > 0 ? [pago] : []),
    ];
    setProcesando(true);
    try {
      const db = await abrirBaseDeDatos();
      const turno = await turnoAbierto(db);
      if (!turno) throw new Error("No hay un turno de caja abierto — abre caja antes de cobrar.");
      const venta = await confirmarVenta(
        db,
        { items, pagos: pagosFinales, totales: t, turnoId: turno.id, usuarioId: usuario.id, nombreCliente, origenCliente },
        {
          ...(cortesia ? { cortesia: { motivo: motivoCortesia(cortesia.nombre, items, extrasCobrados), autorizadoPorId: cortesia.id } } : {}),
          ...(conDescuentos && !cortesia ? { descuentos } : {}),
          // Cobrado desde el grupo DIDI: canal de plataforma + marca DiDi (corte y reportes).
          ...(esDidi ? { canalOrigen: CanalOrigen.PLATAFORMA_DELIVERY, tipo: TipoPedido.DOMICILIO, plataforma: "DIDI" as const, notas: "DiDi (cobrado en el POS)" } : {}),
        },
      );
      // Pedido de la lista "DiDi en preparación": ya se cobró, sale de la lista.
      if (pedidoDidiId) await marcarPedidoDidiCobrado(db, pedidoDidiId, venta.id).catch(() => undefined);
      limpiar();
      // Empuje inmediato al ERP. Antes la venta solo se encolaba y esperaba hasta 45 s al
      // siguiente tick del temporizador: era la causa principal de que una venta recién cobrada
      // no se viera en la web. No se espera (`await`) a propósito — la venta ya está confirmada
      // e irrevocable, y el cajero no debe quedarse mirando una pantalla bloqueada por la red.
      sincronizarPronto();
      // La venta ya está confirmada e irrevocable en este punto — lo que pase con la impresión
      // de aquí en adelante nunca la afecta (ver printing/imprimirTicket.ts). Se regresa a Venta
      // DE INMEDIATO, sin diálogo de por medio: el siguiente cliente no espera. La comanda de
      // preparación y (si el interruptor está encendido) el ticket salen en segundo plano; si
      // algo falla se avisa y se reimprime desde la pestaña Ventas.
      onCobrado(venta.id, venta.folioDia ?? venta.folioLocal, venta.total);
      comandaActiva(db)
        .then((activa) => (activa ? imprimirComanda(db, venta.id) : null))
        .then((r) => { if (r && !r.impreso) Alert.alert("No se imprimió la comanda", r.motivo ?? "Revisa la impresora en Admin → Impresora."); })
        .then(() => (imprimirAlCobrar ? imprimirTicket(db, venta.id) : null))
        .then((r) => { if (r && !r.impreso) Alert.alert("No se imprimió el ticket", r.motivo ?? "Inténtalo desde la pestaña Ventas."); })
        .catch(() => undefined);
    } catch (e: any) {
      setError(e.message ?? "No se pudo procesar el cobro");
    } finally {
      setProcesando(false);
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: colores.fondo }}>
      <View style={estilos.encabezado}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1 }}>
          <Text style={{ fontSize: 34 }}>💵</Text>
          <View>
            <Text style={estilos.encabezadoTitulo}>Cobrar cuenta</Text>
            <Text style={estilos.encabezadoSubtitulo}>
              Mostrador · {items.reduce((s, i) => s + i.cantidad, 0)} artículo{items.reduce((s, i) => s + i.cantidad, 0) === 1 ? "" : "s"}
            </Text>
          </View>
        </View>
        <TouchableOpacity onPress={onCerrar}><Text style={estilos.cerrar}>✕</Text></TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ padding: 16 }}>
        {items.map((item) => (
          <View key={item.id} style={estilos.filaItem}>
            <Text style={{ color: colores.texto }}>
              {item.cantidad}× {item.nombreProducto}
              {descuentos.porProducto[item.id] ? `  🏷 −${etiquetaDescuento(descuentos.porProducto[item.id])}` : ""}
            </Text>
            <Text style={{ color: colores.texto }}>${(item.precioUnitario * item.cantidad).toFixed(2)}</Text>
          </View>
        ))}

        <View style={estilos.totalesBox}>
          {hayAjustes && (
            <View style={estilos.filaTotal}><Text style={{ color: colores.texto }}>Subtotal</Text><Text style={{ color: colores.texto }}>${t.subtotal.toFixed(2)}</Text></View>
          )}
          {cortesia && (
            <View style={estilos.filaTotal}><Text style={{ color: colores.amber, fontWeight: "700" }}>🎁 Cortesía</Text><Text style={{ color: colores.amber, fontWeight: "700" }}>-${t.descuentoTotal.toFixed(2)}</Text></View>
          )}
          {!cortesia && calculoDescuentos.descuentoProductos > 0 && (
            <View style={estilos.filaTotal}><Text style={{ color: NARANJA, fontWeight: "700" }}>🏷 Descuento por producto</Text><Text style={{ color: NARANJA, fontWeight: "700" }}>-${calculoDescuentos.descuentoProductos.toFixed(2)}</Text></View>
          )}
          {!cortesia && descuentos.general && calculoDescuentos.descuentoGeneral > 0 && (
            <View style={estilos.filaTotal}><Text style={{ color: NARANJA, fontWeight: "700" }}>🏷 Descuento general ({etiquetaDescuento(descuentos.general)})</Text><Text style={{ color: NARANJA, fontWeight: "700" }}>-${calculoDescuentos.descuentoGeneral.toFixed(2)}</Text></View>
          )}
          {empleada && uso.montoMonedero > 0 && (
            <View style={estilos.filaTotal}><Text style={{ color: colores.green, fontWeight: "700" }}>👛 Crédito de {empleada.nombre.split(" ")[0]}</Text><Text style={{ color: colores.green, fontWeight: "700" }}>-${uso.montoMonedero.toFixed(2)}</Text></View>
          )}
          {propina > 0 && (
            <View style={estilos.filaTotal}><Text style={{ color: colores.green, fontSize: 15 }}>Propina</Text><Text style={{ color: colores.green, fontSize: 15, fontWeight: "700" }}>${propina.toFixed(2)}</Text></View>
          )}
          <View style={estilos.filaTotal}><Text style={[estilos.totalGrande, estilos.totalNaranja]}>{hayAjustes ? "A cobrar" : "Total"}</Text><Text style={[estilos.totalGrande, estilos.totalNaranja, { fontSize: 28 }]}>${aPagar.toFixed(2)}</Text></View>
        </View>

        {esDidi && (
          <View style={[estilos.totalesBox, { borderColor: "#FF7A00", borderWidth: 1, marginBottom: 10 }]}>
            <Text style={{ color: "#FF7A00", fontWeight: "800" }}>🛵 Pedido DiDi</Text>
            <Text style={{ color: colores.textoSecundario, fontSize: 12, marginTop: 2 }}>
              Se registra como venta de DiDi Food y sale aparte en el corte.
            </Text>
          </View>
        )}
        {mezclaDidi && (
          <View style={[estilos.totalesBox, { borderColor: colores.amber, borderWidth: 1, marginBottom: 10 }]}>
            <Text style={{ color: colores.amber, fontWeight: "700", fontSize: 13 }}>
              El carrito mezcla productos de DIDI con otros del mostrador: se cobra como venta de mostrador. Si es un pedido de DiDi, vacía el carrito y vuelve a armarlo solo con el grupo DIDI.
            </Text>
          </View>
        )}
        {!cortesia && (
          <>
            <Text style={estilos.subtitulo}>Descuento y crédito</Text>
            <View style={estilos.rejilla}>
              <TouchableOpacity
                onPress={() => (empleada
                  ? Alert.alert("Descuento", "Una venta con crédito de empleado no puede llevar descuento.")
                  : setMostrandoDescuento(true))}
                style={[estilos.botonChip, estilos.celdaMitad, conDescuentos && estilos.botonChipActivo, !!empleada && { opacity: 0.4 }]}
                accessibilityLabel="Descuento"
              >
                <Text style={[estilos.botonChipTexto, conDescuentos && { color: "#fff" }]}>🏷 DESCUENTO{conDescuentos ? " ✓" : ""}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={abrirCredito} style={[estilos.botonChip, estilos.celdaMitad, empleada && estilos.botonChipActivo]} accessibilityLabel="Crédito de empleado">
                <Text style={[estilos.botonChipTexto, empleada && { color: "#fff" }]}>👛 CRÉDITO EMPLEADO{empleada ? " ✓" : ""}</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
        {empleada && (
          <View style={[estilos.cortesiaBox, { borderColor: NARANJA }]}>
            <Text style={estilos.cortesiaTitulo}>👛 Crédito de {empleada.nombre}{empleada.sucursalNombre ? ` · ${empleada.sucursalNombre}` : ""}</Text>
            <Text style={estilos.cortesiaAyuda}>
              Saldo ${empleada.saldo.toFixed(2)} de ${empleada.limite.toFixed(0)} · se renueva {textoReinicio(empleada.proximoReinicio)} (no se acumula).
            </Text>
            <Text style={[estilos.cortesiaAyuda, { color: colores.texto, fontWeight: "700" }]}>
              Se cargan ${uso.montoMonedero.toFixed(2)} al monedero · le quedan ${(empleada.saldo - uso.montoMonedero).toFixed(2)}.
              {uso.restante > 0 ? ` Su saldo no alcanza para toda la cuenta: quita el crédito y cóbrala como compra normal.` : ""}
            </Text>
          </View>
        )}
        <Text style={estilos.subtitulo}>{esDidi ? "¿Cómo pagó el cliente?" : empleada && uso.restante > 0 ? "Método de pago para el resto" : "Método de pago"}</Text>
        {/* Métodos en rejilla de 3 columnas iguales: ordenados y fáciles de tocar. */}
        {hayRestante && (
          <View style={estilos.rejilla}>
            {metodosDelCobro.map((m) => {
              const activo = metodoActivo === m.valor && !faltaElegirMetodo && !mixto;
              return (
                <TouchableOpacity key={m.valor} onPress={() => elegirMetodo(m.valor)} style={[estilos.botonChip, estilos.celdaTercio, activo && estilos.botonChipActivo]} accessibilityLabel={m.etiqueta}>
                  <Text style={estilos.iconoMetodo}>{m.icono}</Text>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={[estilos.botonChipTexto, { textAlign: "center" }, activo && { color: "#fff" }]}>{m.etiqueta.toUpperCase()}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Pago mixto y cortesía aparte: no son un método, combinan o regalan la cuenta. */}
        {(hayRestante && metodosDelCobro.length > 1) || tienePermiso(usuario, PERMISOS_TERMINAL.VENTA_CORTESIA) ? (
          <View style={[estilos.rejilla, { marginTop: 10 }]}>
            {hayRestante && metodosDelCobro.length > 1 && (
              <TouchableOpacity onPress={() => setMostrandoMixto(true)} style={[estilos.botonChip, estilos.celdaMitad, estilos.botonMixto, mixto && estilos.botonMixtoActivo]} accessibilityLabel="Pago mixto">
                <Text numberOfLines={1} adjustsFontSizeToFit style={[estilos.botonChipTexto, { textAlign: "center", color: mixto ? "#fff" : colores.navy }]}>🔀 PAGO MIXTO{mixto ? " ✓" : ""}</Text>
                <Text style={[estilos.subtextoBoton, mixto && { color: "rgba(255,255,255,0.85)" }]}>Efectivo + tarjeta, etc.</Text>
              </TouchableOpacity>
            )}
            {/* Sin el permiso no se ofrece: el PIN de supervisor ya es obligatorio para la cortesía,
                así que la casilla decide quién puede siquiera pedirla. */}
            {tienePermiso(usuario, PERMISOS_TERMINAL.VENTA_CORTESIA) && (
              <TouchableOpacity onPress={alternarCortesia} style={[estilos.botonChip, estilos.celdaMitad, cortesia && estilos.botonChipCortesia]}>
                <Text numberOfLines={1} adjustsFontSizeToFit style={[estilos.botonChipTexto, { textAlign: "center" }, cortesia && { color: colores.navy }]}>🎁 CORTESÍA{cortesia ? " ✓" : ""}</Text>
                <Text style={estilos.subtextoBoton}>Con PIN de supervisor</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : null}

        {cortesia && (
          <View style={estilos.cortesiaBox}>
            <Text style={estilos.cortesiaTitulo}>🎁 Cortesía autorizada por {cortesia.nombre}</Text>
            <Text style={estilos.cortesiaAyuda}>Los productos no se cobran. Toca "Cortesía" otra vez para quitarla.</Text>
            {extras.length > 0 ? (
              <>
                <Text style={[estilos.cortesiaAyuda, { fontWeight: "700", color: colores.texto, marginTop: 10 }]}>¿Qué extras sí se cobran?</Text>
                {extras.map((e) => {
                  const cobrado = extrasCobrados.includes(e.clave);
                  return (
                    <TouchableOpacity key={e.clave} onPress={() => alternarExtra(e.clave)} style={estilos.filaExtra}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: colores.texto, fontWeight: "600" }}>{e.nombreExtra}</Text>
                        <Text style={estilos.cortesiaAyuda}>{e.nombreProducto} · {e.cantidad}× ${e.precioExtra.toFixed(2)} = ${e.importe.toFixed(2)}</Text>
                      </View>
                      <Text style={{ color: cobrado ? colores.green : colores.textoSecundario, marginRight: 8, fontWeight: "700" }}>{cobrado ? "Se cobra" : "Cortesía"}</Text>
                      <Switch value={cobrado} onValueChange={() => alternarExtra(e.clave)} />
                    </TouchableOpacity>
                  );
                })}
              </>
            ) : (
              <Text style={estilos.cortesiaAyuda}>Esta venta no lleva extras con costo: todo es cortesía.</Text>
            )}
          </View>
        )}

        {hayRestante && resultadoMixto && (
          <View style={estilos.totalesBox}>
            <Text style={[estilos.subtitulo, { marginTop: 0 }]}>🔀 Pago mixto</Text>
            {resultadoMixto.pagos.map((p, i) => (
              <View key={i} style={estilos.filaTotal}>
                <Text style={{ color: colores.texto, fontSize: 15 }}>
                  {etiquetaMetodoPago[p.metodo as MetodoPago] ?? p.metodo}
                  {p.montoUsd ? ` (US$${p.montoUsd.toFixed(2)})` : ""}
                  {p.montoRecibido && p.montoRecibido !== p.monto ? ` · entrega $${p.montoRecibido.toFixed(2)}` : ""}
                </Text>
                <Text style={{ color: colores.texto, fontSize: 15, fontWeight: "700" }}>${p.monto.toFixed(2)}</Text>
              </View>
            ))}
            <Text style={[estilos.totalGrande, { fontSize: 22, marginTop: 6, color: restante > 0 ? colores.red : colores.green }]}>
              {resultadoMixto.error ?? (restante > 0 ? `Falta cubrir: $${restante.toFixed(2)}` : `Cambio: $${cambio.toFixed(2)}`)}
            </Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
              <TouchableOpacity onPress={() => setMostrandoMixto(true)} style={estilos.botonChip}><Text style={estilos.botonChipTexto}>✏️ EDITAR MONTOS</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => setMixto(null)} style={estilos.botonChip}><Text style={[estilos.botonChipTexto, { color: colores.red }]}>QUITAR PAGO MIXTO</Text></TouchableOpacity>
            </View>
          </View>
        )}
        {hayRestante && !resultadoMixto && (
        <>
        {!conTeclado ? (
          // Sin integración con terminal: el cajero cobra en la terminal del banco y aquí solo
          // lo registra. No hay teclado de "paga con" porque no hay cambio que calcular.
          <View style={estilos.tecladoContenedor}>
            <Text style={estilos.etiquetaMonto}>
              {metodoActivo === MetodoPago.TARJETA
                ? `Cobra $${totalOtro.toFixed(2)} en la terminal del banco y confirma aquí.`
                : metodoActivo === MetodoPago.EN_LINEA
                  ? `El cliente ya pagó $${totalOtro.toFixed(2)} en la app de DiDi. No entra dinero al cajón.`
                  : `Registra el pago de $${totalOtro.toFixed(2)} y confirma aquí.`}
            </Text>
            <TextInput
              value={referencia}
              onChangeText={setReferencia}
              placeholder={metodoActivo === MetodoPago.TARJETA ? "Autorización o últimos 4 dígitos (opcional)" : metodoActivo === MetodoPago.EN_LINEA ? "Número de pedido DiDi (opcional)" : "Referencia (opcional)"}
              placeholderTextColor={colores.textoSecundario}
              maxLength={40}
              style={estilos.inputReferencia}
            />
          </View>
        ) : (
        <>
        <View style={estilos.totalesBox}>
          {enDolares && !tipoCambio ? (
            <Text style={[estilos.totalGrande, { color: colores.red, fontSize: 16 }]}>
              Falta el tipo de cambio del dólar. Fíjalo en la pestaña Caja.
            </Text>
          ) : (
            <Text style={[estilos.totalGrande, { fontSize: 24, color: restante > 0 ? colores.red : colores.green }]}>
              {restante > 0
                ? `Falta cubrir: $${(enDolares ? cobroUsd.faltanteMxn : restante).toFixed(2)}`
                : `Cambio${enDolares ? " en pesos" : ""}: $${cambio.toFixed(2)}`}
            </Text>
          )}
          {enDolares && tipoCambio ? (
            <Text style={estilos.etiquetaMonto}>
              US$1 = ${tipoCambio.toFixed(2)} · la cuenta de ${aPagar.toFixed(2)} son US${(aPagar / tipoCambio).toFixed(2)}
              {recibido > 0 ? ` · US$${recibido.toFixed(2)} = $${cobroUsd.equivalenteMxn.toFixed(2)}` : ""}
            </Text>
          ) : null}
        </View>

        <View style={estilos.tecladoContenedor}>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <TouchableOpacity onPress={() => setEditando("paga")} style={[estilos.cajaMonto, editando !== "paga" && estilos.cajaMontoInactiva]}>
              <Text style={[estilos.cajaMontoEtiqueta, editando !== "paga" && { color: colores.textoSecundario }]}>{enDolares ? "Paga con (US$)" : "Paga con"}</Text>
              <Text style={estilos.montoIngresado}>{enDolares ? "US$" : "$"}{montoInput}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setEditando("propina")} style={[estilos.cajaMonto, editando !== "propina" && estilos.cajaMontoInactiva]}>
              <Text style={[estilos.cajaMontoEtiqueta, editando !== "propina" && { color: colores.textoSecundario }]}>Propina</Text>
              <Text style={estilos.montoIngresado}>${propinaInput}</Text>
            </TouchableOpacity>
          </View>
          <Text style={[estilos.etiquetaMonto, { marginVertical: 8 }]}>
            {editando === "propina" ? "Escribe la propina" : enDolares ? "¿Con cuántos dólares paga?" : "Déjalo en 0 si paga el importe exacto"}
          </Text>
          {editando === "paga" && (
            <View style={estilos.filaRapidos}>
              {(enDolares ? [["Exacto", "0"], ["US$10", "10"], ["US$20", "20"], ["US$50", "50"]] : [["Exacto", "0"], ["$100", "100"], ["$200", "200"], ["$500", "500"]]).map(([etiqueta, valor]) => (
                <TouchableOpacity key={etiqueta} onPress={() => setMontoInput(valor)} style={estilos.botonRapido}>
                  <Text style={estilos.botonRapidoTexto}>{etiqueta}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
          <View style={estilos.teclado}>
            {TECLAS.map((k) => (
              <TouchableOpacity key={k} onPress={() => presionarTecla(k)} style={[estilos.tecla, k === "borrar" && estilos.teclaBorrar]}>
                <Text style={k === "borrar" ? estilos.teclaBorrarTexto : estilos.teclaTexto}>{k === "borrar" ? "⌫" : k}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        </>
        )}

        </>
        )}

        {error && <Text style={estilos.error}>{error}</Text>}

        {/* Ticket del cliente: se decide ANTES de confirmar, así al confirmar se vuelve a Venta
            sin preguntas. Se recuerda para las siguientes ventas. */}
        <View style={estilos.filaTicket}>
          <Text style={{ color: colores.texto, fontWeight: "700", flex: 1 }}>🖨 Imprimir ticket al confirmar</Text>
          <Switch value={imprimirAlCobrar} onValueChange={cambiarImprimirAlCobrar} />
        </View>

        <View style={{ flexDirection: "row", gap: 10, marginTop: 16, marginBottom: 30 }}>
          <TouchableOpacity onPress={onCerrar} style={[estilos.botonAccion, estilos.botonCancelar]}>
            <Text style={{ color: NARANJA, fontWeight: "600", fontSize: 16 }}>Cancelar</Text>
          </TouchableOpacity>
          {/* Bloquear en vez de dejar confirmar y fallar: si el importe tecleado no alcanza,
              `validarPagoSuficiente` rechazaría la venta con un error que el cajero ve
              demasiado tarde. */}
          <TouchableOpacity
            onPress={confirmar}
            disabled={procesando || restante > 0 || faltaElegirMetodo}
            style={[estilos.botonAccion, { flex: 2, backgroundColor: restante > 0 || faltaElegirMetodo ? colores.gray200 : colores.green }]}
          >
            <Text style={{ color: restante > 0 || faltaElegirMetodo ? colores.texto : "#fff", fontWeight: "800", fontSize: 17 }}>
              {procesando
                ? "Procesando…"
                : faltaElegirMetodo
                  ? "Elige el método de pago"
                  : !hayRestante
                    ? cortesia
                      ? "Confirmar cortesía"
                      : empleada
                        ? `Cargar a crédito de ${empleada.nombre.split(" ")[0]}`
                        : "Confirmar venta sin cobro"
                    : resultadoMixto
                      ? `Confirmar pago mixto $${aPagar.toFixed(2)}`
                      : `Confirmar pago $${aPagar.toFixed(2)}`}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {pidiendoPinCortesia && usuario && (
        <ModalAutorizacion
          titulo="Autorizar cortesía"
          descripcion={`Se regalarán los productos de esta venta ($${totalesCarrito.subtotal.toFixed(2)}). Hace falta el PIN de un supervisor o administrador.`}
          solicitanteId={usuario.id}
          onCancelar={() => setPidiendoPinCortesia(false)}
          onAutorizado={(autorizador) => {
            setDescuentos(SIN_DESCUENTOS);
            setEmpleadaId(null);
            setCortesia(autorizador);
            setExtrasCobrados([]);
            setPidiendoPinCortesia(false);
          }}
        />
      )}

      {mostrandoDescuento && (
        <ModalDescuento
          items={items}
          inicial={descuentos}
          onAplicar={(d) => { setDescuentos(d); setMostrandoDescuento(false); }}
          onCerrar={() => setMostrandoDescuento(false)}
        />
      )}
      {mostrandoMixto && (
        <ModalPagoMixto
          total={totalOtro}
          metodos={metodosDelCobro}
          tipoCambio={tipoCambio}
          inicial={mixto}
          onUsar={(entradas) => { setMixto(entradas); setMetodoElegido(true); setMostrandoMixto(false); }}
          onCerrar={() => setMostrandoMixto(false)}
        />
      )}
      {mostrandoCredito && (
        <ModalCreditoEmpleado
          empleadas={empleadasDeSucursal(empleadas, sucursalActual)}
          sucursalActualId={sucursalActual}
          total={t.total}
          seleccionadaId={empleadaId}
          onElegir={(e) => { setEmpleadaId(e.usuarioId); setMostrandoCredito(false); }}
          onQuitar={() => { setEmpleadaId(null); setMostrandoCredito(false); }}
          onCerrar={() => setMostrandoCredito(false)}
        />
      )}
    </View>
  );
}

function crearEstilos(colores: ReturnType<typeof usarColores>) {
  return StyleSheet.create({
    encabezado: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 18, paddingVertical: 16, backgroundColor: colores.navy, borderBottomWidth: 4, borderBottomColor: NARANJA },
    encabezadoTitulo: { color: "#fff", fontWeight: "800", fontSize: 22 },
    encabezadoSubtitulo: { color: "#CFD8E6", fontSize: 14 },
    cerrar: { color: "#fff", fontSize: 26 },
    filaItem: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
    totalesBox: { borderTopWidth: 1, borderTopColor: colores.borde, marginTop: 10, paddingTop: 10 },
    filaTotal: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 2 },
    totalGrande: { color: colores.navyTexto, fontWeight: "800", fontSize: 18 },
    totalNaranja: { color: NARANJA, fontSize: 26 },
    subtitulo: { fontWeight: "700", fontSize: 17, color: colores.texto, marginTop: 16, marginBottom: 8 },
    botonChip: { paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, backgroundColor: colores.superficie, borderWidth: 1, borderColor: colores.borde, minHeight: 50, justifyContent: "center" },
    botonChipActivo: { backgroundColor: NARANJA, borderColor: NARANJA },
    botonChipTexto: { color: colores.texto, fontWeight: "800", fontSize: 15, letterSpacing: 0.3 },
    botonChipCortesia: { backgroundColor: colores.amber, borderColor: colores.amber },
    rejilla: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
    celdaTercio: { flexBasis: "30%", flexGrow: 1, alignItems: "center", paddingHorizontal: 8, minHeight: 72 },
    celdaMitad: { flexBasis: "45%", flexGrow: 1, alignItems: "center", paddingHorizontal: 8 },
    iconoMetodo: { fontSize: 22, marginBottom: 4 },
    botonMixto: { borderColor: colores.navy, borderWidth: 2, minHeight: 64 },
    botonMixtoActivo: { backgroundColor: colores.navy, borderColor: colores.navy },
    subtextoBoton: { fontSize: 11, color: colores.textoSecundario, marginTop: 2, textAlign: "center" },
    cortesiaBox: { marginTop: 14, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: colores.amber, backgroundColor: colores.superficie },
    cortesiaTitulo: { fontWeight: "800", color: colores.texto, fontSize: 15 },
    cortesiaAyuda: { fontSize: 12, color: colores.textoSecundario, marginTop: 4, lineHeight: 17 },
    filaExtra: { flexDirection: "row", alignItems: "center", paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colores.borde },
    tecladoContenedor: { marginTop: 12, backgroundColor: colores.superficie, borderRadius: 18, padding: 12 },
    inputReferencia: { borderWidth: 1, borderColor: colores.borde, borderRadius: 8, padding: 12, minHeight: 48, marginTop: 10, color: colores.texto, backgroundColor: colores.superficie, fontSize: 15 },
    etiquetaMonto: { fontSize: 12, textAlign: "center", color: colores.textoSecundario, marginBottom: 2 },
    cajaMonto: { flex: 1, borderWidth: 2, borderColor: NARANJA, borderRadius: 14, paddingVertical: 10, alignItems: "center", backgroundColor: colores.fondo },
    cajaMontoInactiva: { borderColor: colores.borde },
    filaRapidos: { flexDirection: "row", gap: 8, marginBottom: 10 },
    botonRapido: { flex: 1, height: 40, borderRadius: 10, borderWidth: 1, borderColor: NARANJA, alignItems: "center", justifyContent: "center", backgroundColor: colores.fondo },
    botonRapidoTexto: { color: colores.texto, fontWeight: "800", fontSize: 14 },
    cajaMontoEtiqueta: { color: NARANJA, fontWeight: "700", fontSize: 13 },
    montoIngresado: { fontSize: 30, fontWeight: "800", textAlign: "center", color: colores.texto },
    teclado: { flexDirection: "row", flexWrap: "wrap", rowGap: 8, justifyContent: "space-between" },
    tecla: { width: "32%", height: 58, backgroundColor: colores.fondo, borderRadius: 12, borderWidth: 1, borderColor: colores.borde, alignItems: "center", justifyContent: "center" },
    teclaTexto: { fontSize: 26, fontWeight: "800", color: colores.texto },
    teclaBorrar: { backgroundColor: colores.red + "2E" },
    teclaBorrarTexto: { fontSize: 26, fontWeight: "800", color: colores.red },
    error: { color: colores.red, marginTop: 12 },
    filaTicket: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14, padding: 12, borderRadius: 10, backgroundColor: colores.superficie, borderWidth: 1, borderColor: colores.borde },
    botonAccion: { flex: 1, paddingHorizontal: 12, borderRadius: 14, alignItems: "center", height: 58, justifyContent: "center" },
    botonCancelar: { backgroundColor: "transparent", borderWidth: 1, borderColor: colores.borde },
  });
}
