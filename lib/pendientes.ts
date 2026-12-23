// Control único de TODO lo contratado y no presentado. Un servicio entra desde el día en que se contrata y solo sale cuando
// MARCanet muestra la presentación de ESE trámite (mismo oficio o mismo periodo) o el usuario lo cierra a mano con su motivo.
// Nunca desaparece por antiguo ni por vencido. Aquí están las reglas; la pantalla, Inicio, la revisión diaria y el correo las usan.
import type { Prisma, PrismaClient } from "@prisma/client";
import { TIPOS_OFICIO, TIPOS_SERVICIO, esSigno, fmtFecha } from "./catalogos";
import { DIA, diasRestantes, esperandoImpi, fechaLimiteDDU, siguientePlazo, sumarMeses, type Inhabiles } from "./plazos";
import { FALTA_VIGENCIA, requiereDDU } from "./cumplimiento";

/**
 * Día en que empezó este control. Lo que ya venía viejo o sin estatus de trabajo en esa fecha va al grupo «Antiguos por revisar»;
 * lo contratado de ahí en adelante nunca se aparta, por más tiempo que pase.
 */
export const INICIO_CONTROL = new Date(Date.UTC(2026, 11, 23));

export const ABIERTOS = ["PENDIENTE", "VOBO", "PRESENTAR", "PAGAR_SISTEMA", "PROBLEMA"];
const OFICIO_ABIERTO = ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA", "NO_PAGO"];

type Oficio = {
  id: string; tipo: string; estado: string; numeroOficio: string | null; fechaNotificacion: Date; fechaLimite: Date; fechaLimiteRevision: Date | null; pendienteNotificar: boolean;
};
export type ServicioPendiente = {
  tipo: string; estadoTrabajo: string | null; fechaContratacion: Date | null; creado: Date; notificacionId: string | null;
  presentadoEl: Date | null; confirmadoImpi: Date | null; cierreManual: Date | null; notificacion: Oficio | null;
};
export type MarcaPendiente = {
  tipo: string; numeroExpediente: string | null; numeroRegistro: string | null; fechaConcesion: Date | null; fechaVigencia: Date | null; desistio: Date | null;
  marcanetSync: Date | null; marcanetIntento: Date | null; marcanetError: string | null;
  notificaciones: Oficio[];
  tramitesImpi: { folio: string; anio: string; descripcion: string; fechaInicio: Date | null }[];
  promocionesImpi: { folio: string; anio: string; descripcion: string; fechaPresentacion: Date | null; oficioRelacionado: string | null }[];
};

export const numeroValido = (n: string | null | undefined) => /^\d{5,8}$/.test(n ?? "");
const DDU = /DECLARACI[OÓ]N DE USO/i;
const RENOVACION = /RENOVACI/i;

/** El oficio de una contestación: el ligado o, si no hay, el más reciente en curso notificado antes de la venta (misma regla de la app). */
export function oficioDe(s: ServicioPendiente, m: MarcaPendiente): Oficio | null {
  if (s.notificacion) return s.notificacion;
  if (s.tipo !== "CONTESTACION") return null;
  return m.notificaciones
    .filter((n) => (OFICIO_ABIERTO.includes(n.estado) || (!!s.presentadoEl && n.estado === "CONTESTADA")) && (!s.fechaContratacion || n.fechaNotificacion.getTime() <= s.fechaContratacion.getTime() + 3 * DIA))
    .sort((a, b) => b.fechaNotificacion.getTime() - a.fechaNotificacion.getTime())[0] ?? null;
}

/**
 * Vencimiento que atiende una renovación contratada. Al renovar, MARCanet recorre la vigencia 10 años: si la venta cae en el
 * periodo del vencimiento anterior, es de ese (y ya se renovó); si no, es del vigente.
 */
export function vencimientoDeRenovacion(contratada: Date | null, vigencia: Date, concesion: Date | null) {
  const anterior = sumarMeses(vigencia, -120);
  const real = !concesion || anterior.getTime() > sumarMeses(concesion, 12).getTime(); // la primera vigencia no tiene anterior
  if (contratada && real && contratada >= sumarMeses(anterior, -18) && contratada <= sumarMeses(anterior, 6)) return { vence: anterior, yaRenovada: true };
  return { vence: vigencia, yaRenovada: false };
}

/** ¿MARCanet muestra la presentación de ESTE trámite? Devuelve qué mostró, o null. */
export function evidenciaDe(s: ServicioPendiente, m: MarcaPendiente): { fecha: Date | null; texto: string } | null {
  if (!esSigno(m.tipo)) return null; // patentes, diseños y obras no están en MARCanet
  if (s.tipo === "CONTESTACION") {
    const n = oficioDe(s, m);
    if (!n) return null;
    const p = n.numeroOficio
      ? m.promocionesImpi.filter((x) => x.oficioRelacionado === n.numeroOficio && x.fechaPresentacion).sort((a, b) => a.fechaPresentacion!.getTime() - b.fechaPresentacion!.getTime())[0] : undefined;
    if (p) return { fecha: p.fechaPresentacion, texto: `${p.descripcion} · folio ${p.folio}/${p.anio} · ${fmtFecha(p.fechaPresentacion)}` };
    const re = n.tipo === "NEGATIVA" ? /RECURSO DE REVISI|JUICIO DE NULIDAD/i : n.tipo === "CONFIRMA_ACTO" ? /JUICIO DE NULIDAD/i : null;
    const t = re && m.tramitesImpi.filter((x) => re.test(x.descripcion) && x.fechaInicio && x.fechaInicio >= n.fechaNotificacion).sort((a, b) => a.fechaInicio!.getTime() - b.fechaInicio!.getTime())[0];
    return t ? { fecha: t.fechaInicio, texto: `${t.descripcion} · folio ${t.folio}/${t.anio} · ${fmtFecha(t.fechaInicio)}` } : null;
  }
  if (s.tipo === "DDU") {
    if (!m.fechaConcesion || !requiereDDU(m.fechaConcesion)) return null;
    const abre = sumarMeses(m.fechaConcesion, 36);
    const t = m.tramitesImpi.filter((x) => DDU.test(x.descripcion) && x.fechaInicio && x.fechaInicio >= abre).sort((a, b) => a.fechaInicio!.getTime() - b.fechaInicio!.getTime())[0];
    return t ? { fecha: t.fechaInicio, texto: `${t.descripcion} · folio ${t.folio}/${t.anio} · ${fmtFecha(t.fechaInicio)}` } : null;
  }
  if (s.tipo === "RENOVACION") {
    if (!m.fechaVigencia) return null;
    const { vence, yaRenovada } = vencimientoDeRenovacion(s.fechaContratacion, m.fechaVigencia, m.fechaConcesion);
    const t = m.tramitesImpi.filter((x) => RENOVACION.test(x.descripcion) && x.fechaInicio && x.fechaInicio >= sumarMeses(vence, -6) && x.fechaInicio <= sumarMeses(vence, 6)).sort((a, b) => a.fechaInicio!.getTime() - b.fechaInicio!.getTime())[0];
    if (t) return { fecha: t.fechaInicio, texto: `${t.descripcion} · folio ${t.folio}/${t.anio} · ${fmtFecha(t.fechaInicio)}` };
    return yaRenovada ? { fecha: null, texto: `Vigencia renovada hasta ${fmtFecha(m.fechaVigencia)}` } : null;
  }
  return null;
}

export type Color = "rojo" | "amarillo" | null;
export type Evaluacion = {
  /** ABIERTO: falta presentarlo · SIN_CONFIRMAR: ya se presentó, pero MARCanet aún no lo muestra · FUERA: ya no es pendiente */
  situacion: "ABIERTO" | "SIN_CONFIRMAR" | "FUERA";
  /** servicio viejo sin actualizar o sin estatus de trabajo */
  antiguo: boolean;
  color: Color;
  texto: string;
  /** desde cuándo se puede presentar (si aún no abre su periodo) */
  abre: Date | null;
  limite: Date | null;
  dias: number | null;
  desdeContrato: number | null;
  faltaFecha: boolean;
  /** nota legal: qué plazo corre (recurso de revisión, plazo opcional, los 6 meses posteriores…) */
  plazo: string | null;
  evidencia: { fecha: Date | null; texto: string } | null;
  orden: number;
};

const hace = (n: number) => `hace ${n} ${n === 1 ? "día" : "días"}`;
const enDias = (d: number) => (d < 0 ? `Vencido ${hace(-d)}` : d === 0 ? "Vence hoy" : d === 1 ? "Vence mañana" : `Vence en ${d} días`);
const colorLimite = (d: number): Color => (d <= 7 ? "rojo" : d <= 30 ? "amarillo" : null);

/** Reglas de un servicio contratado. */
export function evaluar(s: ServicioPendiente, m: MarcaPendiente, inhabiles: Inhabiles, hoy = new Date()): Evaluacion {
  const evidencia = evidenciaDe(s, m);
  const desdeContrato = s.fechaContratacion ? Math.max(0, -diasRestantes(s.fechaContratacion, hoy)) : null;
  const e: Evaluacion = { situacion: "ABIERTO", antiguo: false, color: null, texto: "", abre: null, limite: null, dias: null, desdeContrato, faltaFecha: false, plazo: null, evidencia, orden: 0 };
  const fuera = (texto: string): Evaluacion => ({ ...e, situacion: "FUERA", texto });
  if (s.cierreManual) return fuera("Cerrado a mano");
  if (s.confirmadoImpi || evidencia) return fuera(evidencia ? `Presentado: ${evidencia.texto}` : "Presentación confirmada en MARCanet");
  if (s.estadoTrabajo === "CLIENTE") return fuera("Lo presenta el cliente");
  const conNumero = !!m.numeroExpediente?.trim();
  if (s.estadoTrabajo === "HECHO") {
    // Lo marcado como trabajado antes de existir este control se queda como estaba
    if (!s.presentadoEl) return fuera("Trabajado");
    if (s.tipo === "TITULO") return fuera("Entregado");
    if (s.tipo === "REGISTRO" && conNumero) return fuera("Presentado con su expediente");
    e.situacion = "SIN_CONFIRMAR";
  }
  if (s.estadoTrabajo === null && s.tipo === "REGISTRO" && conNumero) return fuera("Ya tiene número de expediente");

  // Cuenta regresiva según el trámite
  if (s.tipo === "CONTESTACION") {
    const n = oficioDe(s, m);
    if (!n) Object.assign(e, { faltaFecha: true, texto: "Falta fecha: no se sabe de qué oficio es" });
    else if (n.pendienteNotificar) e.texto = "El IMPI aún no notifica el oficio: el plazo no corre";
    else if (esperandoImpi(n, hoy)) Object.assign(e, { limite: n.fechaLimite, texto: `Plazo opcional terminado (${fmtFecha(n.fechaLimite)}): los alegatos no son obligatorios`, plazo: "Plazo opcional" });
    else {
      const p = siguientePlazo(n, hoy);
      e.limite = p.fecha;
      e.plazo = p.etiqueta ?? (n.tipo === "ALEGATOS" ? "Plazo opcional" : null);
    }
    if (n) e.plazo = [TIPOS_OFICIO[n.tipo], e.plazo].filter(Boolean).join(" · ");
  } else if (s.tipo === "DDU") {
    if (!m.fechaConcesion) Object.assign(e, { faltaFecha: true, texto: "Falta fecha de concesión" });
    else if (!requiereDDU(m.fechaConcesion)) Object.assign(e, { faltaFecha: true, texto: "Falta fecha: concedida antes del 10/08/2018, no aplica la de los 3 años" });
    else {
      e.abre = sumarMeses(m.fechaConcesion, 36);
      e.limite = fechaLimiteDDU(m.fechaConcesion, inhabiles);
    }
  } else if (s.tipo === "RENOVACION") {
    if (!m.fechaVigencia) Object.assign(e, { faltaFecha: true, texto: `Falta fecha: ${FALTA_VIGENCIA.toLowerCase()}` });
    else {
      const { vence } = vencimientoDeRenovacion(s.fechaContratacion, m.fechaVigencia, m.fechaConcesion);
      e.abre = sumarMeses(vence, -6);
      e.limite = vence;
      if (diasRestantes(vence, hoy) < 0) {
        const gracia = sumarMeses(vence, 6);
        if (diasRestantes(gracia, hoy) >= 0) e.plazo = `En los 6 meses posteriores al vencimiento (${fmtFecha(vence)})`;
        e.limite = gracia;
        e.color = "rojo";
      }
    }
  } else {
    // Registro nuevo y demás servicios: sin límite legal; cuentan los días desde que se contrató
    if (desdeContrato == null) Object.assign(e, { faltaFecha: true, texto: "Falta fecha de contratación" });
    else {
      e.texto = desdeContrato === 0 ? "Contratado hoy" : `Contratado ${hace(desdeContrato)}`;
      e.color = desdeContrato >= 15 ? "rojo" : desdeContrato >= 7 ? "amarillo" : null;
    }
  }
  if (e.limite && !e.texto) {
    e.dias = diasRestantes(e.limite, hoy);
    const porAbrir = e.abre && diasRestantes(e.abre, hoy) > 0;
    e.texto = porAbrir ? `Se puede presentar a partir del ${fmtFecha(e.abre)}` : enDias(e.dias);
    e.color ??= porAbrir ? null : colorLimite(e.dias);
    if (!porAbrir) e.abre = null;
  } else e.abre = null;
  if (e.situacion === "ABIERTO" && s.tipo === "REGISTRO" && conNumero) e.texto += " · ya tiene número de expediente: confirma si se presentó";
  if (e.situacion === "SIN_CONFIRMAR" && s.tipo === "REGISTRO") Object.assign(e, { texto: "Presentado: falta capturar el número de expediente", color: e.color });

  // Viejos sin actualizar: se apartan en su grupo (no se borran)
  if (e.situacion === "ABIERTO") {
    const contratado = s.fechaContratacion ? -diasRestantes(s.fechaContratacion, INICIO_CONTROL) : Infinity;
    const viejo = e.limite ? diasRestantes(e.limite, INICIO_CONTROL) < -30 : contratado > 365;
    e.antiguo = !!m.desistio || (s.creado < INICIO_CONTROL && (viejo || (s.estadoTrabajo === null && contratado > 60)));
  }
  // Orden: lo más urgente primero (rojo, amarillo, sin color); dentro de cada uno, menos días para vencer o más días esperando
  const grupo = e.antiguo ? 9 : e.situacion === "SIN_CONFIRMAR" ? 5 : e.color === "rojo" ? 0 : e.color === "amarillo" ? 1 : e.faltaFecha ? 2 : 3;
  e.orden = grupo * 1e6 + (e.dias ?? 5000 - Math.min(desdeContrato ?? 0, 4999));
  return e;
}

export const INCLUIR_PENDIENTE = {
  notificacion: { select: { id: true, tipo: true, estado: true, numeroOficio: true, fechaNotificacion: true, fechaLimite: true, fechaLimiteRevision: true, pendienteNotificar: true } },
  expediente: {
    select: {
      id: true, clienteId: true, tipo: true, denominacion: true, titular: true, numeroExpediente: true, numeroRegistro: true, fechaConcesion: true, fechaVigencia: true, desistio: true,
      marcanetSync: true, marcanetIntento: true, marcanetError: true,
      cliente: { select: { nombre: true, telefono: true } },
      notificaciones: { select: { id: true, tipo: true, estado: true, numeroOficio: true, fechaNotificacion: true, fechaLimite: true, fechaLimiteRevision: true, pendienteNotificar: true } },
      tramitesImpi: { select: { folio: true, anio: true, descripcion: true, fechaInicio: true } },
      promocionesImpi: { select: { folio: true, anio: true, descripcion: true, fechaPresentacion: true, oficioRelacionado: true } },
    },
  },
} satisfies Prisma.ServicioInclude;

/** Todo lo contratado que sigue pendiente, por urgencia (incluye "Sin confirmar en IMPI" y "Antiguos por revisar"). */
export async function pendientesPorPresentar(db: PrismaClient, inhabiles: Inhabiles, hoy = new Date(), donde: Prisma.ServicioWhereInput = {}) {
  const servicios = await db.servicio.findMany({
    where: { AND: [donde, { cierreManual: null, confirmadoImpi: null, OR: [{ estadoTrabajo: null }, { estadoTrabajo: { in: ABIERTOS } }, { estadoTrabajo: "HECHO", presentadoEl: { not: null } }] }] },
    include: INCLUIR_PENDIENTE,
  });
  return servicios
    .map((s) => ({ s, e: evaluar(s, s.expediente, inhabiles, hoy) }))
    .filter((x) => x.e.situacion !== "FUERA")
    .sort((a, b) => a.e.orden - b.e.orden || (a.s.fechaContratacion?.getTime() ?? 0) - (b.s.fechaContratacion?.getTime() ?? 0));
}
export type Pendiente = Awaited<ReturnType<typeof pendientesPorPresentar>>[number];

/** Cómo va su verificación en MARCanet. */
export function verificacion(m: Pick<MarcaPendiente, "tipo" | "numeroExpediente" | "marcanetSync" | "marcanetIntento" | "marcanetError">) {
  if (!esSigno(m.tipo)) return { ok: null, texto: "MARCanet no muestra este tipo de trámite" };
  if (!numeroValido(m.numeroExpediente)) return { ok: null, texto: "Sin número de expediente para verificar" };
  const ultima = consultaCorrecta(m);
  const antes = ultima ? `última verificación: ${fmtFechaHora(ultima)}` : "aún sin una verificación correcta";
  if (m.marcanetError) return { ok: false, texto: `No se pudo verificar hoy · ${antes}` };
  return { ok: !!ultima, texto: ultima ? `Verificado ${fmtFechaHora(ultima)}` : "Aún sin verificar en MARCanet" };
}

/** Última consulta correcta. (Antes, un error también movía `marcanetSync`: esas fechas no cuentan como correctas.) */
export const consultaCorrecta = (m: { marcanetSync: Date | null; marcanetIntento: Date | null; marcanetError: string | null }) => (m.marcanetError && !m.marcanetIntento ? null : m.marcanetSync);
export const fmtFechaHora = (d: Date) => d.toLocaleString("es-MX", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" });

/** Expedientes que la revisión diaria consulta: los de todo lo pendiente que tiene número y que MARCanet sí puede mostrar. */
export async function expedientesPorVerificar(db: PrismaClient, inhabiles: Inhabiles, hoy = new Date()) {
  const vistos = new Map<string, number>();
  for (const { s, e } of await pendientesPorPresentar(db, inhabiles, hoy, { tipo: { in: ["CONTESTACION", "DDU", "RENOVACION"] } })) {
    if (!esSigno(s.expediente.tipo) || !numeroValido(s.expediente.numeroExpediente)) continue;
    if (!vistos.has(s.expediente.id)) vistos.set(s.expediente.id, e.orden);
  }
  const exps = await db.expediente.findMany({ where: { id: { in: [...vistos.keys()] } } });
  return exps.sort((a, b) => vistos.get(a.id)! - vistos.get(b.id)!);
}

/** Tras una consulta correcta: lo que MARCanet ya muestra presentado queda confirmado y sale de la lista. */
export async function confirmarPresentados(tx: Prisma.TransactionClient, expedienteId: string) {
  const lista = await tx.servicio.findMany({ where: { expedienteId, cierreManual: null, confirmadoImpi: null, tipo: { in: ["CONTESTACION", "DDU", "RENOVACION"] } }, include: INCLUIR_PENDIENTE });
  const hechos: string[] = [];
  for (const s of lista) {
    const ev = evidenciaDe(s, s.expediente);
    if (!ev) continue;
    const seguia = s.estadoTrabajo === null || ABIERTOS.includes(s.estadoTrabajo) || (s.estadoTrabajo === "HECHO" && !!s.presentadoEl);
    await tx.servicio.update({
      where: { id: s.id },
      data: { confirmadoImpi: new Date(), evidenciaImpi: ev.texto, ...(["PENDIENTE", "VOBO", "PRESENTAR", "PAGAR_SISTEMA"].includes(s.estadoTrabajo ?? "") && { estadoTrabajo: "HECHO" }) },
    });
    if (!seguia) continue;
    hechos.push(`${TIPOS_SERVICIO[s.tipo] ?? s.tipo} confirmada en MARCanet`);
    await tx.evento.create({ data: { expedienteId, fecha: ev.fecha ?? new Date(), titulo: `MARCanet confirma la presentación: ${(TIPOS_SERVICIO[s.tipo] ?? s.tipo).toLowerCase()}`, detalle: ev.texto, autor: "MARCanet" } });
  }
  return hechos;
}
