import { db } from "./db";
import { reporteParaCliente } from "./auditoria-cliente";
import { aplicarCaducidad, type ResultadoAuditoria } from "./marcanet/auditoria";

/** Datos del reporte para el cliente de un Reporte 2 terminado (null si no existe o no ha terminado). */
export async function cargarReporteCliente(id: string) {
  const a = await db.auditoria.findUnique({ where: { id } });
  if (!a?.resultado || a.estado !== "LISTA") return null;
  const c = a.clienteId ? await db.cliente.findUnique({ where: { id: a.clienteId }, select: { nombre: true } }) : null;
  const consulta = a.terminado ?? a.creado;
  return {
    id: a.id,
    cliente: c?.nombre ?? (JSON.parse(a.nombres) as string[]).join(" · "),
    fecha: consulta.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Mexico_City" }),
    dias: Math.floor((Date.now() - consulta.getTime()) / 864e5),
    reporte: reporteParaCliente(aplicarCaducidad(JSON.parse(a.resultado) as ResultadoAuditoria)),
  };
}
