// Sincroniza los expedientes con MARCanet: guarda oficios, promociones y trámites, y actualiza el tablero de notificaciones.
import { cobroDeOficio, pasoPorVenta, textoPlazo } from "../estado-oficio";
import type { Expediente, Prisma, PrismaClient } from "@prisma/client";
import { db as dbDefault } from "../db";
import { cargarInhabiles } from "../inhabiles";
import { DIA, diasRestantes, plazosDeOficio, type Inhabiles } from "../plazos";
import { ETAPAS, TIPOS_OFICIO, TIPOS_SIGNO, fmtFecha } from "../catalogos";
import { confirmarPresentados } from "../pendientes";
import { consultarMarcanet, MarcanetCuotaError, MarcanetError, type ExpedienteMarcanet } from "./consulta";

/** Tipo de oficio de la app a partir de la descripción del IMPI. null = no genera tarjeta (trámite interno o desconocido). */
export function tipoDesdeImpi(descripcion: string): string | null {
  const d = descripcion.toUpperCase();
  if (/ARCHIVO FON[EÉ]TICO|EXAMEN FIGURATIVO/.test(d)) return null;
  if (/CONFIRMA EL ACTO/.test(d)) return "CONFIRMA_ACTO";
  if (/NEGATIVA/.test(d)) return "NEGATIVA";
  if (/ANTERIORIDAD/.test(d)) return "ANTERIORIDAD";
  if (/IMPEDIMENTO/.test(d)) return "IMPEDIMENTO";
  if (/PAGO/.test(d) && /REQUI|REQUER/.test(d)) return "REQ_PAGO";
  if (/OPOSICI|ALEGATO/.test(d)) return "ALEGATOS";
  if (/REQUISITO|REQUERIMIENTO|SUSPENS/.test(d)) return "REQUERIMIENTO";
  return null;
}

const esConcesion = (d: string) => /CONCESI[OÓ]N|T[IÍ]TULO DE REGISTRO|SE OTORGA/i.test(d);
const VENTANA_LIGA = 20 * DIA; // tolerancia para ligar una tarjeta del Excel con el oficio real

export type ResultadoExpediente = { nuevos: number; contestados: number; porRevisar: string[]; concedida?: boolean };

const INTERNO = /ARCHIVO FON[EÉ]TICO|EXAMEN FIGURATIVO/i;

/**
 * Última actualización del expediente: lo más reciente entre los oficios (lo que contestó el IMPI)
 * y las promociones / recursos (lo que presentó el despacho) de "Solicitud de registro" y "Recurso de revisión".
 */
export function ultimaActualizacion(r: ExpedienteMarcanet) {
  const items: { fecha: Date; texto: string; de: "IMPI" | "DESPACHO" }[] = [];
  for (const o of r.oficios) {
    if (INTERNO.test(o.descripcion)) continue;
    const f = o.fechaNotificacion ?? o.fechaOficio;
    if (f) items.push({ fecha: f, de: "IMPI", texto: `${o.descripcion}${o.fechaNotificacion ? "" : " (aún sin notificar)"}` });
  }
  for (const p of r.promociones) if (p.fechaPresentacion) items.push({ fecha: p.fechaPresentacion, de: "DESPACHO", texto: p.descripcion });
  for (const t of r.tramites) if (/RECURSO DE REVISI/i.test(t.descripcion) && t.fechaInicio) items.push({ fecha: t.fechaInicio, de: "DESPACHO", texto: "RECURSO DE REVISIÓN" });
  // Si hay empate de fecha, gana lo que contestó el IMPI
  return items.sort((a, b) => b.fecha.getTime() - a.fecha.getTime() || (a.de === "IMPI" ? -1 : 1))[0] ?? null;
}

async function guardarDatos(db: PrismaClient, exp: Expediente, r: ExpedienteMarcanet) {
  const antes = new Set((await db.oficioImpi.findMany({ where: { expedienteId: exp.id }, select: { numero: true } })).map((o) => o.numero));
  // Si MARCanet trae vacío algo que ya se tenía, la respuesta vino incompleta: no se toma como buena ni se guarda nada
  const [promosAntes, tramitesAntes] = await Promise.all([db.promocionImpi.count({ where: { expedienteId: exp.id } }), db.tramiteImpi.count({ where: { expedienteId: exp.id } })]);
  if ((antes.size && !r.oficios.length) || (promosAntes && !r.promociones.length) || (tramitesAntes && !r.tramites.length))
    throw new MarcanetError("MARCanet respondió incompleto (no trajo oficios, promociones o trámites que ya se conocían)");
  for (const t of r.tramites) {
    await db.tramiteImpi.upsert({
      where: { expedienteId_folio_anio: { expedienteId: exp.id, folio: t.folio, anio: t.anio } },
      update: { descripcion: t.descripcion, fechaInicio: t.fechaInicio, fechaConclusion: t.fechaConclusion },
      create: { expedienteId: exp.id, ...t },
    });
  }
  for (const o of r.oficios) {
    const data = { descripcion: o.descripcion, tramite: o.tramite, fechaOficio: o.fechaOficio, estadoNotificacion: o.estadoNotificacion || null, fechaNotificacion: o.fechaNotificacion };
    await db.oficioImpi.upsert({ where: { numero: o.numero }, update: data, create: { expedienteId: exp.id, numero: o.numero, ...data } });
  }
  for (const p of r.promociones) {
    await db.promocionImpi.upsert({
      where: { expedienteId_folio_anio: { expedienteId: exp.id, folio: p.folio, anio: p.anio } },
      update: { fechaPresentacion: p.fechaPresentacion, oficioRelacionado: p.oficioRelacionado, descripcion: p.descripcion, tramite: p.tramite },
      create: { expedienteId: exp.id, ...p },
    });
  }
  return { conocidos: antes, promosNuevas: r.promociones.length - promosAntes };
}

/** Cuándo se intentó consultar por última vez (haya salido bien o mal): con esto avanza la cola sin que un error la bloquee. */
export const ultimoIntento = (e: { marcanetSync: Date | null; marcanetIntento: Date | null }) =>
  e.marcanetIntento && (!e.marcanetSync || e.marcanetIntento > e.marcanetSync) ? e.marcanetIntento : e.marcanetSync;
/** ¿Falta intentarla desde `desde`? */
export const faltaRevisar = (e: { marcanetSync: Date | null; marcanetIntento: Date | null }, desde: Date) => { const i = ultimoIntento(e); return !i || i < desde; };

/**
 * La consulta de esta marca falló: no se toca ningún dato ni la fecha de la última consulta correcta. Queda anotado el intento y el
 * motivo. Si fue por falta de conexión no cuenta como intento: sigue primero en la cola.
 */
export async function anotarFalla(db: PrismaClient, expedienteId: string, mensaje: string, syncId?: string) {
  await db.$transaction([
    db.expediente.updateMany({ where: { id: expedienteId }, data: { marcanetError: mensaje, ...(!esFallaDeConexion(mensaje) && { marcanetIntento: new Date() }) } }),
    db.revisionMarca.create({ data: { expedienteId, syncId: syncId ?? null, ok: false, error: mensaje } }),
  ]).catch(() => {}); // (la marca se pudo borrar mientras se consultaba)
}

/** Consulta una marca y guarda todo lo que cambió, completo o nada (transacción). */
export async function sincronizarExpediente(db: PrismaClient, exp: Expediente, inhabiles: Inhabiles, hoy = new Date(), syncId?: string): Promise<ResultadoExpediente> {
  const r = await consultarMarcanet(exp.numeroExpediente!, { tipo: exp.tipo, registro: exp.numeroRegistro, denominacion: exp.denominacion });
  return guardarConsulta(db, exp.id, r, inhabiles, hoy, syncId);
}

/** Guarda una consulta correcta de MARCanet. Si algo falla a la mitad, no se guarda nada de esa marca. */
export async function guardarConsulta(db: PrismaClient, expedienteId: string, r: ExpedienteMarcanet, inhabiles: Inhabiles, hoy = new Date(), syncId?: string) {
  return db.$transaction(
    async (tx) => {
      // Se relee aquí: pudo cambiar (p. ej. el estatus manual) mientras se consultaba
      const exp = await tx.expediente.findUnique({ where: { id: expedienteId } });
      if (!exp) throw new MarcanetError("La marca ya no está en la app");
      if (exp.numeroExpediente !== r.numeroExpediente) throw new MarcanetError("El número de expediente cambió durante la consulta");
      const { res, cambios } = await aplicarConsulta(tx, exp, r, inhabiles, hoy);
      cambios.push(...(await confirmarPresentados(tx, exp.id)));
      if (cambios.length) await tx.revisionMarca.create({ data: { expedienteId: exp.id, syncId: syncId ?? null, ok: true, cambios: cambios.join(" · ") } });
      return res;
    },
    { timeout: 90_000, maxWait: 20_000 }
  );
}

async function aplicarConsulta(tx: Prisma.TransactionClient, exp: Expediente, r: ExpedienteMarcanet, inhabiles: Inhabiles, hoy: Date): Promise<{ res: ResultadoExpediente; cambios: string[] }> {
  const db = tx as unknown as PrismaClient; // mismas consultas, dentro de la transacción
  const cambios: string[] = [];
  const { conocidos, promosNuevas } = await guardarDatos(db, exp, r);
  const nuevosImpi = r.oficios.filter((o) => !conocidos.has(o.numero) && !INTERNO.test(o.descripcion));
  if (nuevosImpi.length) cambios.push(`${nuevosImpi.length} ${nuevosImpi.length === 1 ? "oficio nuevo" : "oficios nuevos"}: ${nuevosImpi.map((o) => o.descripcion.toLowerCase()).join(", ")}`);
  if (promosNuevas > 0) cambios.push(`${promosNuevas} ${promosNuevas === 1 ? "escrito presentado" : "escritos presentados"}`);

  /** Estatus que indica MARCanet. Si está fijado a mano no se cambia: se guarda la diferencia para que el usuario elija. */
  let etapa = exp.etapa;
  const proponer = async (nueva: string, porque: string, extra: Prisma.ExpedienteUpdateInput = {}) => {
    if (exp.etapaManual) {
      const igual = nueva === exp.etapa;
      await tx.expediente.update({ where: { id: exp.id }, data: igual ? { estatusImpi: null, estatusImpiEl: null } : { estatusImpi: nueva, ...(exp.estatusImpi !== nueva && { estatusImpiEl: new Date(), estatusImpiVisto: null }) } });
      if (!igual && exp.estatusImpi !== nueva) cambios.push(`MARCanet indica «${ETAPAS[nueva]}» y el estatus manual es «${ETAPAS[exp.etapa]}» (sin cambiar: decide tú)`);
      return;
    }
    if (nueva === etapa && !Object.keys(extra).length) return;
    await tx.expediente.update({ where: { id: exp.id }, data: { etapa: nueva, ...extra } });
    if (nueva !== etapa) {
      cambios.push(`Estatus: ${ETAPAS[etapa] ?? etapa} → ${ETAPAS[nueva]}`);
      await tx.evento.create({ data: { expedienteId: exp.id, fecha: new Date(), titulo: `Estatus: ${ETAPAS[etapa] ?? etapa} → ${ETAPAS[nueva]}`, detalle: porque, autor: "MARCanet" } });
      etapa = nueva;
    }
  };
  const res: ResultadoExpediente = { nuevos: 0, contestados: 0, porRevisar: [] };

  // Datos del expediente
  const ultima = ultimaActualizacion(r);
  const concedida = r.fechaConcesion || r.numeroRegistro || r.oficios.some((o) => esConcesion(o.descripcion) && o.fechaNotificacion);
  // "Se considera abandonado el trámite…" notificado (y sin concesión): la marca queda abandonada
  const abandonada = !concedida && r.oficios.some((o) => /ABANDONAD/i.test(o.descripcion) && o.fechaNotificacion);
  await db.expediente.update({
    where: { id: exp.id },
    data: {
      marcanetSync: new Date(),
      marcanetIntento: new Date(),
      marcanetError: null,
      ...(ultima && { ultimaActImpi: ultima.texto, ultimaActImpiFecha: ultima.fecha, ultimaActImpiDe: ultima.de }),
      ...(r.numeroRegistro && { numeroRegistro: r.numeroRegistro }),
      ...(r.fechaConcesion && { fechaConcesion: r.fechaConcesion }),
      // La vigencia es la de MARCanet, tal cual. Si una consulta no la trae, se conserva la que ya se tenía
      ...(r.fechaVigencia && { fechaVigencia: r.fechaVigencia }),
      ...(!exp.fechaPresentacion && r.fechaPresentacion && { fechaPresentacion: r.fechaPresentacion }),
    },
  });
  if (r.fechaVigencia && r.fechaVigencia.getTime() !== exp.fechaVigencia?.getTime()) cambios.push(`Vigencia: ${exp.fechaVigencia ? `${fmtFecha(exp.fechaVigencia)} → ` : ""}${fmtFecha(r.fechaVigencia)}`);
  if (concedida) await proponer("CONCEDIDA", [r.numeroRegistro && `Registro ${r.numeroRegistro}`, r.fechaConcesion && `concedida el ${fmtFecha(r.fechaConcesion)}`].filter(Boolean).join(" · ") || "MARCanet muestra la concesión");
  else if (abandonada) await proponer("ABANDONADA", "MARCanet notificó que se considera abandonado el trámite");

  // Recién concedida: queda en el historial y aparece en Notificaciones › Marcas concedidas (últimos 90 días)
  if (concedida && exp.etapa !== "CONCEDIDA" && exp.estatusImpi !== "CONCEDIDA") {
    res.concedida = true;
    const reg = r.numeroRegistro ?? exp.numeroRegistro;
    await db.evento.create({ data: { expedienteId: exp.id, fecha: r.fechaConcesion ?? new Date(), titulo: "El IMPI concedió la marca", detalle: [reg && `Registro ${reg}`, "Notificar al cliente y ofrecer el título de concesión"].filter(Boolean).join(" · "), autor: "MARCanet" } });
  }

  // Oficio nuevo: la marca pasa a "con oficio" o "negativa" (si el estatus está fijado a mano, solo se avisa la diferencia)
  const deOficio = (tipo: string, fNotif: Date, numero: string) =>
    proponer(tipo === "NEGATIVA" || tipo === "CONFIRMA_ACTO" ? "NEGATIVA" : "CON_OFICIO", `${TIPOS_OFICIO[tipo]} · oficio ${numero} notificado el ${fmtFecha(fNotif)}`, { ultimoEstatus: `${TIPOS_OFICIO[tipo]} notificado ${fNotif.toISOString().slice(0, 10)} (MARCanet)` });

  // Oficios notificados → tablero
  for (const o of r.oficios) {
    const tipo = tipoDesdeImpi(o.descripcion);
    if (!o.fechaNotificacion) {
      // Emitido pero sin notificar: si el Excel ya tenía la tarjeta, se liga y se marca que el plazo aún no corre
      if (!tipo || !o.fechaOficio) continue;
      const ya = await db.notificacion.findUnique({ where: { numeroOficio: o.numero } });
      const candidata = ya ?? (await db.notificacion.findMany({ where: { expedienteId: exp.id, tipo, numeroOficio: null } }))
        .find((c) => c.fechaNotificacion.getTime() >= o.fechaOficio!.getTime() - VENTANA_LIGA && c.fechaNotificacion.getTime() <= o.fechaOficio!.getTime() + 2 * VENTANA_LIGA);
      if (candidata) await db.notificacion.update({ where: { id: candidata.id }, data: { numeroOficio: o.numero, pendienteNotificar: true, notas: `IMPI: oficio ${o.numero} del ${o.fechaOficio.toISOString().slice(0, 10)}, aún sin notificar · ${o.estadoNotificacion}` } });
      continue;
    }
    if (!tipo) {
      if (!conocidos.has(o.numero) && !esConcesion(o.descripcion) && !/ABANDONAD/i.test(o.descripcion)) res.porRevisar.push(o.descripcion);
      continue;
    }
    const fNotif = o.fechaNotificacion;

    // ¿Ya se contestó ante el IMPI? (promoción ligada al oficio; en negativas, también un recurso de revisión posterior)
    const promo = r.promociones
      .filter((p) => p.oficioRelacionado === o.numero && p.fechaPresentacion)
      .sort((a, b) => a.fechaPresentacion!.getTime() - b.fechaPresentacion!.getTime())[0];
    const revision = tipo === "NEGATIVA" ? r.tramites.find((t) => /RECURSO DE REVISI/i.test(t.descripcion) && t.fechaInicio && t.fechaInicio >= fNotif) : undefined;
    const contestacion = promo
      ? { fecha: promo.fechaPresentacion!, detalle: `${promo.descripcion} (folio ${promo.folio}/${promo.anio})`, medio: null as string | null }
      : revision
        ? { fecha: revision.fechaInicio!, detalle: `Recurso de revisión (folio ${revision.folio}/${revision.anio})`, medio: "REVISION" }
        : null;

    // Tarjeta existente: ligada por número de oficio o, si viene del Excel, por tipo y fecha cercana
    let n = await db.notificacion.findUnique({ where: { numeroOficio: o.numero } });
    if (!n) {
      const candidatas = await db.notificacion.findMany({ where: { expedienteId: exp.id, tipo, numeroOficio: null } });
      n = candidatas
        .filter((c) => Math.abs(c.fechaNotificacion.getTime() - fNotif.getTime()) <= VENTANA_LIGA)
        .sort((a, b) => Math.abs(a.fechaNotificacion.getTime() - fNotif.getTime()) - Math.abs(b.fechaNotificacion.getTime() - fNotif.getTime()))[0] ?? null;
    }
    const plazos = plazosDeOficio(tipo, fNotif, inhabiles);

    if (n) {
      const cambios: Record<string, unknown> = { numeroOficio: o.numero, fechaNotificacion: fNotif, pendienteNotificar: false, ...(n.limiteManual ? {} : plazos) };
      if (contestacion && n.estado !== "CONTESTADA") {
        Object.assign(cambios, { estado: "CONTESTADA", fechaContestacion: contestacion.fecha, ...(contestacion.medio && { medioDefensa: contestacion.medio }) });
        res.contestados++;
        await db.evento.create({ data: { expedienteId: exp.id, fecha: contestacion.fecha, titulo: `IMPI registra la contestación de ${TIPOS_OFICIO[tipo].toLowerCase()}`, detalle: contestacion.detalle, autor: "MARCanet" } });
      }
      await db.notificacion.update({ where: { id: n.id }, data: cambios });
      if (contestacion) {
        // La venta de esa contestación (aunque no estuviera ligada) también queda como trabajada (mismo estatus en toda la app)
        const venta = (await db.servicio.findUnique({ where: { notificacionId: n.id } })) ?? (await cobroDeOficio(db, n));
        if (venta) await db.servicio.update({ where: { id: venta.id }, data: { notificacionId: n.id, ...(["PENDIENTE", "PRESENTAR", "PAGAR_SISTEMA"].includes(venta.estadoTrabajo ?? "PENDIENTE") && { estadoTrabajo: "HECHO" }) } });
      }
      continue;
    }

    // Oficio que la app no tenía. Si la contestación de la marca ya se vendió, se da por hecho que es de este oficio.
    if (contestacion) {
      if (diasRestantes(contestacion.fecha, hoy) < -60) continue; // historia vieja: no hace falta tarjeta
      // Venta hecha antes de presentar la contestación: es la de este oficio
      const venta = await cobroDeOficio(db, { expedienteId: exp.id, fechaNotificacion: fNotif }).then((v) => (v && (v.fechaContratacion ?? v.creado).getTime() <= contestacion.fecha.getTime() + 3 * DIA ? v : null));
      const nueva = await db.notificacion.create({
        data: {
          expedienteId: exp.id, tipo, fechaNotificacion: fNotif, ...plazos, numeroOficio: o.numero, fuente: "MARCANET",
          estado: "CONTESTADA", fechaContestacion: contestacion.fecha, medioDefensa: contestacion.medio,
          notas: `MARCanet: ${o.descripcion} · oficio ${o.numero} · ${contestacion.detalle}`,
        },
      });
      if (venta) await db.servicio.update({ where: { id: venta.id }, data: { notificacionId: nueva.id, ...(["PENDIENTE", "PRESENTAR", "PAGAR_SISTEMA"].includes(venta.estadoTrabajo ?? "PENDIENTE") && { estadoTrabajo: "HECHO" }) } });
      continue;
    }
    if (diasRestantes(plazos.fechaLimite, hoy) < -15) continue; // vencido hace tiempo y sin contestación: no se crea tarjeta
    const venta = await cobroDeOficio(db, { expedienteId: exp.id, fechaNotificacion: fNotif });
    // El cliente ya no quiere continuar: se registra el oficio, pero no entra al tablero
    if (exp.desistio) {
      await db.notificacion.create({
        data: {
          expedienteId: exp.id, tipo, fechaNotificacion: fNotif, ...plazos, numeroOficio: o.numero, fuente: "MARCANET", estado: "CERRADA",
          notas: `MARCanet: ${o.descripcion} · oficio ${o.numero} · el cliente ya no quiere continuar`,
        },
      });
      await db.evento.create({ data: { expedienteId: exp.id, fecha: fNotif, titulo: `MARCanet: ${TIPOS_OFICIO[tipo]} (no se atiende: el cliente ya no quiere continuar)`, detalle: `${o.descripcion} · oficio ${o.numero}`, autor: "MARCanet" } });
      continue;
    }
    const creada = await db.notificacion.create({
      data: {
        expedienteId: exp.id, tipo, fechaNotificacion: fNotif, ...plazos, numeroOficio: o.numero, fuente: "MARCANET",
        notas: `MARCanet: ${o.descripcion} · oficio ${o.numero} del ${o.fechaOficio?.toISOString().slice(0, 10) ?? "s/f"} · ${o.estadoNotificacion}`,
        ...(venta && pasoPorVenta(venta)),
      },
    });
    if (venta) {
      // Ya vendida: entra directo como avisada / pagada, sin volver a pedir "ya avisé" ni "ya pagó"
      await db.servicio.update({ where: { id: venta.id }, data: { notificacionId: creada.id } });
      await deOficio(tipo, fNotif, o.numero);
      await db.evento.create({ data: { expedienteId: exp.id, fecha: fNotif, titulo: `Oficio en MARCanet (${TIPOS_OFICIO[tipo]}) ligado a la contestación ya vendida`, detalle: `${o.descripcion} · oficio ${o.numero} · venta del ${(venta.fechaContratacion ?? venta.creado).toISOString().slice(0, 10)} · ${textoPlazo({ tipo, fechaNotificacion: fNotif, ...plazos })}`, autor: "MARCanet" } });
      continue;
    }
    await deOficio(tipo, fNotif, o.numero);
    await db.evento.create({ data: { expedienteId: exp.id, fecha: fNotif, titulo: `Nuevo oficio detectado en MARCanet: ${TIPOS_OFICIO[tipo]}`, detalle: `${o.descripcion} · oficio ${o.numero} · ${textoPlazo({ tipo, fechaNotificacion: fNotif, ...plazos })}`, autor: "MARCanet" } });
    res.nuevos++;
  }
  return { res, cambios };
}

/**
 * Expedientes a consultar, en orden de prioridad:
 * 1) con oficios en curso, 2) en trámite / con oficio / en juicio / negativas recientes (los que llevan más tiempo sin revisar primero),
 * 3) el resto por turnos. La corrida se corta por tiempo, así que lo prioritario siempre entra.
 */
export async function expedientesParaHoy(db: PrismaClient, rotacion = 150) {
  const porIntento = (a: Expediente, b: Expediente) => (ultimoIntento(a)?.getTime() ?? 0) - (ultimoIntento(b)?.getTime() ?? 0);
  const hace2Anios = new Date(Date.now() - 730 * DIA);
  const conNumero = { numeroExpediente: { not: null }, tipo: { in: TIPOS_SIGNO } }; // patentes y diseños no están en MARCanet
  const enCurso = await db.expediente.findMany({
    where: { ...conNumero, notificaciones: { some: { estado: { in: ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"] } } } },
  });
  enCurso.sort(porIntento);
  const idsEnCurso = new Set(enCurso.map((e) => e.id));
  const activos = [
    ...enCurso,
    ...(
      await db.expediente.findMany({
        where: {
          ...conNumero,
          OR: [
            { etapa: { in: ["EN_TRAMITE", "CON_OFICIO", "EN_JUICIO"] } },
            { etapa: "NEGATIVA", OR: [{ fechaPresentacion: { gte: hace2Anios } }, { fechaPresentacion: null }] },
          ],
        },
      })
    ).filter((e) => !idsEnCurso.has(e.id)).sort(porIntento),
  ];
  const ids = new Set(activos.map((e) => e.id));
  const resto = (
    await db.expediente.findMany({ where: conNumero })
  )
    .filter((e) => !ids.has(e.id))
    .sort(porIntento)
    .slice(0, rotacion);
  return [...activos, ...resto].filter((e) => /^\d{5,8}$/.test(e.numeroExpediente ?? ""));
}

const ESPERA_CUOTA_MS = 11 * 60 * 1000; // MARCanet pide esperar 10 minutos

/** MARCanet no respondió (servidor caído o sin conexión): la marca no cuenta como revisada, queda pendiente. */
export const esFallaDeConexion = (msg: string) => /fetch failed|timed? ?out|ECONN|ENOTFOUND|EAI_AGAIN|aborted|socket|network/i.test(msg);

/** Corre la sincronización y deja registro en SyncMarcanet. `horasMax` corta la corrida (la nocturna dura de 1 a 6 a.m. aprox.). */
export async function sincronizarMarcanet(opciones: { modo: string; expedientes?: Expediente[]; db?: PrismaClient; horasMax?: number; barrido?: Date; alAvanzar?: (i: number, total: number) => void }) {
  const limite = Date.now() + (opciones.horasMax ?? 5) * 3600 * 1000;
  const db = opciones.db ?? dbDefault;
  // Corrida en curso (las de GitHub duran máx. 5.5 h; una que lleva más de 6 h se da por terminada)
  const enCurso = await db.syncMarcanet.findFirst({ where: { fin: null, inicio: { gte: new Date(Date.now() - 6 * 3600 * 1000) } } });
  if (enCurso && opciones.modo !== "EXPEDIENTE") throw new MarcanetError("Ya hay una actualización con MARCanet en curso");

  const lista = opciones.expedientes ?? (await expedientesParaHoy(db));
  const inhabiles = await cargarInhabiles(db);
  const sync = await db.syncMarcanet.create({ data: { modo: opciones.modo, total: lista.length, barrido: opciones.barrido ?? null } });
  const porRevisar = new Set<string>();
  let consecutivos = 0;
  const t = { consultados: 0, errores: 0, nuevos: 0, contestados: 0, total: lista.length };
  let mensaje: string | null = null;

  let esperas = 0;
  for (let i = 0; i < lista.length; i++) {
    const exp = lista[i];
    if (Date.now() > limite) {
      mensaje = `Se alcanzó el tiempo máximo; ${lista.length - i} expedientes quedan para la próxima corrida`;
      break;
    }
    // El administrador detuvo la búsqueda completa con el tache, o pidió revisar ya los oficios en curso (se atiende y luego sigue)
    if (opciones.modo === "BARRIDO" && i % 5 === 0 && i > 0) {
      const c = await db.configuracion.findUnique({ where: { id: "main" }, select: { barridoPausa: true, solicitudActivos: true, solicitudMarcas: true } });
      if (c?.barridoPausa) {
        mensaje = `Detenida por el administrador; ${lista.length - i} marcas quedan pendientes`;
        break;
      }
      if (c?.solicitudActivos || c?.solicitudMarcas || (await db.auditoria.count({ where: { estado: "PENDIENTE" } }))) {
        mensaje = `Pausa para atender lo que se pidió desde la app (oficios en curso, marcas o auditoría); sigue en el siguiente bloque (${lista.length - i} pendientes)`;
        break;
      }
    }
    try {
      const r = await sincronizarExpediente(db, exp, inhabiles, new Date(), sync.id);
      t.consultados++;
      t.nuevos += r.nuevos;
      t.contestados += r.contestados;
      r.porRevisar.forEach((d) => porRevisar.add(d));
      consecutivos = 0;
    } catch (e) {
      // Cuota de MARCanet: se respeta esperando lo que pide y se reintenta el mismo expediente
      if (e instanceof MarcanetCuotaError) {
        if (opciones.modo === "EXPEDIENTE" || Date.now() + ESPERA_CUOTA_MS > limite) {
          mensaje = e.message;
          break;
        }
        esperas++;
        await db.syncMarcanet.update({ where: { id: sync.id }, data: { ...t, mensaje: `Esperando cuota de MARCanet (${esperas})…` } });
        await new Promise((r) => setTimeout(r, ESPERA_CUOTA_MS));
        i--;
        continue;
      }
      t.errores++;
      consecutivos++;
      const msg = e instanceof Error ? e.message : String(e);
      // La fecha de la última consulta correcta no se mueve. Sin conexión, además, sigue pendiente en la cola
      await anotarFalla(db, exp.id, msg, sync.id);
      if (/captcha/i.test(msg) || consecutivos >= 10) {
        mensaje = `Se detuvo: ${msg}${consecutivos >= 10 ? " (10 errores seguidos; MARCanet podría estar caído)" : ""}`;
        break;
      }
    }
    if (i % 10 === 9) await db.syncMarcanet.update({ where: { id: sync.id }, data: t });
    t.total = lista.length;
    opciones.alAvanzar?.(i + 1, lista.length);
  }
  if (esperas) mensaje = [mensaje, `Se esperó ${esperas} vez/veces por la cuota de MARCanet`].filter(Boolean).join(" — ");
  if (porRevisar.size) mensaje = [mensaje, `Oficios nuevos sin clasificar: ${[...porRevisar].join(" · ")}`].filter(Boolean).join(" — ");
  return db.syncMarcanet.update({ where: { id: sync.id }, data: { ...t, fin: new Date(), mensaje } });
}
