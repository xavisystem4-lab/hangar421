import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { esTemporadaNavidad } from "../caja/navidad";

const CLAVE = "hangar421_navidad_apagado";

interface NavidadState {
  /** La tablet lo apagó a mano (botón 🎄 de la barra inferior). Es del dispositivo, no del usuario. */
  apagado: boolean;
  cargar: () => Promise<void>;
  alternar: () => void;
}

export const useNavidadStore = create<NavidadState>((set, get) => ({
  apagado: false,
  cargar: async () => {
    const v = await AsyncStorage.getItem(CLAVE).catch(() => null);
    set({ apagado: v === "1" });
  },
  alternar: () => {
    const apagado = !get().apagado;
    AsyncStorage.setItem(CLAVE, apagado ? "1" : "0").catch(() => {});
    set({ apagado });
  },
}));

/** ¿Se dibuja el tema navideño? Solo en temporada (1 dic – 6 ene) y si no lo apagaron. */
export function useNavidad(): boolean {
  const apagado = useNavidadStore((s) => s.apagado);
  return esTemporadaNavidad() && !apagado;
}
