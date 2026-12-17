import { useEffect, useState, useMemo } from "react";
import { useNavidad } from "../store/navidadStore";
import { Foquitos, GorroSanta, Nieve } from "../components/Navidad";
import { ActivityIndicator, Alert, BackHandler, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { diasDeTurnoAbierto } from "@hangar421/shared";
import { useAuthLocalStore } from "../store/authLocalStore";
import { useSyncStatusStore, type EstadoSync } from "../store/syncStatusStore";
import { usarColores } from "../store/temaStore";
import { procesarCola } from "../sync/syncEngine";
import { subirAlErp, textoResumenSubida } from "../sync/subirAlErp";
import { abrirBaseDeDatos } from "../db/database";
import { listarTicketsPendientes } from "../db/ticketsRepo";
import { obtenerNombreSucursal } from "../db/dispositivoLocal";
import { turnoPendienteDeDiaAnterior, type TurnoPendiente } from "../db/turnosRepo";
import { useBotonAtras } from "../hooks/useBotonAtras";
import { useExigirPermiso } from "../hooks/useExigirPermiso";
import { PERMISOS_TERMINAL, esRolAdmin, type PermisoTerminal } from "../auth/permisosTerminal";
import { ModalRenombrarSucursal } from "../components/ModalRenombrarSucursal";
import { ModalAutorizacion } from "../components/ModalAutorizacion";
import { SelectorSucursal } from "../components/SelectorSucursal";
import { useCarritoStore } from "../store/carritoStore";
import { PosVentaScreen } from "./PosVentaScreen";
import { PosCobroScreen } from "./PosCobroScreen";
import { PosCajaScreen } from "./PosCajaScreen";
import { PosConsultarVentasScreen } from "./PosConsultarVentasScreen";
import { ConexionErpScreen } from "./ConexionErpScreen";
import { PosAdminCatalogoScreen } from "./PosAdminCatalogoScreen";
import { PosAdminReportesScreen } from "./PosAdminReportesScreen";
import { PosAdminUsuariosScreen } from "./PosAdminUsuariosScreen";
import { PosAdminPagosScreen } from "./PosAdminPagosScreen";
import { PosAdminInventarioScreen } from "./PosAdminInventarioScreen";
import { PosAdminSincronizacionScreen } from "./PosAdminSincronizacionScreen";
import { PosAdminImpresoraScreen } from "./PosAdminImpresoraScreen";
import { PosAdminPlataformasScreen } from "./PosAdminPlataformasScreen";
import { useAvisosDelivery } from "../plataformas/useAvisosDelivery";
import { useFrescuraErp } from "../sync/useFrescuraErp";
import { useCambiosErp } from "../sync/useCambiosErp";
import { useNotificacionesDidi, type PedidoDetectado } from "../plataformas/useNotificacionesDidi";
import { nombrePedidoDidi } from "../plataformas/notificacionesDidi";
import type { ItemPedidoDidi } from "../plataformas/productosDidi";
import { cancelarPedidoDidi, crearPedidoDidi, listarPedidosDidiEnPreparacion, type PedidoDidiLocal } from "../db/pedidosDidiRepo";
import { ModalPedidoDidi } from "../components/ModalPedidoDidi";
import { ListaPedidosDidi } from "../components/ListaPedidosDidi";
import { ReciboEnPantallaScreen } from "./ReciboEnPantallaScreen";

type Pantalla = "venta" | "cobro" | "caja" | "consultar" | "admin";
type PantallaAdmin = "catalogo" | "inventario" | "reportes" | "usuarios" | "pagos" | "sync" | "impresora" | "plataformas";

const TABS: { id: Pantalla; etiqueta: string }[] = [
  { id: "venta", etiqueta: "Venta" },
  { id: "caja", etiqueta: "Caja" },
];

/** Subpantallas de Admin y el permiso que abre cada una. Usuarios no lleva permiso: gestionar
 *  quién puede hacer qué es solo de administradores, si no un cajero podría darse todo. */
const SECCIONES_ADMIN: { id: PantallaAdmin; etiqueta: string; permiso: PermisoTerminal | null; tambien?: PermisoTerminal }[] = [
  // Catálogo también abre con el permiso de Promociones: ahí viven, aunque la persona no pueda
  // editar productos ni categorías (la pantalla muestra solo lo que le corresponde).
  { id: "catalogo", etiqueta: "Catálogo", permiso: PERMISOS_TERMINAL.ADMIN_CATALOGO, tambien: PERMISOS_TERMINAL.ADMIN_PROMOCIONES },
  { id: "inventario", etiqueta: "Inventario", permiso: PERMISOS_TERMINAL.ADMIN_INVENTARIO },
  { id: "reportes", etiqueta: "Reportes", permiso: PERMISOS_TERMINAL.ADMIN_REPORTES },
  { id: "usuarios", etiqueta: "Usuarios", permiso: null },
  { id: "sync", etiqueta: "Sincronización", permiso: PERMISOS_TERMINAL.ADMIN_SINCRONIZACION },
  { id: "pagos", etiqueta: "Pagos", permiso: PERMISOS_TERMINAL.ADMIN_PAGOS },
  { id: "impresora", etiqueta: "Impresora", permiso: PERMISOS_TERMINAL.ADMIN_IMPRESORA },
  { id: "plataformas", etiqueta: "Delivery", permiso: PERMISOS_TERMINAL.ADMIN_PLATAFORMAS },
];

const ETIQUETA_SYNC: Record<EstadoSync, string> = {
  SIN_CONEXION: "○ Sin conexión",
  PENDIENTE: "◐ Conectado al ERP",
  SINCRONIZADO: "● Conectado al ERP",
  ERROR: "✕ Error de conexión",
};

export function PosNavigator() {
  const { usuario, salir, misSucursales, elegirSucursal } = useAuthLocalStore();
  const carritoConProductos = useCarritoStore((s) => s.items.length > 0);
  const fijarNombreCliente = useCarritoStore((s) => s.fijarNombreCliente);
  const sync = useSyncStatusStore();
  const colores = usarColores();
  const estilos = useMemo(() => crearEstilos(colores), [colores]);
  const navidad = useNavidad();
  const { exigir, modalPermiso, puede } = useExigirPermiso();
  // Las secciones de Admin se ocultan (no piden PIN): son navegación, no una acción puntual.
  const seccionesAdmin = SECCIONES_ADMIN.filter((s) => (s.permiso ? puede(s.permiso) || (!!s.tambien && puede(s.tambien)) : esRolAdmin(usuario?.rol)));
  const tabs = [
    ...TABS,
    ...(puede(PERMISOS_TERMINAL.VENTAS_CONSULTAR) ? [{ id: "consultar" as Pantalla, etiqueta: "Ventas" }] : []),
    ...(seccionesAdmin.length > 0 ? [{ id: "admin" as Pantalla, etiqueta: "Admin" }] : []),
  ];
  const seccionInicial = seccionesAdmin[0]?.id ?? "catalogo";
  const puedeDelivery = puede(PERMISOS_TERMINAL.ADMIN_PLATAFORMAS);

  const [pantalla, setPantalla] = useState<Pantalla>("venta");
  const [pantallaAdmin, setPantallaAdmin] = useState<PantallaAdmin>(seccionInicial);
  const [ultimoFolio, setUltimoFolio] = useState<{ folio: number; total: number } | null>(null);
  const [mostrarConexion, setMostrarConexion] = useState(false);
  const [reciboPendiente, setReciboPendiente] = useState<string | null>(null);
  const [sucursalActiva, setSucursalActiva] = useState<string | null>(null);
  const [renombrando, setRenombrando] = useState(false);
  // Terminal multisucursal: elegir otra de las sucursales asignadas a quien tiene la sesión.
  const [eligiendoSucursal, setEligiendoSucursal] = useState(false);
  // Cambia con cada cambio de sucursal: remonta la venta (catálogo con los precios de la nueva)
  // y vuelve a revisar el aviso de turno pendiente, que es por sucursal.
  const [versionSucursal, setVersionSucursal] = useState(0);
  // Qué acción sensible está esperando el PIN de un gerente: cambiar de sucursal o renombrarla.
  // Ambas afectan a dónde acaban las ventas o a cómo se identifica la sucursal en el ERP.
  const [autorizando, setAutorizando] = useState<"cambiar" | "renombrar" | null>(null);

  // Pedidos de DiDi / Uber Eats / Rappi: se revisan en segundo plano en cualquier pantalla y
  // avisan con banner, vibración y sonido (ver plataformas/useAvisosDelivery.ts).
  const delivery = useAvisosDelivery(puedeDelivery && !mostrarConexion);
  function abrirDelivery() {
    delivery.descartarAviso();
    setPantallaAdmin("plataformas");
    setPantalla("admin");
  }

  // Pedidos que anuncia la app de DiDi instalada en ESTA tablet (notificaciones): avisan igual
  // que los de la bandeja del ERP y, al tocar, dejan la Venta lista para capturar el pedido con
  // su número y el grupo DIDI abierto (ver plataformas/useNotificacionesDidi.ts).
  // Datos del ERP viejos (descarga fallando o sin red mucho tiempo): banda ámbar con Reintentar.
  const frescura = useFrescuraErp(sync.conectadoAlErp && !mostrarConexion);
  // Cambios hechos en el ERP: pitido + "Descargar modificación de ERP" al momento.
  const cambiosErp = useCambiosErp(sync.conectadoAlErp && !mostrarConexion);

  const didi = useNotificacionesDidi((puede(PERMISOS_TERMINAL.VENTA_COBRAR) || puedeDelivery) && !mostrarConexion, (numero) => {
    recargarPedidosDidi();
    Alert.alert("DiDi canceló un pedido", `El pedido #${numero} se canceló en DiDi y se quitó de la lista de preparación.`);
  });
  const [categoriaSugerida, setCategoriaSugerida] = useState<string | null>(null);
  /** Tocar el aviso abre la ventana con lo que llegó de DiDi para revisarlo y confirmarlo. */
  const [pedidoDidiAbierto, setPedidoDidiAbierto] = useState<PedidoDetectado | null>(null);
  function registrarDidi(p: PedidoDetectado) {
    didi.descartarAviso();
    setPedidoDidiAbierto(p);
  }

  /** Como antes de la lista: Venta abierta en el grupo DIDI con el nombre del pedido. */
  function capturarDidiEnVenta(p: PedidoDetectado) {
    if (carritoConProductos) {
      Alert.alert("Hay una venta en curso", "Cobra o vacía la venta actual y vuelve a tocar el aviso de DiDi.");
      return;
    }
    fijarNombreCliente(nombrePedidoDidi(p));
    didi.atender(p.id);
    setPedidoDidiAbierto(null);
    setCategoriaSugerida("DIDI");
    setPantalla("venta");
  }

  // Pedidos de DiDi confirmados que se están preparando y esperan al repartidor.
  const [pedidosDidi, setPedidosDidi] = useState<PedidoDidiLocal[]>([]);
  const cargarPedidoDidiEnCarrito = useCarritoStore((s) => s.cargarPedidoDidi);
  async function recargarPedidosDidi() {
    try {
      setPedidosDidi(await listarPedidosDidiEnPreparacion(await abrirBaseDeDatos()));
    } catch {
      /* la lista es de apoyo: sin ella se sigue pudiendo capturar en Venta */
    }
  }
  useEffect(() => { recargarPedidosDidi(); }, [pantalla]);

  async function confirmarPedidoDidi(p: PedidoDetectado, items: ItemPedidoDidi[]) {
    const db = await abrirBaseDeDatos();
    await crearPedidoDidi(db, { numero: p.numeroPedido, cliente: p.cliente, totalLeido: p.total, textoOriginal: [p.titulo, p.texto].filter(Boolean).join("\n"), items });
    didi.atender(p.id);
    setPedidoDidiAbierto(null);
    await recargarPedidosDidi();
  }

  /** Llegó el repartidor: la venta queda con los productos del pedido y se pasa a cobrar. */
  function cobrarPedidoDidi(p: PedidoDidiLocal) {
    if (carritoConProductos) {
      Alert.alert("Hay una venta en curso", "Cobra o vacía la venta actual y vuelve a tocar Cobrar en el pedido de DiDi.");
      return;
    }
    const nombre = ["DiDi", p.numero ? `#${p.numero}` : null, p.cliente].filter(Boolean).join(" ");
    cargarPedidoDidiEnCarrito(
      p.id,
      nombre,
      p.items
        .filter((i) => i.productoId)
        .map((i) => ({
          productoId: i.productoId!, nombreProducto: i.nombreProducto ?? "", cantidad: i.cantidad,
          precioUnitario: i.precioUnitario ?? 0, categoria: i.categoria ?? undefined, modificadores: [],
        })),
    );
    exigir(PERMISOS_TERMINAL.VENTA_COBRAR, () => setPantalla("cobro"));
  }

  async function cancelarPedidoDidiLocal(p: PedidoDidiLocal) {
    await cancelarPedidoDidi(await abrirBaseDeDatos(), p.id);
    await recargarPedidosDidi();
  }

  // Indicador de sucursal activa: se recarga al volver de la pantalla de conexión, que es el
  // único sitio donde puede cambiar. Se lee de la base local, no del ERP, para que siga
  // visible sin conexión.
  useEffect(() => {
    if (mostrarConexion) return;
    abrirBaseDeDatos()
      .then(obtenerNombreSucursal)
      .then(setSucursalActiva)
      .catch(() => undefined);
  }, [mostrarConexion, versionSucursal]);

  /**
   * Aviso de turno sin cerrar desde un día anterior (solo avisa, no bloquea). Se revisa al
   * entrar, al cambiar de pestaña —así desaparece al volver de Caja tras cerrarlo— y cada 10
   * minutos, porque el cambio de día ocurre con la app abierta. Sale de la base local: funciona
   * sin conexión. "Entendido" lo oculta para ESE turno hasta el próximo inicio de sesión.
   */
  const [turnoPendiente, setTurnoPendiente] = useState<TurnoPendiente | null>(null);
  const [avisoOcultoDe, setAvisoOcultoDe] = useState<string | null>(null);
  useEffect(() => {
    if (mostrarConexion) return;
    const revisar = () =>
      abrirBaseDeDatos()
        .then((db) => turnoPendienteDeDiaAnterior(db))
        .then(setTurnoPendiente)
        .catch(() => undefined);
    revisar();
    const intervalo = setInterval(revisar, 10 * 60_000);
    return () => clearInterval(intervalo);
  }, [pantalla, mostrarConexion, versionSucursal]);

  /**
   * Botón atrás de Android: un paso atrás de verdad, en vez de cerrar la app.
   *
   * El orden va de lo más anidado a lo más general, que es el orden en que el usuario "entró":
   * pantalla de conexión o recibo → subpantalla de Admin → pestaña secundaria → Venta. Solo
   * estando ya en Venta se deja salir, y preguntando: en una tablet de mostrador ese botón se
   * roza constantemente y cerrar el POS a media jornada no puede ser un accidente de un toque.
   */
  useBotonAtras(() => {
    if (autorizando) { setAutorizando(null); return true; }
    if (renombrando) { setRenombrando(false); return true; }
    if (eligiendoSucursal) { setEligiendoSucursal(false); return true; }
    if (mostrarConexion) { setMostrarConexion(false); return true; }
    if (reciboPendiente) { setReciboPendiente(null); return true; }

    if (pantalla === "admin" && pantallaAdmin !== seccionInicial) { setPantallaAdmin(seccionInicial); return true; }
    if (pantalla !== "venta") { setPantalla("venta"); return true; }

    Alert.alert("Salir del Punto de Venta", "¿Seguro que quieres cerrar la aplicación?", [
      { text: "Cancelar", style: "cancel" },
      { text: "Salir", style: "destructive", onPress: () => BackHandler.exitApp() },
    ]);
    return true;
  }, [autorizando, renombrando, eligiendoSucursal, mostrarConexion, reciboPendiente, pantalla, pantallaAdmin, seccionInicial]);

  /** Tocar la sucursal ya no lleva directo a Conexión: desde aquí se puede tanto cambiar de
   *  sucursal como corregir su nombre, que son las dos cosas que se buscan en ese sitio. */
  function tocarSucursal() {
    if (!sucursalActiva) { setMostrarConexion(true); return; }
    Alert.alert(
      sucursalActiva,
      "¿Qué quieres hacer con esta sucursal?",
      [
        { text: "Cancelar", style: "cancel" },
        // Solo si esta persona tiene varias sucursales en esta terminal. No pide PIN de gerente:
        // únicamente ofrece las sucursales que el ERP ya le asignó.
        ...(misSucursales.length > 1 ? [{ text: "Trabajar en otra de mis sucursales", onPress: () => setEligiendoSucursal(true) }] : []),
        { text: "Cambiar nombre", onPress: () => setAutorizando("renombrar") },
        { text: "Cambiar de sucursal", onPress: () => setAutorizando("cambiar") },
      ],
    );
  }

  /**
   * Sincroniza y cuenta qué pasó.
   *
   * Antes "Sincronizar ahora" disparaba `procesarCola` y cerraba el diálogo sin decir nada: si
   * fallaba —que es justo cuando se pulsa— no había ninguna señal ni salida. Ahora el resultado
   * se muestra y ofrece enlazar de nuevo con un código, que es lo que resuelve el caso en el que
   * el enlace de la terminal es lo que está roto (token revocado, sucursal reasignada, terminal
   * dada de baja desde el ERP).
   */
  async function sincronizarAhora() {
    const antes = useSyncStatusStore.getState().pendientes;
    await procesarCola(true).catch(() => undefined);
    const despues = useSyncStatusStore.getState();

    const enviados = Math.max(0, antes - despues.pendientes);
    const fallo = despues.estado === "ERROR" || despues.estado === "SIN_CONEXION";

    const titulo = fallo ? "No se pudo sincronizar" : "Sincronización terminada";
    const detalle = fallo
      ? `${despues.ultimoError ?? "El ERP no respondió."}${despues.pendientes > 0 ? `\n\nQuedan ${despues.pendientes} evento(s) sin enviar. No se pierde nada: se reintenta solo.` : ""}`
      : enviados > 0
        ? `Se enviaron ${enviados} evento(s) al ERP.`
        : "Todo estaba al día, no había nada pendiente.";

    Alert.alert(titulo, `${detalle}\n\n¿Quieres volver a enlazar esta terminal con un código nuevo?`, [
      { text: "No, cerrar", style: "cancel" },
      { text: "Poner código nuevo", onPress: () => setMostrarConexion(true) },
    ]);
  }

  /** Botón "Subir a ERP" de la barra superior: corrige lo que la tablet puede corregir, reenvía
   *  todo lo pendiente y dice qué subió y qué no (ver sync/subirAlErp.ts). */
  const [subiendo, setSubiendo] = useState(false);
  async function subirErp() {
    if (subiendo) return;
    setSubiendo(true);
    try {
      const resumen = await subirAlErp();
      const { titulo, detalle } = textoResumenSubida(resumen);
      Alert.alert(titulo, detalle, [
        { text: "Cerrar", style: "cancel" },
        ...(resumen.sinEnlace ? [{ text: "Enlazar terminal", onPress: () => setMostrarConexion(true) }] : []),
        ...(resumen.problemas.length > 0 ? [{ text: "Ver detalle", onPress: () => { setPantalla("admin"); setPantallaAdmin("sync"); } }] : []),
      ]);
    } catch (e: any) {
      Alert.alert("No se pudo subir", e?.message ?? "Error inesperado. No se perdió nada: inténtalo de nuevo.");
    } finally {
      setSubiendo(false);
    }
  }

  function tocarIndicadorSync() {
    if (!sync.conectadoAlErp) {
      setMostrarConexion(true);
      return;
    }
    Alert.alert(
      "Sincronización",
      `${ETIQUETA_SYNC[sync.estado]}${sync.pendientes > 0 ? `\n${sync.pendientes} evento(s) pendiente(s)` : ""}${sync.ultimoError ? `\n\n${sync.ultimoError}` : ""}`,
      [
        { text: "Cerrar", style: "cancel" },
        { text: "Sincronizar ahora", onPress: () => { sincronizarAhora(); } },
        { text: "Ver detalle", onPress: () => { setPantalla("admin"); setPantallaAdmin("sync"); } },
        { text: "Configurar conexión", onPress: () => setMostrarConexion(true) },
      ],
    );
  }

  function confirmarSalir() {
    Alert.alert("Cerrar sesión", "¿Seguro que quieres cerrar tu sesión?", [
      { text: "Cancelar", style: "cancel" },
      { text: "Cerrar sesión", style: "destructive", onPress: salir },
    ]);
  }

  async function cobroConfirmado(ventaId: string, folio: number, total: number) {
    setUltimoFolio({ folio, total });
    setCategoriaSugerida(null);
    setPantalla("venta");
    // El ticket ya se intentó imprimir dentro de PosCobroScreen (best-effort, después de
    // confirmar la venta) — si sigue pendiente, este es el respaldo en pantalla.
    const db = await abrirBaseDeDatos();
    const pendientes = await listarTicketsPendientes(db);
    if (pendientes.some((p) => p.id === ventaId)) setReciboPendiente(ventaId);
  }

  async function cambiarAMiSucursal(sucursal: { id: string; nombre: string }) {
    // Los productos del carrito se cotizaron con los precios de la sucursal actual.
    if (carritoConProductos) {
      Alert.alert("Hay una venta en curso", "Cobra o vacía la venta actual antes de cambiar de sucursal.");
      return;
    }
    await elegirSucursal(sucursal);
    setEligiendoSucursal(false);
    setPantalla("venta");
    setVersionSucursal((v) => v + 1);
  }

  if (eligiendoSucursal) {
    return (
      <View style={{ flex: 1, backgroundColor: colores.fondo, justifyContent: "center", padding: 20 }}>
        <SelectorSucursal
          titulo="¿En qué sucursal vas a trabajar?"
          opciones={misSucursales}
          actual={misSucursales.find((s) => s.nombre === sucursalActiva)?.id}
          onElegir={cambiarAMiSucursal}
          onCancelar={() => setEligiendoSucursal(false)}
        />
      </View>
    );
  }

  if (mostrarConexion) {
    return <ConexionErpScreen onCerrar={() => setMostrarConexion(false)} onConectado={() => setMostrarConexion(false)} />;
  }

  if (reciboPendiente) {
    return <ReciboEnPantallaScreen ventaId={reciboPendiente} onCerrar={() => setReciboPendiente(null)} />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: colores.fondo }}>
      <View style={estilos.header}>
        <View style={{ flex: 1 }}>
          <Text style={estilos.headerTitulo} numberOfLines={1}>HANGAR 421 · {usuario?.nombre}</Text>
          {navidad && <GorroSanta tam={22} style={{ left: -8, top: -9 }} />}
          {/* Selector de sucursal activa: siempre visible, y tocarlo lleva a cambiarla. Si la
              terminal no está enlazada lo dice, en vez de dejar el hueco en blanco. */}
          <TouchableOpacity onPress={tocarSucursal} accessibilityLabel="Opciones de sucursal">
            <Text style={estilos.headerSucursal} numberOfLines={1}>
              {sucursalActiva ? `🏪 ${sucursalActiva}` : "🏪 Sin sucursal enlazada"} ▾
            </Text>
          </TouchableOpacity>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {puedeDelivery && delivery.pendientes > 0 && (
            <TouchableOpacity onPress={abrirDelivery} style={estilos.chipDelivery} accessibilityLabel="Pedidos de delivery por aceptar">
              <Text style={estilos.chipDeliveryTexto}>🛵 {delivery.pendientes}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity onPress={tocarIndicadorSync}>
            <Text style={estilos.indicadorSync}>{ETIQUETA_SYNC[sync.estado]}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => exigir(PERMISOS_TERMINAL.ERP_SUBIR, subirErp)} disabled={subiendo} style={estilos.botonSubirErp} accessibilityLabel="Subir a ERP">
            {subiendo
              ? <ActivityIndicator color="#fff" size="small" />
              : <Text style={estilos.botonSubirErpTexto}>⬆ Subir a ERP{sync.pendientes > 0 ? ` (${sync.pendientes})` : ""}</Text>}
          </TouchableOpacity>
          {/* El interruptor de modo noche vive en la barra inferior (BarraActualizacion), que se
              dibuja en TODAS las pantallas — incluida la de login, que es la primera que ve un
              cajero al abrir el turno de noche. */}
          <TouchableOpacity onPress={confirmarSalir} style={estilos.botonHeader} accessibilityLabel="Cerrar sesión">
            <Text style={estilos.botonHeaderTexto}>🚪</Text>
          </TouchableOpacity>
        </View>
      </View>
      {/* Tema navideño: foquitos colgando bajo el encabezado (no ocupan espacio). */}
      {navidad && <View style={{ height: 0, zIndex: 20, elevation: 20 }}><Foquitos style={{ top: -6 }} /></View>}

      {turnoPendiente && avisoOcultoDe !== turnoPendiente.turno.id && (
        <View style={estilos.avisoTurno} accessibilityRole="alert">
          <Text style={estilos.avisoTurnoTitulo}>
            ⚠ Turno sin cerrar{" "}
            {diasDeTurnoAbierto(turnoPendiente.turno.abiertoAt) <= 1
              ? "desde ayer"
              : `desde hace ${diasDeTurnoAbierto(turnoPendiente.turno.abiertoAt)} días`}
          </Text>
          <Text style={estilos.avisoTurnoTexto}>
            {turnoPendiente.sucursal} · abierto el{" "}
            {new Date(turnoPendiente.turno.abiertoAt).toLocaleString("es-MX", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
            {" · "}responsable: {turnoPendiente.responsable} · turno {turnoPendiente.turno.id.slice(-6)}
          </Text>
          <Text style={estilos.avisoTurnoTexto}>Las ventas nuevas se suman a ese mismo corte hasta que se cierre.</Text>
          <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
            {pantalla !== "caja" && (
              <TouchableOpacity onPress={() => setPantalla("caja")} style={estilos.avisoTurnoBoton}>
                <Text style={{ color: "#fff", fontWeight: "700" }}>Ir a Caja para cerrarlo</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => setAvisoOcultoDe(turnoPendiente.turno.id)} style={estilos.avisoTurnoBotonSecundario}>
              <Text style={{ color: colores.red, fontWeight: "700" }}>Entendido</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {cambiosErp.pendiente && pantalla !== "cobro" && (
        <View style={estilos.avisoCambiosErp} accessibilityRole="alert">
          <View style={{ flex: 1 }}>
            <Text style={estilos.avisoCambiosErpTexto}>📥 Hay cambios nuevos en el ERP{cambiosErp.pendiente.que ? `: ${cambiosErp.pendiente.que}` : ""}</Text>
            <Text style={estilos.avisoCambiosErpSub}>
              {cambiosErp.error ? `No se pudo descargar: ${cambiosErp.error}` : "Descárgalos para tener precios, recetas e inventario al día. Puedes seguir vendiendo."}
            </Text>
          </View>
          <TouchableOpacity onPress={cambiosErp.descargar} disabled={cambiosErp.descargando} style={estilos.avisoCambiosErpBoton} accessibilityLabel="Descargar modificación de ERP">
            {cambiosErp.descargando ? <ActivityIndicator color="#fff" /> : <Text style={{ color: "#fff", fontWeight: "800" }}>Descargar modificación de ERP</Text>}
          </TouchableOpacity>
        </View>
      )}

      {frescura.atrasada && pantalla !== "cobro" && (
        <View style={estilos.avisoErp} accessibilityRole="alert">
          <View style={{ flex: 1 }}>
            <Text style={estilos.avisoErpTexto}>
              ⚠ Datos del ERP sin actualizar {frescura.desde ? `desde ${frescura.desde}` : "(nunca se han bajado)"}
            </Text>
            <Text style={estilos.avisoErpSub}>
              {frescura.motivo ?? "Inventario, precios y catálogo pueden no estar al día."} Puedes seguir vendiendo.
            </Text>
          </View>
          <TouchableOpacity onPress={frescura.reintentar} disabled={frescura.descargando} style={estilos.avisoErpBoton}>
            {frescura.descargando ? <ActivityIndicator color="#5A3A00" /> : <Text style={{ color: "#5A3A00", fontWeight: "800" }}>Reintentar</Text>}
          </TouchableOpacity>
        </View>
      )}

      {didi.aviso && (
        <View style={estilos.avisoDelivery} accessibilityRole="alert">
          <TouchableOpacity onPress={() => registrarDidi(didi.aviso!)} style={{ flex: 1 }}>
            <Text style={estilos.avisoDeliveryTexto}>🛵 {didi.aviso.resumen}</Text>
            <Text style={estilos.avisoDeliverySub}>
              Pedido por preparar y cobrar · tocar para ver y confirmar{didi.pendientes.length > 1 ? ` · ${didi.pendientes.length} pendientes` : ""}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={didi.descartarAviso} accessibilityLabel="Ocultar aviso"><Text style={estilos.avisoDeliveryTexto}>✕</Text></TouchableOpacity>
        </View>
      )}
      {/* Si cerró el banner pero sigue habiendo pedidos de DiDi sin registrar, queda una franja
          delgada (y el recordatorio sonoro cada 30 s) hasta que se atiendan. */}
      {!didi.aviso && didi.pendientes.length > 0 && (
        <TouchableOpacity onPress={() => registrarDidi(didi.pendientes[0])} style={estilos.avisoDidiPendiente} accessibilityRole="button">
          <Text style={estilos.avisoDidiPendienteTexto}>
            🛵 {didi.pendientes.length === 1 ? "1 pedido de DiDi sin registrar" : `${didi.pendientes.length} pedidos de DiDi sin registrar`} · tocar para ver el siguiente
          </Text>
        </TouchableOpacity>
      )}

      {pantalla !== "cobro" && (
        <ListaPedidosDidi pedidos={pedidosDidi} onCobrar={cobrarPedidoDidi} onCancelar={cancelarPedidoDidiLocal} />
      )}

      {pedidoDidiAbierto && (
        <ModalPedidoDidi
          pedido={pedidoDidiAbierto}
          onConfirmar={(items) => confirmarPedidoDidi(pedidoDidiAbierto, items).catch((e) => Alert.alert("DiDi", e?.message ?? "No se pudo guardar el pedido."))}
          onCapturarAMano={() => capturarDidiEnVenta(pedidoDidiAbierto)}
          onDescartar={() => { didi.atender(pedidoDidiAbierto.id); setPedidoDidiAbierto(null); }}
          onCerrar={() => setPedidoDidiAbierto(null)}
        />
      )}

      {puedeDelivery && delivery.aviso && (
        <View style={estilos.avisoDelivery} accessibilityRole="alert">
          <TouchableOpacity onPress={abrirDelivery} style={{ flex: 1 }}>
            <Text style={estilos.avisoDeliveryTexto}>🛵 {delivery.aviso}</Text>
            <Text style={estilos.avisoDeliverySub}>{delivery.pendientes} por aceptar · tocar para revisar</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={delivery.descartarAviso}><Text style={estilos.avisoDeliveryTexto}>✕</Text></TouchableOpacity>
        </View>
      )}

      {ultimoFolio && (
        <View style={estilos.avisoFolio}>
          <Text style={estilos.avisoFolioTexto}>✓ Venta #{ultimoFolio.folio} confirmada — ${ultimoFolio.total.toFixed(2)}</Text>
          <TouchableOpacity onPress={() => setUltimoFolio(null)}><Text style={estilos.avisoFolioCerrar}>✕</Text></TouchableOpacity>
        </View>
      )}

      <View style={{ flex: 1 }}>
        {pantalla === "venta" && <PosVentaScreen key={versionSucursal} categoriaSugerida={categoriaSugerida} onCobrar={() => exigir(PERMISOS_TERMINAL.VENTA_COBRAR, () => setPantalla("cobro"))} />}
        {pantalla === "cobro" && <PosCobroScreen onCerrar={() => setPantalla("venta")} onCobrado={cobroConfirmado} />}
        {pantalla === "caja" && <PosCajaScreen />}
        {pantalla === "consultar" && <PosConsultarVentasScreen onCerrar={() => setPantalla("venta")} onReabierta={() => setPantalla("venta")} />}
        {pantalla === "admin" && (
          <View style={{ flex: 1 }}>
            {/* Horizontal: con cuatro pestañas ya no caben en el ancho de un celular. */}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={estilos.subTabs} contentContainerStyle={{ gap: 8, paddingHorizontal: 12 }}>
              {seccionesAdmin.map((sec) => (
                <TouchableOpacity key={sec.id} onPress={() => setPantallaAdmin(sec.id)} style={[estilos.subTab, pantallaAdmin === sec.id && estilos.subTabActivo]}>
                  <Text style={{ color: pantallaAdmin === sec.id ? "#fff" : colores.texto, fontWeight: "700" }}>{sec.etiqueta}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={{ flex: 1 }}>
              {/* Solo se dibuja una sección permitida: "Ver detalle" de Subir a ERP manda a
                  Sincronización, y quien no la tiene asignada no debe entrar por ahí. */}
              {seccionesAdmin.some((sec) => sec.id === pantallaAdmin) && <>
              {pantallaAdmin === "catalogo" && <PosAdminCatalogoScreen onCerrar={() => setPantalla("venta")} />}
              {pantallaAdmin === "reportes" && <PosAdminReportesScreen onCerrar={() => setPantalla("venta")} />}
              {pantallaAdmin === "usuarios" && <PosAdminUsuariosScreen onCerrar={() => setPantalla("venta")} />}
              {pantallaAdmin === "pagos" && <PosAdminPagosScreen onCerrar={() => setPantalla("venta")} />}
              {pantallaAdmin === "inventario" && <PosAdminInventarioScreen onCerrar={() => setPantalla("venta")} />}
              {pantallaAdmin === "sync" && <PosAdminSincronizacionScreen onCerrar={() => setPantalla("venta")} />}
              {pantallaAdmin === "impresora" && <PosAdminImpresoraScreen onCerrar={() => setPantalla("venta")} />}
              {pantallaAdmin === "plataformas" && (
                <PosAdminPlataformasScreen
                  onCerrar={() => setPantalla("venta")}
                  didi={{ detectados: didi.detectados, atender: didi.atender, recargar: didi.recargar, registrar: registrarDidi }}
                />
              )}
              </>}
            </View>
          </View>
        )}
      </View>

      {/* Cambiar de sucursal o renombrarla exige PIN de gerente: un cajero no debe poder
          reapuntar la terminal a otra sucursal, porque a partir de ahí TODAS sus ventas irían al
          sitio equivocado. Queda registrado en el ERP al aplicarse. */}
      {autorizando && usuario && (
        <ModalAutorizacion
          titulo={autorizando === "cambiar" ? "Cambiar de sucursal" : "Cambiar nombre de la sucursal"}
          descripcion={
            autorizando === "cambiar"
              ? "Reapuntar esta terminal a otra sucursal cambia a dónde van todas sus ventas. Hace falta el PIN de un supervisor o administrador."
              : "El nombre se cambia en el ERP y lo ven todas las terminales. Hace falta el PIN de un supervisor o administrador."
          }
          solicitanteId={usuario.id}
          onCancelar={() => setAutorizando(null)}
          onAutorizado={() => {
            const accion = autorizando;
            setAutorizando(null);
            if (accion === "cambiar") setMostrarConexion(true);
            else setRenombrando(true);
          }}
        />
      )}

      {modalPermiso}

      {renombrando && sucursalActiva && (
        <ModalRenombrarSucursal
          nombreActual={sucursalActiva}
          onCerrar={() => setRenombrando(false)}
          onRenombrada={(nuevo) => { setSucursalActiva(nuevo); setRenombrando(false); }}
        />
      )}

      {pantalla !== "cobro" && (
        <View style={estilos.tabBar}>
          {tabs.map((tab) => (
            <TouchableOpacity key={tab.id} onPress={() => setPantalla(tab.id)} style={[estilos.tabBoton, pantalla === tab.id && estilos.tabBotonActivo]}>
              <Text style={[estilos.tabTexto, pantalla === tab.id && estilos.tabTextoActivo]}>{tab.etiqueta}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {/* Nieve suave encima de todo; no recibe toques. */}
      {navidad && <Nieve cantidad={14} suave />}
    </View>
  );
}

function crearEstilos(colores: ReturnType<typeof usarColores>) {
  return StyleSheet.create({
    header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 14, backgroundColor: colores.navy },
    headerTitulo: { color: colores.amber, fontWeight: "800", fontSize: 15 },
    headerSucursal: { color: "rgba(255,255,255,0.85)", fontSize: 12, marginTop: 2 },
    indicadorSync: { color: "#fff", fontSize: 11 },
    botonSubirErp: { minHeight: 32, paddingHorizontal: 12, borderRadius: 16, backgroundColor: colores.amber, alignItems: "center", justifyContent: "center" },
    botonSubirErpTexto: { color: colores.navy, fontWeight: "800", fontSize: 13 },
    botonHeader: { width: 32, height: 32, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.15)", alignItems: "center", justifyContent: "center" },
    botonHeaderTexto: { fontSize: 15 },
    avisoFolio: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: colores.green, padding: 10, paddingHorizontal: 16 },
    avisoCambiosErp: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "#0B3D91", paddingHorizontal: 14, paddingVertical: 10 },
    avisoCambiosErpTexto: { color: "#fff", fontWeight: "800", fontSize: 14 },
    avisoCambiosErpSub: { color: "#D6E4FF", fontSize: 12, marginTop: 2 },
    avisoCambiosErpBoton: { backgroundColor: "#FF6A13", paddingHorizontal: 14, minHeight: 44, borderRadius: 10, alignItems: "center", justifyContent: "center" },
    avisoErp: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#FFC24D", padding: 10, paddingHorizontal: 16 },
    avisoErpTexto: { color: "#3D2700", fontWeight: "800", fontSize: 14 },
    avisoErpSub: { color: "#5A3A00", fontSize: 12, marginTop: 2 },
    avisoErpBoton: { backgroundColor: "#FFE3A3", borderRadius: 8, paddingVertical: 8, paddingHorizontal: 14 },
    avisoDelivery: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: "#FF6A13", padding: 12, paddingHorizontal: 16 },
    avisoDeliveryTexto: { color: "#fff", fontWeight: "800", fontSize: 15 },
    avisoDeliverySub: { color: "#fff", fontSize: 12, marginTop: 2 },
    avisoDidiPendiente: { backgroundColor: "#FF6A13", paddingVertical: 6, paddingHorizontal: 16 },
    avisoDidiPendienteTexto: { color: "#fff", fontWeight: "700", fontSize: 13 },
    chipDelivery: { backgroundColor: "#FF6A13", borderRadius: 14, paddingVertical: 4, paddingHorizontal: 10 },
    chipDeliveryTexto: { color: "#fff", fontWeight: "800" },
    avisoFolioTexto: { color: "#fff", fontWeight: "700", fontSize: 13 },
    avisoFolioCerrar: { color: "#fff", fontSize: 16 },
    avisoTurno: { backgroundColor: colores.red + "18", borderBottomWidth: 2, borderBottomColor: colores.red, padding: 12, paddingHorizontal: 16 },
    avisoTurnoTitulo: { color: colores.red, fontWeight: "800", fontSize: 15 },
    avisoTurnoTexto: { color: colores.texto, fontSize: 13, marginTop: 2 },
    avisoTurnoBoton: { backgroundColor: colores.red, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
    avisoTurnoBotonSecundario: { borderWidth: 1, borderColor: colores.red, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
    subTabs: { flexGrow: 0, paddingVertical: 12, backgroundColor: colores.superficie, borderBottomWidth: 1, borderBottomColor: colores.borde },
    subTab: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: colores.gray50 },
    subTabActivo: { backgroundColor: colores.navy },
    tabBar: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colores.borde, backgroundColor: colores.superficie },
    tabBoton: { flex: 1, paddingVertical: 12, alignItems: "center", minHeight: 56, justifyContent: "center" },
    tabBotonActivo: { borderTopWidth: 3, borderTopColor: colores.navy },
    tabTexto: { color: colores.textoSecundario, fontWeight: "600", fontSize: 14 },
    tabTextoActivo: { color: colores.navyTexto },
  });
}
