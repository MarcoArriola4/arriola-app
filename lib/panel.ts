// Lecturas que comparten Inicio, la lista de marcas y Comercial: así cada número coincide con la lista que abre.
import { cache } from "react";
import { db } from "./db";
import { ACTIVAS } from "./consultas";
import { TIPOS_SIGNO, normalizarNombre } from "./catalogos";
import { SELECT_ESTATUS, estatusDe } from "./estatus";
import { numeroValido } from "./pendientes";
import { estaVencida, esperandoImpi } from "./plazos";

/** Todas las marcas con su estatus único (una sola lectura por pantalla). */
export const marcasConEstatus = cache(async () => {
  const marcas = await db.expediente.findMany({
    select: {
      ...SELECT_ESTATUS, id: true, clienteId: true, denominacion: true, titular: true, numeroExpediente: true, marcanetError: true, marcanetIntento: true,
      ultimaActImpi: true, ultimaActImpiFecha: true, ultimaActImpiDe: true, actualizado: true, cliente: { select: { nombre: true, telefono: true } },
    },
  });
  const hoy = new Date();
  return marcas.map((m) => ({ m, est: estatusDe(m, hoy) }));
});
export type MarcaConEstatus = Awaited<ReturnType<typeof marcasConEstatus>>[number];

/** Motivos de "Revisar": cada uno es un filtro de la lista de marcas. */
export const REVISAR: Record<string, { txt: string; ayuda: string }> = {
  difieren: { txt: "Estatus distinto al de MARCanet", ayuda: "Lo fijaste a mano y el IMPI dice otra cosa: elige cuál vale" },
  fallidas: { txt: "Consultas fallidas", ayuda: "La última consulta a MARCanet no se completó" },
  vigencia: { txt: "Falta vigencia", ayuda: "Registradas sin «Fecha de vigencia» de MARCanet" },
  numero: { txt: "Sin número de expediente claro", ayuda: "No se pueden consultar en MARCanet" },
  duplicadas: { txt: "Posibles duplicadas", ayuda: "Mismo cliente y mismo nombre, y a alguna le falta su número o su registro es el mismo" },
};

/** Agrupa las marcas por motivo de revisión. */
export function porRevisar(todas: MarcaConEstatus[]) {
  const grupos = new Map<string, MarcaConEstatus[]>();
  for (const x of todas) {
    const k = `${x.m.clienteId}|${x.m.tipo}|${normalizarNombre(x.m.denominacion)}`;
    grupos.set(k, [...(grupos.get(k) ?? []), x]);
  }
  // Mismo nombre en clases distintas es normal: solo se sospecha si falta un número o si comparten registro
  const duplicadas = [...grupos.values()].filter((g) => g.length > 1 && (g.some((x) => !numeroValido(x.m.numeroExpediente)) || new Set(g.map((x) => x.m.numeroRegistro ?? x.m.id)).size < g.length)).flat();
  const signo = (x: MarcaConEstatus) => TIPOS_SIGNO.includes(x.m.tipo);
  const viva = (x: MarcaConEstatus) => !["ABANDONADA", "CADUCADA"].includes(x.est.id);
  return {
    difieren: todas.filter((x) => x.est.difiere),
    fallidas: todas.filter((x) => x.m.marcanetError && numeroValido(x.m.numeroExpediente)),
    vigencia: todas.filter((x) => x.est.faltaVigencia),
    numero: todas.filter((x) => signo(x) && viva(x) && x.est.id !== "POR_PRESENTAR" && !numeroValido(x.m.numeroExpediente)),
    duplicadas,
  } as Record<string, MarcaConEstatus[]>;
}

const INCLUIR_MARCA = { select: { id: true, clienteId: true, denominacion: true, cliente: { select: { nombre: true } } } } as const;
export const DIAS_NOVEDAD = 7;

/** Lo que el IMPI movió en los últimos días y lo que falta avisar. */
export async function novedades(hoy = new Date()) {
  const desde = new Date(hoy.getTime() - DIAS_NOVEDAD * 864e5);
  const [nuevos, sinAvisar, movidos] = await Promise.all([
    db.notificacion.findMany({ where: { fuente: "MARCANET", creado: { gte: desde }, estado: { in: ACTIVAS } }, include: { expediente: INCLUIR_MARCA }, orderBy: { creado: "desc" } }),
    db.notificacion.findMany({ where: { estado: "RECIBIDA" }, include: { expediente: INCLUIR_MARCA }, orderBy: { fechaLimite: "asc" } }),
    // (solo oficios recientes: al dar de alta una marca vieja se detecta todo su historial de golpe)
    db.oficioImpi.findMany({ where: { detectado: { gte: desde }, fechaOficio: { gte: new Date(hoy.getTime() - 120 * 864e5) } }, include: { expediente: INCLUIR_MARCA }, orderBy: { fechaOficio: "desc" } }),
  ]);
  const de = (re: RegExp) => [...new Map(movidos.filter((o) => re.test(o.descripcion)).map((o) => [o.expedienteId, o])).values()];
  return {
    nuevos,
    sinAvisar: sinAvisar.filter((n) => !estaVencida(n) && !esperandoImpi(n)),
    concesiones: de(/CONCESI|T[IÍ]TULO DE REGISTRO|SE OTORGA/i),
    negativas: de(/NEGATIVA|CONFIRMA EL ACTO/i),
    abandonos: de(/ABANDON/i),
  };
}

/** Negativas que todavía se pueden impugnar y nadie ha contratado. */
export async function negativasImpugnables() {
  const lista = await db.notificacion.findMany({
    where: { tipo: { in: ["NEGATIVA", "CONFIRMA_ACTO"] }, estado: { in: [...ACTIVAS, "NO_PAGO"] }, servicio: { is: null }, expediente: { desistio: null } },
    include: { expediente: { select: { id: true, clienteId: true, denominacion: true, numeroExpediente: true, cliente: { select: { nombre: true, telefono: true } }, servicios: { where: { tipo: "CONTESTACION", estadoTrabajo: { in: ["PENDIENTE", "VOBO", "PRESENTAR", "PAGAR_SISTEMA"] } }, select: { id: true } } } } },
    orderBy: { fechaLimite: "asc" },
  });
  return lista.filter((n) => !estaVencida(n) && !n.expediente.servicios.length);
}
