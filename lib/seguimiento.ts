// Seguimiento de contactos de las vendedoras: las mismas reglas en su panel y en la vista del administrador.
import type { Lead } from "@prisma/client";
import { CERRADOS } from "./vendedoras";

type L = Pick<Lead, "estado" | "cotizacion" | "volverLlamar" | "ultimaLlamada" | "asignadoEl">;

/** Interesados y cotizaciones: ya hubo conversación y alguien tiene que dar el siguiente paso. */
const EN_SEGUIMIENTO = ["CONTESTO", "COTIZACION", "VOLVER"];
export const esCotizacion = (l: L) => !CERRADOS.includes(l.estado) && (l.estado === "COTIZACION" || (l.cotizacion && l.estado !== "NO_CONTESTO"));
export const esInteres = (l: L) => ["CONTESTO", "VOLVER"].includes(l.estado) && !l.cotizacion;

/**
 * Atrasado: su fecha ya pasó, o es un seguimiento (interesado, cotización) sin fecha desde hace `dias` días.
 * Sale al registrar un resultado, poner otra fecha o cerrarlo. Los que no contestaron y no tienen fecha no cuentan
 * como seguimiento: siguen a la mano en «Sin contestar».
 */
export function atraso(l: L, dias: number, ahora = new Date()): { desde: Date; porFecha: boolean } | null {
  if (CERRADOS.includes(l.estado)) return null;
  if (l.volverLlamar) return l.volverLlamar <= ahora ? { desde: l.volverLlamar, porFecha: true } : null;
  if (!EN_SEGUIMIENTO.includes(l.estado) && !l.cotizacion) return null;
  const limite = new Date((l.ultimaLlamada ?? l.asignadoEl).getTime() + dias * 864e5);
  return limite <= ahora ? { desde: limite, porFecha: false } : null;
}
