// La misma marca con otro número de expediente: lo que se leyó del IMPI con el número anterior ya no es de ella.
import type { Expediente, Prisma } from "@prisma/client";
import { ETAPAS, fmtFecha } from "./catalogos";
import { moverAPapelera } from "./papelera";

/** NUEVA = se volvió a solicitar la marca (el expediente anterior ya no va) · CORRECCION = el número estaba mal escrito. */
export type CambioExpediente = "NUEVA" | "CORRECCION";
const ABIERTAS = ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"];

/** ¿La marca tiene información leída del IMPI (con el número que tenga)? */
export async function tieneDatosImpi(tx: Prisma.TransactionClient, e: { id: string; marcanetSync: Date | null }) {
  if (e.marcanetSync) return true;
  const where = { expedienteId: e.id };
  return (await Promise.all([tx.oficioImpi.count({ where }), tx.tramiteImpi.count({ where }), tx.promocionImpi.count({ where })])).some((n) => n > 0);
}

/**
 * Guarda en la papelera los oficios, trámites y escritos del número anterior y deja la marca lista para leer el nuevo.
 * Cobros, notas, historial, accesos y notificaciones ya atendidas o capturadas a mano no se tocan.
 * `e` es la marca como estaba antes del cambio. Devuelve los datos que hay que limpiarle.
 */
export async function soltarExpedienteAnterior(tx: Prisma.TransactionClient, e: Expediente, cambio: CambioExpediente, nuevo: string, autor: string, anterior = e.numeroExpediente): Promise<Prisma.ExpedienteUpdateInput> {
  const where = { expedienteId: e.id };
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
  const select = { id: true } as const;
  const [oficios, tramites, promociones, avisos] = await Promise.all([
    tx.oficioImpi.findMany({ where, select }),
    tx.tramiteImpi.findMany({ where, select }),
    tx.promocionImpi.findMany({ where, select }),
    // Solo los avisos abiertos que salieron de un oficio del número anterior: su plazo ya no es de esta marca
    tx.notificacion.findMany({ where: { ...where, numeroOficio: { not: null }, estado: { in: ABIERTAS } }, select }),
  ]);
  await moverAPapelera(
    tx,
    [{ modelo: "OficioImpi", ids: ids(oficios) }, { modelo: "TramiteImpi", ids: ids(tramites) }, { modelo: "PromocionImpi", ids: ids(promociones) }, { modelo: "Notificacion", ids: ids(avisos) }],
    { tipo: "EXPEDIENTE_ANTERIOR", titulo: e.denominacion, detalle: `Datos del IMPI del expediente anterior (${anterior ?? "sin número"}). Ahora lleva el ${nuevo}: no los restaures mientras tenga ese número`, autor }
  );
  const era = [
    `Estatus: ${ETAPAS[e.etapa] ?? e.etapa}`,
    e.fechaPresentacion && `presentada el ${fmtFecha(e.fechaPresentacion)}`,
    e.numeroRegistro && `registro ${e.numeroRegistro}`,
    e.fechaConcesion && `concedida el ${fmtFecha(e.fechaConcesion)}`,
    e.fechaVigencia && `vigencia al ${fmtFecha(e.fechaVigencia)}`,
    e.desistio && `ya no quería continuar (${fmtFecha(e.desistio)})`,
    e.juicioNulidad && `juicio de nulidad (${fmtFecha(e.juicioNulidad)})`,
    e.ultimaActImpi && `último movimiento: ${e.ultimaActImpi}${e.ultimaActImpiFecha ? ` (${fmtFecha(e.ultimaActImpiFecha)})` : ""}`,
  ].filter(Boolean).join(" · ");
  await tx.evento.create({
    data: {
      expedienteId: e.id, fecha: new Date(), autor,
      titulo: `${cambio === "NUEVA" ? "Solicitud nueva" : "Número de expediente corregido"}: ${anterior ?? "expediente anterior"} → ${nuevo}`,
      detalle: `Antes · ${era}`,
    },
  });
  return {
    marcanetSync: null, marcanetIntento: null, marcanetError: null,
    ultimaActImpi: null, ultimaActImpiFecha: null, ultimaActImpiDe: null,
    estatusImpi: null, estatusImpiEl: null, estatusImpiVisto: null,
    // Solicitud nueva: empieza en trámite y sus fechas las da el IMPI. En una corrección se conserva lo capturado
    ...(cambio === "NUEVA" && {
      etapa: "EN_TRAMITE", etapaManual: false, numeroRegistro: null, fechaPresentacion: null, fechaConcesion: null, fechaVigencia: null,
      ultimoEstatus: null, desistio: null, juicioNulidad: null, tituloNotificado: null, tituloVendido: null, tituloNota: null,
    }),
  };
}
