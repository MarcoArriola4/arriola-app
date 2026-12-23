import type { Prisma } from "@prisma/client";
import { ESTATUS, estatusDeAuditada } from "./estatus";
import { SEGUIMIENTOS } from "./no-contratadas";
import { fmtFechaHora } from "./pendientes";
import { fmtFecha } from "./catalogos";
import { enlaceWhats } from "./telefono";
import type { VistaNoContratada } from "@/components/no-contratada";

export const INCLUIR_NC = { cliente: { select: { nombre: true, telefono: true, email: true } }, historial: { orderBy: { fecha: "desc" }, take: 15 } } satisfies Prisma.MarcaNoContratadaInclude;
type Fila = Prisma.MarcaNoContratadaGetPayload<{ include: typeof INCLUIR_NC }>;

/** Lo que pinta la pantalla de cada marca no contratada. */
export function vistaNoContratada(m: Fila, posibles: Map<string, { id: string; denominacion: string; numeroExpediente: string | null }>): VistaNoContratada {
  const id = estatusDeAuditada(m);
  const s = SEGUIMIENTOS[m.seguimiento] ?? SEGUIMIENTOS.NUEVA;
  let avisos: string[] = [];
  try { const d = JSON.parse(m.detalle ?? "{}"); avisos = [d.ddu, d.renovacion].filter((j) => j && ["ambar", "rojo"].includes(j.tono)).map((j) => j.texto); } catch {}
  const p = m.posibleExpedienteId ? posibles.get(m.posibleExpedienteId) : null;
  return {
    id: m.id, clienteId: m.clienteId, cliente: m.cliente.nombre, denominacion: m.denominacion, expediente: m.expediente, registro: m.registro, clase: m.clase, encontradaComo: m.encontradaComo,
    whats: enlaceWhats(m.cliente.telefono, `Hola, le saluda Arriola Abogados. Le escribimos por su marca ${m.denominacion}${m.expediente ? ` (expediente ${m.expediente})` : ""}.`),
    chip: id ? { id, txt: ESTATUS[id].txt, cls: ESTATUS[id].cls } : null, estatus: m.estatus,
    seguimiento: m.seguimiento, seguimientoTxt: s.txt, seguimientoCls: s.cls, seguimientoNota: m.seguimientoEl ? `${m.seguimientoPor ?? ""} · ${fmtFecha(m.seguimientoEl)}`.replace(/^ · /, "") : null, comentario: m.comentario,
    revisar: m.revisar, posible: p ? { id: p.id, denominacion: p.denominacion, numero: p.numeroExpediente } : null, error: m.error, avisos, expedienteId: m.expedienteId,
    consulta: m.error ? `No se pudo consultar${m.intentoEl ? ` el ${fmtFechaHora(m.intentoEl)}` : ""} · ${m.consultadaEl ? `última correcta: ${fmtFechaHora(m.consultadaEl)}` : "datos de la auditoría"}` : m.consultadaEl ? `Consultada en MARCanet: ${fmtFechaHora(m.consultadaEl)}` : "Datos de la última auditoría",
    historial: m.historial.map((h) => ({ txt: h.titulo, detalle: h.detalle, cuando: fmtFecha(h.fecha) + (h.autor ? ` · ${h.autor}` : "") })),
  };
}
