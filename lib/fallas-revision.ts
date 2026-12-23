// Marcas que no se pudieron consultar en una revisión. Desde que existe el registro por marca (RevisionMarca) se lee de ahí;
// para revisiones anteriores se usa la última falla anotada en la propia marca.
import type { PrismaClient } from "@prisma/client";

export type Falla = { id: string; clienteId: string; denominacion: string; numeroExpediente: string | null; cliente: string; fecha: Date; error: string };
const MARCA = { id: true, clienteId: true, denominacion: true, numeroExpediente: true, cliente: { select: { nombre: true } } } as const;

export async function fallasDesde(db: PrismaClient, desde: Date, hasta?: Date): Promise<Falla[]> {
  const ventana = { gte: desde, ...(hasta && { lte: hasta }) };
  const [registradas, viejas] = await Promise.all([
    db.revisionMarca.findMany({ where: { ok: false, fecha: ventana }, include: { expediente: { select: MARCA } }, orderBy: { fecha: "desc" } }),
    db.expediente.findMany({ where: { marcanetError: { not: null }, marcanetIntento: null, marcanetSync: ventana }, select: { ...MARCA, marcanetError: true, marcanetSync: true } }),
  ]);
  return [
    ...registradas.map((r) => ({ ...r.expediente, cliente: r.expediente.cliente.nombre, fecha: r.fecha, error: r.error ?? "" })),
    ...viejas.map((e) => ({ id: e.id, clienteId: e.clienteId, denominacion: e.denominacion, numeroExpediente: e.numeroExpediente, cliente: e.cliente.nombre, fecha: e.marcanetSync!, error: e.marcanetError ?? "" })),
  ];
}

/** Una marca pudo fallar varias veces en la misma ventana: cuenta una. */
export const sinRepetir = (l: Falla[]) => [...new Map(l.map((f) => [f.id, f])).values()];
