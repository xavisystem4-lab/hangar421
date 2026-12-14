import { useMemo, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { usarColores } from "../store/temaStore";
import type { ProductoLocal } from "../db/catalogoRepo";
import { moverProducto, ordenarPorVentas } from "../caja/ordenProductos";

/**
 * Admin → Catálogo → ↕ Ordenar: en qué orden salen los productos de una categoría en Venta.
 * "⭐ Más vendidos primero" los acomoda por las ventas de los últimos 30 días y con ▲ ▼ se
 * ajusta a mano. Al guardar viaja al ERP, así que vale para todas las tablets.
 */
export function ModalOrdenProductos({
  categoria,
  productos,
  ventas,
  onCancelar,
  onGuardar,
}: {
  categoria: string;
  productos: ProductoLocal[];
  /** Piezas vendidas por producto en los últimos 30 días. */
  ventas: Record<string, number>;
  onCancelar: () => void;
  onGuardar: (ordenados: ProductoLocal[]) => Promise<void>;
}) {
  const colores = usarColores();
  const estilos = useMemo(() => crearEstilos(colores), [colores]);
  const [lista, setLista] = useState(productos);
  const [guardando, setGuardando] = useState(false);
  const hayVentas = productos.some((p) => (ventas[p.id] ?? 0) > 0);

  async function guardar() {
    setGuardando(true);
    try { await onGuardar(lista); } finally { setGuardando(false); }
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onCancelar}>
      <View style={estilos.fondo}>
        <View style={estilos.tarjeta}>
          <Text style={estilos.titulo}>↕ Ordenar · {categoria}</Text>
          <Text style={estilos.ayuda}>Así salen en Venta, de arriba hacia abajo. Usa ▲ ▼ para mover un producto, o acomódalos por lo que más se vende.</Text>

          <TouchableOpacity
            onPress={() => setLista((l) => ordenarPorVentas(l, ventas))}
            disabled={!hayVentas}
            style={[estilos.masVendidos, !hayVentas && { opacity: 0.5 }]}
            accessibilityLabel="Ordenar por más vendidos"
          >
            <Text style={{ color: "#fff", fontWeight: "800" }}>⭐ Más vendidos primero (últimos 30 días)</Text>
          </TouchableOpacity>
          {!hayVentas && <Text style={estilos.ayuda}>Esta tablet todavía no tiene ventas de esta categoría en los últimos 30 días.</Text>}

          <ScrollView style={{ maxHeight: 420 }}>
            {lista.map((p, i) => (
              <View key={p.id} style={estilos.fila}>
                <Text style={estilos.posicion}>{i + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[estilos.nombre, !p.activo && { color: colores.textoSecundario }]} numberOfLines={1}>
                    {p.nombre}{p.activo ? "" : " · standby"}
                  </Text>
                  <Text style={estilos.detalle}>{ventas[p.id] ? `${ventas[p.id]} vendidos en 30 días` : "Sin ventas en 30 días"}</Text>
                </View>
                <TouchableOpacity onPress={() => setLista((l) => moverProducto(l, i, -1))} disabled={i === 0} style={[estilos.flecha, i === 0 && { opacity: 0.3 }]} accessibilityLabel={`Subir ${p.nombre}`}>
                  <Text style={estilos.flechaTexto}>▲</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setLista((l) => moverProducto(l, i, 1))} disabled={i === lista.length - 1} style={[estilos.flecha, i === lista.length - 1 && { opacity: 0.3 }]} accessibilityLabel={`Bajar ${p.nombre}`}>
                  <Text style={estilos.flechaTexto}>▼</Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>

          <View style={estilos.botones}>
            <TouchableOpacity onPress={onCancelar} style={[estilos.boton, { backgroundColor: colores.gray50 }]}>
              <Text style={{ color: colores.texto, fontWeight: "700" }}>Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={guardar} disabled={guardando} style={[estilos.boton, { backgroundColor: colores.green }]} accessibilityLabel="Guardar orden">
              <Text style={{ color: "#fff", fontWeight: "800" }}>{guardando ? "Guardando…" : "Guardar orden"}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function crearEstilos(colores: ReturnType<typeof usarColores>) {
  return StyleSheet.create({
    fondo: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", alignItems: "center", justifyContent: "center", padding: 16 },
    tarjeta: { width: "100%", maxWidth: 560, backgroundColor: colores.superficie, borderRadius: 16, padding: 18 },
    titulo: { fontSize: 18, fontWeight: "800", color: colores.texto },
    ayuda: { fontSize: 13, color: colores.textoSecundario, marginTop: 4, marginBottom: 10, lineHeight: 18 },
    masVendidos: { minHeight: 46, borderRadius: 10, backgroundColor: colores.navy, alignItems: "center", justifyContent: "center", marginBottom: 10 },
    fila: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 8, borderRadius: 10, borderWidth: 1, borderColor: colores.borde, marginBottom: 6 },
    posicion: { width: 24, textAlign: "center", fontWeight: "800", color: colores.textoSecundario },
    nombre: { fontSize: 15, fontWeight: "700", color: colores.texto },
    detalle: { fontSize: 12, color: colores.textoSecundario },
    flecha: { width: 44, height: 44, borderRadius: 10, backgroundColor: colores.gray50, alignItems: "center", justifyContent: "center" },
    flechaTexto: { fontSize: 18, color: colores.texto },
    botones: { flexDirection: "row", gap: 10, marginTop: 12 },
    boton: { flex: 1, minHeight: 48, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  });
}
