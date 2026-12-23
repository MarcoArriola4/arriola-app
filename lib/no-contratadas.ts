// Marcas que el cliente tiene en el IMPI y NO lleva el despacho. Salen de la auditoría (Reporte 2) y viven en su propia tabla:
// no cuentan en cobros, vencimientos, alertas ni conteos hasta que se contratan.
import ExcelJS from "exceljs";
import type { Prisma, PrismaClient } from "@prisma/client";
import { normalizarNombre } from "./catalogos";
import { analizarMarca, aplicarCaducidad, categoriaDe, type MarcaAuditada, type ResultadoAuditoria } from "./marcanet/auditoria";
import { MarcanetCuotaError, consultarMarcanet } from "./marcanet/consulta";
import { ultimaActualizacion } from "./marcanet/sincronizar";
import { cargarInhabiles } from "./inhabiles";
import { ESTATUS, estatusDeAuditada, type IdEstatus } from "./estatus";

export const SEGUIMIENTOS: Record<string, { txt: string; cls: string }> = {
  NUEVA: { txt: "Nueva", cls: "bg-neutral-100 text-neutral-700" },
  OFRECIDA: { txt: "Ofrecida", cls: "bg-sky-50 text-sky-800" },
  INTERESADO: { txt: "Interesado", cls: "bg-amber-50 text-amber-800" },
  CONTRATADA: { txt: "Contratada", cls: "bg-marca-claro text-marca-oscuro" },
  NO_INTERESA: { txt: "No le interesa", cls: "bg-red-50 text-red-700" },
};

/** "Exp. 03412345" → "3412345". Null si no es un número de expediente claro. */
export function normalizarExpediente(n: string | null | undefined) {
  const t = (n ?? "").trim().replace(/^exp(ediente)?\.?\s*(no\.?)?\s*/i, "");
  if (!/^[\d\s.,-]+$/.test(t)) return null;
  const d = t.replace(/\D/g, "").replace(/^0+/, "");
  return /^\d{5,8}$/.test(d) ? d : null;
}

const aFecha = (s: string | null | undefined) => (s ? new Date(s) : null);
const claveDe = (clienteId: string, m: MarcaAuditada) => {
  const exp = normalizarExpediente(m.expediente);
  return exp ? `EXP:${exp}` : `SIN:${clienteId}|${normalizarNombre(m.denominacion)}|${m.clase ?? ""}`;
};
type Datos = Omit<Prisma.MarcaNoContratadaUncheckedCreateInput, "clave" | "clienteId">;

const datosDe = (m: MarcaAuditada): Datos => ({
  expediente: normalizarExpediente(m.expediente), denominacion: m.denominacion, registro: m.registro ?? null, clase: m.clase != null ? String(m.clase) : null, tipoSolicitud: m.tipoSolicitud ?? null,
  titular: m.encontradaComo.find((x) => x.como === "TITULAR")?.nombre ?? null,
  encontradaComo: m.encontradaComo.map((x) => `${x.como === "TITULAR" ? "Titular" : "Apoderado"}: ${x.nombre}`).join(" · "),
  estatus: m.estatus || "Sin consultar", tono: m.tono, categoria: categoriaDe(m), detalle: JSON.stringify({ ddu: m.ddu ?? null, renovacion: m.renovacion ?? null, contestaciones: m.contestaciones ?? [] }),
  ultimo: m.ultimo?.texto ?? null, ultimoFecha: aFecha(m.ultimo?.fecha), fechaPresentacion: aFecha(m.fechaPresentacion), fechaConcesion: aFecha(m.fechaConcesion),
});

export type Plan = { nuevas: number; actualizadas: number; sinCambio: number; administradas: number; vinculadas: number; porRevisar: number; auditorias: number; sinCliente: number; ejemplos: string[] };

/**
 * Pasa a la tabla las marcas no contratadas de estas auditorías (de la más vieja a la más nueva). Con `aplicar: false` solo cuenta.
 * El identificador es el número de expediente: si reaparece se actualiza, nunca se duplica. Lo que no aparezca se conserva.
 */
export async function registrarNoContratadas(db: PrismaClient, { ids, aplicar, autor }: { ids?: string[]; aplicar: boolean; autor?: string | null }): Promise<Plan> {
  const plan: Plan = { nuevas: 0, actualizadas: 0, sinCambio: 0, administradas: 0, vinculadas: 0, porRevisar: 0, auditorias: 0, sinCliente: 0, ejemplos: [] };
  const auditorias = await db.auditoria.findMany({ where: { estado: "LISTA", resultado: { not: null }, ...(ids && { id: { in: ids } }) }, orderBy: { creado: "asc" } });
  const [exps, clientes, previas] = await Promise.all([
    db.expediente.findMany({ select: { id: true, clienteId: true, numeroExpediente: true, denominacion: true } }),
    db.cliente.findMany({ select: { id: true } }),
    db.marcaNoContratada.findMany(),
  ]);
  const porNumero = new Map(exps.map((e) => [normalizarExpediente(e.numeroExpediente), e] as const).filter(([n]) => n));
  const sinNumero = new Map(exps.filter((e) => !normalizarExpediente(e.numeroExpediente)).map((e) => [`${e.clienteId}|${normalizarNombre(e.denominacion)}`, e]));
  const existe = new Set(clientes.map((c) => c.id));
  // Estado que se va armando en memoria (así la vista previa y la aplicación cuentan exactamente lo mismo)
  type Reg = { clave: string; clienteId: string; previa: (typeof previas)[number] | null; datos: Datos | null; fecha: Date; revisar: string | null; posible: string | null; vincular: string | null; auditoriaId: string | null };
  const regs = new Map<string, Reg>(previas.map((p) => [p.clave, { clave: p.clave, clienteId: p.clienteId, previa: p, datos: null, fecha: p.consultadaEl ?? new Date(0), revisar: p.revisar, posible: p.posibleExpedienteId, vincular: null, auditoriaId: null }]));

  for (const a of auditorias) {
    plan.auditorias++;
    if (!a.clienteId || !existe.has(a.clienteId)) { plan.sinCliente++; continue; }
    const r: ResultadoAuditoria = aplicarCaducidad(JSON.parse(a.resultado!));
    const fecha = a.terminado ?? a.creado;
    for (const m of r.marcas) {
      const clave = claveDe(a.clienteId, m);
      const num = normalizarExpediente(m.expediente);
      const administrada = num ? porNumero.get(num) : undefined;
      const reg = regs.get(clave);
      if (administrada) {
        plan.administradas++;
        if (reg && !reg.previa?.expedienteId) reg.vincular = administrada.id; // ya la llevamos: se liga
        continue;
      }
      if (reg?.datos === null && reg.previa?.seguimiento === "CONTRATADA") continue;
      const posible = sinNumero.get(`${a.clienteId}|${normalizarNombre(m.denominacion)}`);
      if (!reg) {
        const revisar = !num ? "No trae un número de expediente claro" : posible ? "Podría ser una marca que ya administras sin número de expediente" : null;
        regs.set(clave, { clave, clienteId: a.clienteId, previa: null, datos: datosDe(m), fecha: m.error ? new Date(0) : fecha, revisar, posible: posible?.id ?? null, vincular: null, auditoriaId: a.id });
      } else if (!m.error && fecha > reg.fecha) {
        // Una consulta fallida o más vieja no reemplaza lo que ya se sabía
        Object.assign(reg, { datos: { ...datosDe(m) }, fecha, auditoriaId: a.id });
      }
    }
  }

  const escribir: Reg[] = [];
  for (const g of regs.values()) {
    if (g.vincular) plan.vinculadas++;
    if (!g.datos && !g.vincular) { if (g.previa) plan.sinCambio++; continue; }
    if (!g.previa) {
      plan.nuevas++;
      if (g.revisar) plan.porRevisar++;
      if (plan.ejemplos.length < 8) plan.ejemplos.push(`${g.datos!.denominacion} · exp. ${g.datos!.expediente ?? "sin número"} · ${g.datos!.estatus}`);
    } else if (g.datos) plan.actualizadas++;
    escribir.push(g);
  }
  if (!aplicar || !escribir.length) return plan;

  await db.$transaction(async (tx) => {
    for (const g of escribir) {
      const consultada = g.fecha.getTime() ? { consultadaEl: g.fecha, intentoEl: g.fecha, error: null } : { error: "No se pudo consultar en la auditoría" };
      if (!g.previa) {
        await tx.marcaNoContratada.create({
          data: { ...g.datos!, ...consultada, clave: g.clave, clienteId: g.clienteId, auditoriaId: g.auditoriaId, revisar: g.revisar, posibleExpedienteId: g.posible,
            historial: { create: { titulo: "Encontrada en el IMPI (Reporte 2)", detalle: g.datos!.estatus, fecha: g.fecha.getTime() ? g.fecha : new Date(), autor: autor ?? null } } },
        });
        continue;
      }
      if (g.datos) {
        // La vigencia que ya se tenía no se borra porque ahora venga vacía
        await tx.marcaNoContratada.update({ where: { id: g.previa.id }, data: { ...g.datos, ...consultada, registro: g.datos.registro ?? g.previa.registro, auditoriaId: g.auditoriaId } });
        if (g.previa.estatus !== g.datos.estatus) await tx.historialNoContratada.create({ data: { marcaId: g.previa.id, titulo: "Cambió su estatus en el IMPI", detalle: `${g.previa.estatus} → ${g.datos.estatus}`, autor: autor ?? null } });
      }
      if (g.vincular) await vincular(tx, g.previa.id, g.vincular, "Ya se administra en la app", autor);
    }
  }, { timeout: 120_000, maxWait: 15_000 });
  return plan;
}

/** La marca pasó a ser administrada: se liga, y su historial se copia al de la marca (aquí también se conserva). */
export async function vincular(tx: Prisma.TransactionClient, marcaId: string, expedienteId: string, porque: string, autor?: string | null) {
  const m = await tx.marcaNoContratada.findUniqueOrThrow({ where: { id: marcaId }, include: { historial: true } });
  if (m.expedienteId === expedienteId) return;
  await tx.evento.createMany({ data: m.historial.map((h) => ({ expedienteId, fecha: h.fecha, titulo: `Antes de contratarla: ${h.titulo}`, detalle: h.detalle, autor: h.autor })) });
  await tx.marcaNoContratada.update({
    where: { id: marcaId },
    data: { expedienteId, seguimiento: "CONTRATADA", seguimientoEl: new Date(), seguimientoPor: autor ?? null, revisar: null, historial: { create: { titulo: "Contratada", detalle: porque, autor: autor ?? null } } },
  });
}

/** Alta o venta con un expediente que estaba como no contratado: se liga y se le pasan los datos del IMPI que falten. */
export async function vincularPorNumero(db: PrismaClient, numero: string | null | undefined, expedienteId: string, autor?: string | null) {
  const n = normalizarExpediente(numero);
  const m = n && (await db.marcaNoContratada.findUnique({ where: { clave: `EXP:${n}` } }));
  if (!m || m.expedienteId) return;
  await db.$transaction(async (tx) => {
    const e = await tx.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
    await tx.expediente.update({ where: { id: expedienteId }, data: faltantes(e, m) });
    await vincular(tx, m.id, expedienteId, "Se dio de alta un servicio con este expediente", autor);
  });
}

const TIPO_EXP = (t: string | null) => (/AVISO/i.test(t ?? "") ? "AVISO" : /NOMBRE/i.test(t ?? "") ? "NOMBRE_COMERCIAL" : "MARCA");
const ETAPA_DE: Record<IdEstatus, string> = { POR_PRESENTAR: "POR_PRESENTAR", EN_TRAMITE: "EN_TRAMITE", CON_OFICIO: "CON_OFICIO", REGISTRADA: "CONCEDIDA", CADUCADA: "CONCEDIDA", NEGATIVA: "NEGATIVA", EN_RECURSO: "EN_JUICIO", ABANDONADA: "ABANDONADA" };
type NC = Prisma.MarcaNoContratadaGetPayload<object>;
const faltantes = (e: { numeroRegistro: string | null; fechaPresentacion: Date | null; fechaConcesion: Date | null; fechaVigencia: Date | null; titular: string | null }, m: NC) => ({
  numeroRegistro: e.numeroRegistro ?? m.registro, fechaPresentacion: e.fechaPresentacion ?? m.fechaPresentacion, fechaConcesion: e.fechaConcesion ?? m.fechaConcesion, fechaVigencia: e.fechaVigencia ?? m.fechaVigencia, titular: e.titular ?? m.titular,
});

export type Contratacion = { servicio: string; costo: number; pagado: number; fecha: Date; banco?: string | null; vendedor?: string | null; notas?: string | null };

/** "Ya la contrató": se vuelve administrada con su servicio (entra a Pendientes). Si el expediente ya existe, se liga a ese. */
export async function contratar(db: PrismaClient, id: string, c: Contratacion, autor: string) {
  return db.$transaction(async (tx) => {
    const m = await tx.marcaNoContratada.findUniqueOrThrow({ where: { id } });
    if (m.expedienteId) throw new Error("Esta marca ya está contratada");
    if (m.revisar) throw new Error("Primero resuelve la revisión manual de esta marca");
    const previo = m.expediente ? await tx.expediente.findUnique({ where: { numeroExpediente: m.expediente } }) : null;
    const estatus = estatusDeAuditada(m);
    const e = previo ?? (await tx.expediente.create({
      data: {
        clienteId: m.clienteId, tipo: TIPO_EXP(m.tipoSolicitud), denominacion: m.denominacion, numeroExpediente: m.expediente, titular: m.titular, etapa: estatus ? ETAPA_DE[estatus] : "EN_TRAMITE", ultimoEstatus: null,
        numeroRegistro: m.registro, fechaPresentacion: m.fechaPresentacion, fechaConcesion: m.fechaConcesion, fechaVigencia: m.fechaVigencia,
      },
    }));
    const s = await tx.servicio.create({
      data: {
        expedienteId: e.id, tipo: c.servicio, fechaContratacion: c.fecha, costo: c.costo, pagado: c.pagado, estadoPago: c.pagado <= 0 ? "PENDIENTE" : c.pagado < c.costo ? "PARCIAL" : "PAGADO",
        banco: c.banco ?? null, vendedor: c.vendedor ?? null, notas: c.notas ?? null, estadoTrabajo: "PENDIENTE", editadoEnApp: true,
      },
    });
    await vincular(tx, id, e.id, "Contrató un servicio", autor);
    return { clienteId: e.clienteId, expedienteId: e.id, servicioId: s.id, yaExistia: !!previo };
  }, { timeout: 30_000 });
}

/** Consulta una en MARCanet. Si falla, se conserva lo anterior y se anota por qué. */
export async function actualizarNoContratada(db: PrismaClient, id: string, autor?: string | null): Promise<{ ok: boolean; cuota?: boolean; mensaje: string }> {
  const m = await db.marcaNoContratada.findUniqueOrThrow({ where: { id } });
  if (!m.expediente) return { ok: false, mensaje: "No tiene un número de expediente claro" };
  try {
    const r = await consultarMarcanet(m.expediente, { tipo: m.tipoSolicitud ?? undefined, registro: m.registro, denominacion: m.denominacion });
    await cargarInhabiles(db);
    const a = analizarMarca(r);
    const u = ultimaActualizacion(r);
    await db.$transaction(async (tx) => {
      await tx.marcaNoContratada.update({
        where: { id },
        data: {
          estatus: a.estatus, tono: a.tono, categoria: a.categoria, detalle: JSON.stringify({ ddu: a.ddu, renovacion: a.renovacion, contestaciones: a.contestaciones }), ultimo: u?.texto ?? m.ultimo, ultimoFecha: u?.fecha ?? m.ultimoFecha,
          registro: r.numeroRegistro ?? m.registro, fechaPresentacion: r.fechaPresentacion ?? m.fechaPresentacion, fechaConcesion: r.fechaConcesion ?? m.fechaConcesion, fechaVigencia: r.fechaVigencia ?? m.fechaVigencia,
          consultadaEl: new Date(), intentoEl: new Date(), error: null,
        },
      });
      if (a.estatus !== m.estatus) await tx.historialNoContratada.create({ data: { marcaId: id, titulo: "Cambió su estatus en el IMPI", detalle: `${m.estatus} → ${a.estatus}`, autor: autor ?? null } });
    });
    return { ok: true, mensaje: a.estatus === m.estatus ? "Sin cambios" : `Ahora: ${a.estatus}` };
  } catch (e) {
    if (e instanceof MarcanetCuotaError) return { ok: false, cuota: true, mensaje: "MARCanet pidió esperar unos 10 minutos" };
    const mensaje = e instanceof Error ? e.message : "Error";
    await db.marcaNoContratada.update({ where: { id }, data: { intentoEl: new Date(), error: mensaje } });
    return { ok: false, mensaje };
  }
}

/** Resultado de una vendedora → seguimiento. "Contratada" nunca sale de aquí: solo cuando se aprueba la venta. */
const POR_RESULTADO: Record<string, string> = { NO_CONTESTO: "OFRECIDA", VOLVER: "OFRECIDA", CONTESTO: "INTERESADO", COTIZACION: "INTERESADO", NO_INTERESA: "NO_INTERESA" };
export async function reflejarResultado(db: PrismaClient | Prisma.TransactionClient, d: { expediente: string | null; resultado: string; comentario: string | null; autora: string }) {
  const n = normalizarExpediente(d.expediente);
  const nuevo = POR_RESULTADO[d.resultado];
  if (!n || !nuevo) return;
  const m = await db.marcaNoContratada.findUnique({ where: { clave: `EXP:${n}` } });
  if (!m || m.seguimiento === "CONTRATADA") return;
  // Un "no contestó" o "volver a llamar" posterior no le quita lo interesado
  const seguimiento = nuevo === "OFRECIDA" && m.seguimiento !== "NUEVA" ? m.seguimiento : nuevo;
  await db.marcaNoContratada.update({
    where: { id: m.id },
    data: { seguimiento, seguimientoEl: new Date(), seguimientoPor: d.autora, ...(d.comentario && { comentario: d.comentario }), historial: { create: { titulo: `Vendedora: ${RESULTADO_TXT[d.resultado] ?? d.resultado}`, detalle: d.comentario, autor: d.autora } } },
  });
}
const RESULTADO_TXT: Record<string, string> = { NO_CONTESTO: "no contestó", VOLVER: "volver a contactar", CONTESTO: "interesado", COTIZACION: "se envió cotización", NO_INTERESA: "no le interesa" };

/** Excel para asignar a una vendedora: mismas columnas que lee el importador de contactos. */
export async function excelParaAsignar(marcas: (NC & { cliente: { nombre: string; telefono: string | null; email: string | null } })[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Arriola Abogados";
  const ws = wb.addWorksheet("Contactos", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [["Cliente", 38], ["Marca", 34], ["Expediente", 14], ["Teléfono", 20], ["Correo", 32], ["Estatus", 46]].map(([header, width]) => ({ header: String(header), width: Number(width) }));
  ws.getRow(1).font = { bold: true };
  for (const m of marcas) {
    const id = estatusDeAuditada(m);
    ws.addRow([m.cliente.nombre, m.denominacion, m.expediente ?? "", m.cliente.telefono ?? "", m.cliente.email ?? "", id ? ESTATUS[id].txt : m.estatus]);
  }
  return wb.xlsx.writeBuffer();
}
