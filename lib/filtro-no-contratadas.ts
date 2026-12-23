import type { MarcaNoContratada } from "@prisma/client";
import { normalizarNombre } from "./catalogos";
import { estatusDeAuditada } from "./estatus";

/** Mismos filtros en la pantalla y en el Excel. `estado`: seguimiento o "revisar"; `estatus`: estatus único; `cliente`: solo las suyas. */
export function filtrarNoContratadas<T extends MarcaNoContratada & { cliente: { nombre: string } }>(lista: T[], f: { q?: string; estado?: string; estatus?: string; cliente?: string }) {
  const q = normalizarNombre(f.q ?? "");
  return lista.filter((m) =>
    (!f.cliente || m.clienteId === f.cliente) &&
    (!f.estado || (f.estado === "revisar" ? !!m.revisar && !m.expedienteId : m.seguimiento === f.estado)) &&
    (!f.estatus || estatusDeAuditada(m) === f.estatus) &&
    (!q || normalizarNombre(`${m.denominacion} ${m.cliente.nombre} ${m.expediente ?? ""} ${m.registro ?? ""}`).includes(q)));
}
