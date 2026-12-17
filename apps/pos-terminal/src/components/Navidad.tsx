import { useEffect, useMemo, useRef } from "react";
import { Animated, Easing, Image, StyleSheet, Text, View, useWindowDimensions, type ImageStyle, type StyleProp, type ViewStyle } from "react-native";

/**
 * Tema navideño de la tablet (Galaviz 17/12, aprobado sobre la maqueta móvil): foquitos, nieve,
 * Santa con sus renos, pinos con regalos y gorro en el logo. Los dibujos son PNG en
 * assets/navidad (generados de la maqueta) para no sumar una librería nativa de SVG; los
 * foquitos y la nieve son vistas animadas con el driver nativo, para no alentar el cobro.
 * Todo con pointerEvents="none": nada de esto estorba los toques.
 */

const IMG = {
  santa: require("../../assets/navidad/santa.png"),
  luna: require("../../assets/navidad/luna.png"),
  pinosIzq: require("../../assets/navidad/pinos-izq.png"),
  pinosDer: require("../../assets/navidad/pinos-der.png"),
  suelo: require("../../assets/navidad/nieve-suelo.png"),
  gorro: require("../../assets/navidad/gorro.png"),
  nieveTarjeta: require("../../assets/navidad/nieve-tarjeta.png"),
  baston: require("../../assets/navidad/baston.png"),
  franja: require("../../assets/navidad/franja.png"),
};

const COLORES_FOCO = ["#ff4d4d", "#ffd84d", "#4dff88", "#4dc3ff", "#ff7ad9"];

/** Hilo de foquitos que parpadean (3 grupos desfasados, así son solo 3 animaciones). */
export function Foquitos({ style }: { style?: StyleProp<ViewStyle> }) {
  const { width } = useWindowDimensions();
  const n = Math.max(8, Math.round(width / 34));
  const fases = useRef([0, 1, 2].map(() => new Animated.Value(1))).current;
  useEffect(() => {
    const loops = fases.map((v, i) =>
      Animated.loop(Animated.sequence([
        Animated.delay(i * 450),
        Animated.timing(v, { toValue: 0.35, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])),
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [fases]);
  return (
    <View pointerEvents="none" style={[est.foquitos, style]}>
      <View style={est.cable} />
      {Array.from({ length: n }, (_, i) => {
        const color = COLORES_FOCO[i % COLORES_FOCO.length];
        // Ondulado: los focos alternan un poco de altura, como cable colgando.
        const caida = i % 2 === 0 ? 6 : 1;
        return (
          <Animated.View key={i} style={[est.foco, { left: ((i + 0.5) * width) / n - 6, top: caida, opacity: fases[i % 3] }]}>
            <View style={est.casquillo} />
            <View style={[est.halo, { backgroundColor: color }]} />
            <View style={[est.bombilla, { backgroundColor: color }]} />
          </Animated.View>
        );
      })}
    </View>
  );
}

/** Copos cayendo. `suave` = pocos y tenues (pantalla de venta). */
export function Nieve({ cantidad = 30, suave = false }: { cantidad?: number; suave?: boolean }) {
  const { width, height } = useWindowDimensions();
  const copos = useMemo(
    () => Array.from({ length: cantidad }, () => ({
      x: Math.random() * width,
      tam: 8 + Math.random() * 12,
      dur: 7000 + Math.random() * 9000,
      ini: Math.random(),
      deriva: 10 + Math.random() * 30,
      v: new Animated.Value(0),
    })),
    [cantidad, width],
  );
  useEffect(() => {
    const loops = copos.map((c) => {
      c.v.setValue(c.ini);
      // Primer tramo desde donde va, luego ciclos completos.
      return Animated.sequence([
        Animated.timing(c.v, { toValue: 1, duration: c.dur * (1 - c.ini), easing: Easing.linear, useNativeDriver: true }),
        Animated.loop(Animated.sequence([
          Animated.timing(c.v, { toValue: 0, duration: 0, useNativeDriver: true }),
          Animated.timing(c.v, { toValue: 1, duration: c.dur, easing: Easing.linear, useNativeDriver: true }),
        ])),
      ]);
    });
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [copos]);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {copos.map((c, i) => (
        <Animated.Text
          key={i}
          style={{
            position: "absolute", left: c.x, top: -20, fontSize: c.tam,
            color: suave ? "#b9d3ee" : "#ffffff", opacity: suave ? 0.5 : 0.85,
            transform: [
              { translateY: c.v.interpolate({ inputRange: [0, 1], outputRange: [0, height + 40] }) },
              { translateX: c.v.interpolate({ inputRange: [0, 1], outputRange: [0, c.deriva] }) },
            ],
          }}
        >
          {i % 2 === 0 ? "❄" : "•"}
        </Animated.Text>
      ))}
    </View>
  );
}

/** Santa en su trineo con los renos, cruzando de izquierda a derecha y volviendo a pasar. */
export function TrineoSanta({ top, ancho = 230, duracion = 14000, style }: { top: number; ancho?: number; duracion?: number; style?: StyleProp<ViewStyle> }) {
  const { width } = useWindowDimensions();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const l = Animated.loop(Animated.timing(v, { toValue: 1, duration: duracion, easing: Easing.linear, useNativeDriver: true }));
    l.start();
    return () => l.stop();
  }, [v, duracion]);
  const alto = (ancho * 70) / 230;
  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: "absolute", left: 0, top, width: ancho, height: alto, zIndex: 9 }, style, {
        transform: [
          { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-ancho - 20, width + 20] }) },
          { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [alto * 0.5, -alto * 0.4] }) },
          { rotate: "-5deg" },
        ],
      }]}
    >
      <Image source={IMG.santa} style={{ width: ancho, height: alto }} resizeMode="contain" />
    </Animated.View>
  );
}

/** Fondo completo del inicio de sesión: foquitos, luna, Santa, nieve, pinos con regalos y piso nevado. */
export function FondoLoginNavidad() {
  const { width } = useWindowDimensions();
  const angosta = width < 600;
  const escalaPino = angosta ? 0.8 : 1.1;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Image source={IMG.luna} style={{ position: "absolute", right: angosta ? 28 : 90, top: angosta ? 64 : 70, width: 96, height: 96 }} />
      <TrineoSanta top={angosta ? 94 : 100} ancho={angosta ? 230 : 290} />
      <Nieve cantidad={angosta ? 40 : 60} />
      <Image source={IMG.suelo} style={{ position: "absolute", left: 0, right: 0, bottom: 0, width: "100%", height: angosta ? 150 : 120 }} resizeMode="stretch" />
      <Image source={IMG.pinosIzq} style={{ position: "absolute", left: -4, bottom: angosta ? 66 : 42, width: 190 * escalaPino, height: 170 * escalaPino }} resizeMode="contain" />
      <Image source={IMG.pinosDer} style={{ position: "absolute", right: -6, bottom: angosta ? 60 : 36, width: 220 * escalaPino, height: 180 * escalaPino }} resizeMode="contain" />
      <Foquitos style={{ top: 0 }} />
    </View>
  );
}

/** Gorro de Santa para poner sobre la "H" de HANGAR (posición absoluta, relativa a su contenedor). */
export function GorroSanta({ tam = 36, style }: { tam?: number; style?: StyleProp<ImageStyle> }) {
  return <Image source={IMG.gorro} style={[{ position: "absolute", width: tam, height: (tam * 40) / 46, transform: [{ rotate: "-22deg" }] }, style]} />;
}

/** Nieve acumulada sobre una tarjeta de producto. */
export function NieveTarjeta() {
  return <Image source={IMG.nieveTarjeta} resizeMode="stretch" style={est.nieveTarjeta} />;
}

/** Franja de bastón de caramelo (arriba de la tarjeta del login). */
export function FranjaBaston({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View pointerEvents="none" style={[est.baston, style]}>
      <Image source={IMG.baston} resizeMode="repeat" style={{ width: "100%", height: "100%" }} />
    </View>
  );
}

/** Franja roja/blanca/verde (arriba del carrito). */
export function FranjaNavidad({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View pointerEvents="none" style={[{ height: 4, overflow: "hidden" }, style]}>
      <Image source={IMG.franja} resizeMode="repeat" style={{ width: "100%", height: 4 }} />
    </View>
  );
}

/** Saludo de SoftGala para el pie del login. */
export function SaludoNavidad() {
  return (
    <View pointerEvents="none" style={est.saludo}>
      <Text style={est.saludoTexto}>Todo el equipo de SoftGala les desea una feliz Navidad y un próspero 2027 ✨</Text>
    </View>
  );
}

const est = StyleSheet.create({
  foquitos: { position: "absolute", left: 0, right: 0, height: 34, zIndex: 8 },
  cable: { position: "absolute", left: 0, right: 0, top: 6, height: 2, backgroundColor: "#1d2a1d" },
  foco: { position: "absolute", width: 12, alignItems: "center" },
  casquillo: { width: 6, height: 5, backgroundColor: "#333", marginTop: 2 },
  halo: { position: "absolute", top: 3, width: 20, height: 24, borderRadius: 12, opacity: 0.25 },
  bombilla: { width: 10, height: 15, borderRadius: 6 },
  nieveTarjeta: { position: "absolute", left: -2, right: -2, top: -4, height: 14, width: "104%" },
  baston: { position: "absolute", left: 22, right: 22, top: -9, height: 18, borderRadius: 9, overflow: "hidden", elevation: 3 },
  saludo: { position: "absolute", left: 14, right: 14, bottom: 8, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.9)", zIndex: 10 },
  saludoTexto: { color: "#0B1E33", fontWeight: "700", fontSize: 12, textAlign: "center" },
});
