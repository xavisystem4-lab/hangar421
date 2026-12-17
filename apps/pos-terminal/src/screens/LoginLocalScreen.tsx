import { useEffect, useState, useMemo } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { RolUsuario } from "@hangar421/shared";
import { useAuthLocalStore } from "../store/authLocalStore";
import { usarColores } from "../store/temaStore";
import { abrirBaseDeDatos } from "../db/database";
import { cambiarPinLocal, crearUsuarioLocal } from "../db/usuariosLocalesRepo";
import { ModalAutorizacion } from "../components/ModalAutorizacion";
import { SelectorSucursal } from "../components/SelectorSucursal";
import { useNavidad } from "../store/navidadStore";
import { FondoLoginNavidad, FranjaBaston, GorroSanta, SaludoNavidad } from "../components/Navidad";

/** Login 100% offline — el PIN se valida contra pin_cache (ver authLocalStore), nunca contra la
 *  red. Si no hay ningún usuario local todavía (primera vez, o recién instalada), se ofrece un
 *  alta rápida — el equivalente Fase-1 del paso real de "adoptar dispositivo" en línea (Fase
 *  2b), documentado como tal en usuariosLocalesRepo.crearUsuarioLocal(). */
export function LoginLocalScreen() {
  const { usuariosDisponibles, cargando, error, cargarUsuarios, entrar, eligiendoSucursal, elegirSucursal, salir } = useAuthLocalStore();
  const colores = usarColores();
  const estilos = useMemo(() => crearEstilos(colores), [colores]);
  // Tema navideño (Galaviz 17/12): fondo con Santa, pinos y nieve; tarjeta con bastón y gorro.
  const navidad = useNavidad();
  const [seleccionado, setSeleccionado] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [entrando, setEntrando] = useState(false);

  const [mostrarAlta, setMostrarAlta] = useState(false);
  const [nombreNuevo, setNombreNuevo] = useState("");
  const [pinNuevo, setPinNuevo] = useState("");
  const [rolNuevo, setRolNuevo] = useState<RolUsuario>(RolUsuario.CAJERO);
  const [creando, setCreando] = useState(false);
  /** ¿Olvidaste tu PIN?: un supervisor autoriza y la persona pone uno nuevo en esta tablet. */
  const [pidiendoSupervisor, setPidiendoSupervisor] = useState(false);
  const [cambiandoPin, setCambiandoPin] = useState(false);
  const [pinCambio, setPinCambio] = useState("");

  async function guardarPinNuevo() {
    if (!seleccionado) return;
    try {
      await cambiarPinLocal(await abrirBaseDeDatos(), seleccionado, pinCambio);
      setCambiandoPin(false);
      setPinCambio("");
      setPin("");
      await cargarUsuarios();
      Alert.alert("PIN cambiado", "Ya puedes entrar con tu PIN nuevo en esta tablet.");
    } catch (e: any) {
      Alert.alert("No se pudo cambiar", e?.message ?? "Error al cambiar el PIN.");
    }
  }

  useEffect(() => {
    cargarUsuarios();
  }, []);

  async function iniciarSesion() {
    if (!seleccionado || !pin) return;
    setEntrando(true);
    try {
      await entrar(seleccionado, pin);
    } catch {
      // el store ya refleja el error
    } finally {
      setEntrando(false);
    }
  }

  async function crearUsuario() {
    if (!nombreNuevo.trim() || pinNuevo.length < 4) return;
    setCreando(true);
    try {
      const db = await abrirBaseDeDatos();
      await crearUsuarioLocal(db, { nombre: nombreNuevo.trim(), rol: rolNuevo, pin: pinNuevo });
      setNombreNuevo("");
      setPinNuevo("");
      setRolNuevo(RolUsuario.CAJERO);
      setMostrarAlta(false);
      await cargarUsuarios();
    } catch (e: any) {
      Alert.alert("No se pudo crear", e?.message ?? "Error al crear el usuario.");
    } finally {
      setCreando(false);
    }
  }

  // Terminal multisucursal: el PIN ya se validó y la persona tiene varias sucursales asignadas.
  if (eligiendoSucursal) {
    return (
      <ScrollView style={estilos.contenedor} contentContainerStyle={{ padding: 20, justifyContent: "center", flexGrow: 1 }}>
        <SelectorSucursal
          titulo={`Hola, ${eligiendoSucursal.usuario.nombre}. ¿En qué sucursal vas a trabajar?`}
          opciones={eligiendoSucursal.opciones}
          onElegir={(s) => { elegirSucursal(s); setPin(""); }}
          onCancelar={() => { salir(); setPin(""); }}
        />
      </ScrollView>
    );
  }

  if (cargando) {
    return (
      <View style={estilos.contenedor}>
        <ActivityIndicator color={colores.amber} size="large" />
      </View>
    );
  }

  return (
    <View style={estilos.contenedor}>
    {navidad && <FondoLoginNavidad />}
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, justifyContent: "center", flexGrow: 1, paddingTop: navidad ? 120 : 20, paddingBottom: navidad ? 150 : 20 }}>
      <View style={[estilos.tarjeta, navidad && estilos.tarjetaNavidad]}>
        {navidad && <FranjaBaston />}
        <View style={{ alignSelf: "center" }}>
          <Text style={[estilos.titulo, navidad && { marginTop: 8 }]}>HANGAR 421</Text>
          {navidad && <GorroSanta tam={36} style={{ left: -10, top: -10 }} />}
        </View>
        <Text style={estilos.subtitulo}>Punto de Venta</Text>
        {navidad && <Text style={estilos.felices}>🎄 ¡Felices fiestas! 🎄</Text>}

        {usuariosDisponibles.length === 0 && !mostrarAlta && (
          <Text style={estilos.ayuda}>No hay ningún usuario dado de alta en este dispositivo todavía.</Text>
        )}

        {usuariosDisponibles.length > 0 && (
          <View style={estilos.grilla}>
            {usuariosDisponibles.map((u) => (
              <TouchableOpacity key={u.id} onPress={() => setSeleccionado(u.id)} style={[estilos.usuario, seleccionado === u.id && estilos.usuarioActivo]}>
                <Text style={[estilos.usuarioNombre, seleccionado === u.id && estilos.usuarioNombreActivo]}>{u.nombre}</Text>
                <Text style={[estilos.usuarioRol, seleccionado === u.id && estilos.usuarioNombreActivo]}>{u.rol}</Text>
                {/* Asignado en el ERP pero nunca entró en esta tablet: su primera entrada valida
                    el PIN en línea (ver authLocalStore.entrar). */}
                {u.requiereConexion && (
                  <Text style={[estilos.usuarioRol, seleccionado === u.id && estilos.usuarioNombreActivo]}>1.ª vez · en línea</Text>
                )}
              </TouchableOpacity>
            ))}
          </View>
        )}

        {usuariosDisponibles.length > 0 && (
          <>
            <TextInput
              placeholder={seleccionado ? "PIN" : "Elige tu nombre arriba"}
              placeholderTextColor={colores.textoSecundario}
              value={pin}
              onChangeText={setPin}
              editable={!!seleccionado}
              secureTextEntry
              keyboardType="number-pad"
              style={estilos.input}
            />
            {error && <Text style={estilos.error}>{error}</Text>}
            <TouchableOpacity
              style={[estilos.boton, (!seleccionado || !pin) && estilos.botonDeshabilitado]}
              onPress={iniciarSesion}
              disabled={entrando || !seleccionado || !pin}
            >
              <Text style={estilos.botonTexto}>{entrando ? "Entrando…" : "Entrar"}</Text>
            </TouchableOpacity>
            {seleccionado && !cambiandoPin && (
              <TouchableOpacity onPress={() => setPidiendoSupervisor(true)} style={estilos.enlaceAlta}>
                <Text style={estilos.enlaceAltaTexto}>🔑 ¿Olvidaste tu PIN? Cámbialo con un supervisor</Text>
              </TouchableOpacity>
            )}
            {cambiandoPin && (
              <View style={estilos.panelAlta}>
                <Text style={[estilos.usuarioRol, { marginBottom: 6 }]}>
                  PIN nuevo para {usuariosDisponibles.find((u) => u.id === seleccionado)?.nombre ?? ""} (solo en esta tablet)
                </Text>
                <TextInput
                  placeholder="PIN nuevo (4 a 6 números)"
                  placeholderTextColor={colores.textoSecundario}
                  value={pinCambio}
                  onChangeText={(t) => setPinCambio(t.replace(/[^0-9]/g, "").slice(0, 6))}
                  secureTextEntry
                  keyboardType="number-pad"
                  autoFocus
                  style={estilos.input}
                />
                <TouchableOpacity style={[estilos.boton, pinCambio.length < 4 && estilos.botonDeshabilitado]} onPress={guardarPinNuevo} disabled={pinCambio.length < 4}>
                  <Text style={estilos.botonTexto}>Guardar PIN nuevo</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => { setCambiandoPin(false); setPinCambio(""); }} style={estilos.enlaceAlta}>
                  <Text style={estilos.enlaceAltaTexto}>Cancelar</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}

        {pidiendoSupervisor && seleccionado && (
          <ModalAutorizacion
            titulo="Cambiar PIN"
            descripcion="Un supervisor o administrador autoriza el cambio de PIN de esta persona en esta tablet."
            solicitanteId={seleccionado}
            onCancelar={() => setPidiendoSupervisor(false)}
            onAutorizado={() => { setPidiendoSupervisor(false); setCambiandoPin(true); setPinCambio(""); }}
          />
        )}

        <TouchableOpacity onPress={() => setMostrarAlta((v) => !v)} style={estilos.enlaceAlta}>
          <Text style={estilos.enlaceAltaTexto}>{mostrarAlta ? "Cancelar" : "+ Dar de alta un usuario en este dispositivo"}</Text>
        </TouchableOpacity>

        {mostrarAlta && (
          <View style={estilos.panelAlta}>
            <TextInput placeholder="Nombre" placeholderTextColor={colores.textoSecundario} value={nombreNuevo} onChangeText={setNombreNuevo} style={estilos.input} />
            <TextInput placeholder="PIN (mínimo 4 dígitos)" placeholderTextColor={colores.textoSecundario} value={pinNuevo} onChangeText={setPinNuevo} secureTextEntry keyboardType="number-pad" style={estilos.input} />
            <View style={{ flexDirection: "row", gap: 8, marginBottom: 10 }}>
              <TouchableOpacity onPress={() => setRolNuevo(RolUsuario.CAJERO)} style={[estilos.chipRol, rolNuevo === RolUsuario.CAJERO && estilos.chipRolActivo]}>
                <Text style={{ color: rolNuevo === RolUsuario.CAJERO ? "#fff" : colores.texto, fontSize: 13 }}>Cajero</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setRolNuevo(RolUsuario.ADMIN_SUCURSAL)} style={[estilos.chipRol, rolNuevo === RolUsuario.ADMIN_SUCURSAL && estilos.chipRolActivo]}>
                <Text style={{ color: rolNuevo === RolUsuario.ADMIN_SUCURSAL ? "#fff" : colores.texto, fontSize: 13 }}>Admin</Text>
              </TouchableOpacity>
            </View>
            <TouchableOpacity onPress={crearUsuario} disabled={creando || !nombreNuevo.trim() || pinNuevo.length < 4} style={estilos.boton}>
              <Text style={estilos.botonTexto}>{creando ? "Creando…" : "Crear usuario"}</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </ScrollView>
    {navidad && <SaludoNavidad />}
    </View>
  );
}

function crearEstilos(colores: ReturnType<typeof usarColores>) {
  return StyleSheet.create({
    contenedor: { flex: 1, backgroundColor: colores.navy },
    tarjeta: { backgroundColor: colores.superficie, borderRadius: 20, padding: 28, width: "100%", maxWidth: 420, alignSelf: "center" },
    tarjetaNavidad: { borderWidth: 3, borderColor: "rgba(244,196,48,0.6)", elevation: 12 },
    felices: { textAlign: "center", color: "#C62828", fontWeight: "700", fontSize: 13, marginTop: -8, marginBottom: 12 },
    titulo: { fontSize: 26, fontWeight: "800", color: colores.navyTexto, textAlign: "center" },
    subtitulo: { textAlign: "center", color: colores.textoSecundario, marginBottom: 16 },
    ayuda: { textAlign: "center", color: colores.textoSecundario, fontSize: 13, marginVertical: 12 },
    grilla: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10, marginBottom: 10 },
    usuario: { alignItems: "center", width: 100, padding: 10, borderRadius: 12, backgroundColor: colores.gray50, borderWidth: 1, borderColor: colores.borde },
    usuarioActivo: { backgroundColor: colores.navy, borderColor: colores.navy },
    usuarioNombre: { fontSize: 13, fontWeight: "700", color: colores.texto, textAlign: "center" },
    usuarioRol: { fontSize: 11, color: colores.textoSecundario, marginTop: 2 },
    usuarioNombreActivo: { color: "#fff" },
    input: { borderWidth: 1, borderColor: colores.borde, borderRadius: 10, padding: 14, marginTop: 10, fontSize: 16, color: colores.texto },
    error: { color: colores.red, marginTop: 8, textAlign: "center" },
    boton: { backgroundColor: colores.green, borderRadius: 12, padding: 16, marginTop: 14, minHeight: 52, alignItems: "center", justifyContent: "center" },
    botonDeshabilitado: { opacity: 0.5 },
    botonTexto: { color: "#fff", fontWeight: "700", fontSize: 16 },
    enlaceAlta: { marginTop: 18, alignItems: "center" },
    enlaceAltaTexto: { color: colores.navyTexto, fontSize: 13, fontWeight: "600" },
    panelAlta: { marginTop: 14, borderTopWidth: 1, borderTopColor: colores.borde, paddingTop: 14 },
    chipRol: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 10, backgroundColor: colores.gray50, borderWidth: 1, borderColor: colores.borde },
    chipRolActivo: { backgroundColor: colores.navy, borderColor: colores.navy },
  });
}
