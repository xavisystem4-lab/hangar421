/**
 * Temporada del tema navideño de la tablet (Galaviz 17/12). Mismas fechas que el ERP
 * (apps/crm-web/src/components/Navidad.tsx): del 1 de diciembre al 6 de enero (Día de Reyes),
 * con la hora local de la tablet. Fuera de esas fechas la app se ve como siempre.
 */
export function esTemporadaNavidad(fecha: Date = new Date()): boolean {
  const mes = fecha.getMonth(); // 0 = enero, 11 = diciembre
  return mes === 11 || (mes === 0 && fecha.getDate() <= 6);
}
