import { db } from "./db";
import { diasRestantes, fechaLimiteDDU, sumarMeses } from "./plazos";
import { dduDelDespacho, estatusDe, SELECT_ESTATUS } from "./estatus";
import { ABIERTOS, vencimientoDeRenovacion } from "./pendientes";
import { cargarInhabiles } from "./inhabiles";
import { TIPOS_SIGNO } from "./catalogos";

export const ACTIVAS = ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"];

export type Vencimiento = {
  expedienteId: string;
  denominacion: string;
  numeroExpediente: string | null;
  numeroRegistro: string | null;
  cliente: string;
  telefono: string | null;
  tipo: "DDU" | "RENOVACION";
  fecha: Date;
  dias: number;
  contratada?: boolean; // el cliente ya la pagó y falta presentarla
  clienteId: string;
};

/** Declaraciones de uso y renovaciones pendientes de marcas concedidas. */
export async function vencimientos({ desdeDias = -90, hastaDias = 365 } = {}) {
  const exps = await db.expediente.findMany({
    where: { OR: [{ fechaConcesion: { not: null } }, { fechaVigencia: { not: null } }], tipo: { in: TIPOS_SIGNO } }, // DDU y renovación: solo signos distintivos
    select: {
      ...SELECT_ESTATUS,
      id: true, clienteId: true, denominacion: true, numeroExpediente: true,
      cliente: { select: { nombre: true, telefono: true } },
      servicios: { select: { tipo: true, fechaContratacion: true, estadoTrabajo: true } },
    },
  });
  const inhabiles = await cargarInhabiles();
  const out: Vencimiento[] = [];
  for (const e of exps) {
    if (estatusDe(e).id === "ABANDONADA") continue;
    const conc = e.fechaConcesion;
    const base = { expedienteId: e.id, clienteId: e.clienteId, denominacion: e.denominacion, numeroExpediente: e.numeroExpediente, numeroRegistro: e.numeroRegistro, cliente: e.cliente.nombre, telefono: e.cliente.telefono };
    // DDU presentada: servicio DDU que no esté pendiente (morado) en el Excel
    const dduHecha =
      dduDelDespacho(e) ||
      e.tramitesImpi.some((t) => /DECLARACI[OÓ]N DE USO/i.test(t.descripcion)); // presentada ante el IMPI (MARCanet)
    const dduContratada = e.servicios.some((s) => s.tipo === "DDU" && s.estadoTrabajo === "PENDIENTE");
    const limiteDDU = conc && fechaLimiteDDU(conc, inhabiles); // null = concedida antes del 10/08/2018: no aplica
    if (!dduHecha && limiteDDU) {
      const f = limiteDDU;
      const d = diasRestantes(f);
      if (dduContratada || (d >= desdeDias && d <= hastaDias)) out.push({ ...base, tipo: "DDU", fecha: f, dias: d, contratada: dduContratada });
    }
    // Renovación: solo con la «Fecha de vigencia» de MARCanet (sin ella no se calcula: sale en «Falta vigencia»)
    const f = e.fechaVigencia;
    if (!f) continue;
    const suyas = e.servicios.filter((s) => s.tipo === "RENOVACION" && s.fechaContratacion && s.fechaContratacion >= sumarMeses(f, -18) && !vencimientoDeRenovacion(s.fechaContratacion, f, conc).yaRenovada);
    const contratada = suyas.some((s) => ABIERTOS.includes(s.estadoTrabajo ?? ""));
    const renovada = suyas.some((s) => !ABIERTOS.includes(s.estadoTrabajo ?? "")) || e.tramitesImpi.some((t) => /RENOVACI/i.test(t.descripcion) && t.fechaInicio && t.fechaInicio >= sumarMeses(f, -6));
    const d = diasRestantes(f);
    if (!renovada && (contratada || (d >= desdeDias && d <= hastaDias))) out.push({ ...base, tipo: "RENOVACION", fecha: f, dias: d, contratada });
  }
  return out.sort((a, b) => a.fecha.getTime() - b.fecha.getTime());
}

export async function notificacionesActivas() {
  return db.notificacion.findMany({
    where: { estado: { in: ACTIVAS } },
    include: { expediente: { include: { cliente: { select: { nombre: true, telefono: true } } } } },
    orderBy: { fechaLimite: "asc" },
  });
}
