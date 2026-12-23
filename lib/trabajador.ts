// Trabajo en segundo plano dentro de la app (Vercel): auditorías, revisión semanal de contestaciones vendidas, marcas pedidas
// y la búsqueda completa. Cada corrida trabaja ~4 min y, si queda trabajo, se vuelve a llamar sola.
// Así no depende de que GitHub corra a tiempo (GitHub queda como respaldo).
import type { PrismaClient } from "@prisma/client";
import { cargarInhabiles } from "./inhabiles";
import { DIA } from "./plazos";
import { avanzarAuditoria } from "./marcanet/auditoria";
import { MarcanetCuotaError } from "./marcanet/consulta";
import { expedientesDelBarrido, marcasRevisionSemanal } from "./marcanet/seleccion";
import { anotarFalla, esFallaDeConexion, faltaRevisar, sincronizarExpediente } from "./marcanet/sincronizar";
import { expedientesPorVerificar } from "./pendientes";
import { TIPOS_SIGNO } from "./catalogos";

export const PRESUPUESTO_MS = 200 * 1000; // la función dura máx. 300 s: se deja margen
const CANDADO_MS = 6 * 60 * 1000;
const ESPERA_CUOTA_MS = 11 * 60 * 1000;
/** Si MARCanet no responde (servidor del IMPI caído), se espera esto y se reintenta solo, sin perder lo avanzado. */
const ESPERA_CAIDA_MS = 15 * 60 * 1000;
/** La revisión de contestaciones vendidas sin presentar corre cada 7 días (el cron diario entra a la misma hora: margen de 6 h). */
const CADA_REVISION_SEMANAL_MS = 7 * DIA - 6 * 3600 * 1000;

/** Toma el candado (solo una corrida a la vez). false = ya hay otra trabajando. */
export async function tomarCandado(db: PrismaClient) {
  const ahora = new Date();
  const r = await db.configuracion.updateMany({
    where: { id: "main", OR: [{ trabajadorHasta: null }, { trabajadorHasta: { lt: ahora } }] },
    data: { trabajadorHasta: new Date(ahora.getTime() + CANDADO_MS) },
  });
  return r.count === 1;
}
export const soltarCandado = (db: PrismaClient) => db.configuracion.update({ where: { id: "main" }, data: { trabajadorHasta: null } });

/** ¿Hay algo que hacer? */
export async function hayTrabajo(db: PrismaClient) {
  const cfg = await db.configuracion.findUnique({ where: { id: "main" } });
  if (!cfg) return false;
  if (await db.auditoria.count({ where: { estado: { in: ["PENDIENTE", "BUSCANDO"] } } })) return true;
  if ((await marcasSinVigencia(db)).length) return true;
  return !!(cfg.solicitudActivos || cfg.solicitudPendientes || cfg.solicitudMarcas || cfg.solicitudBusqueda || (cfg.barridoInicio && !cfg.barridoTermino && !cfg.barridoPausa));
}

/**
 * Programa lo automático (lo llama el cron diario de Vercel): empieza la búsqueda completa cuando toca (cada 7 días)
 * y pide la revisión semanal de las contestaciones vendidas que aún no se presentan.
 */
export async function programarAutomatico(db: PrismaClient) {
  const cfg = await db.configuracion.upsert({ where: { id: "main" }, update: {}, create: { id: "main" } });
  const ahora = new Date();
  const data: Record<string, unknown> = {};
  const enBarrido = cfg.barridoInicio && !cfg.barridoTermino;
  if (!enBarrido && !cfg.barridoPausa && (!cfg.barridoTermino || ahora.getTime() - cfg.barridoTermino.getTime() >= cfg.diasEntreBarridos * DIA)) {
    Object.assign(data, { barridoInicio: ahora, barridoTermino: null, barridoTotal: false });
  }
  if (!cfg.ultimaRevisionActivos || ahora.getTime() - cfg.ultimaRevisionActivos.getTime() > CADA_REVISION_SEMANAL_MS) data.solicitudActivos = ahora;
  data.solicitudPendientes = ahora; // cada día se verifica en MARCanet lo contratado que falta presentar
  if (Object.keys(data).length) await db.configuracion.update({ where: { id: "main" }, data });
}

/** Revisa una lista de marcas en MARCanet hasta el límite de tiempo y deja registro. Devuelve cuántas faltan. */
async function revisarMarcas(db: PrismaClient, modo: string, pendientes: Awaited<ReturnType<typeof db.expediente.findMany>>, limite: number, barrido?: Date) {
  const inhabiles = await cargarInhabiles(db);
  const sync = await db.syncMarcanet.create({ data: { modo, total: pendientes.length, barrido: barrido ?? null } });
  const t = { consultados: 0, errores: 0, nuevos: 0, contestados: 0 };
  let mensaje: string | null = null;
  let i = 0;
  let sinConexion = 0;
  try {
    for (; i < pendientes.length && Date.now() < limite; i++) {
      const exp = pendientes[i];
      try {
        const r = await sincronizarExpediente(db, exp, inhabiles, new Date(), sync.id);
        t.consultados++;
        t.nuevos += r.nuevos;
        t.contestados += r.contestados;
        sinConexion = 0;
      } catch (e) {
        if (e instanceof MarcanetCuotaError) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        t.errores++;
        await anotarFalla(db, exp.id, msg, sync.id);
        if (esFallaDeConexion(msg)) {
          // No cuenta como revisada (queda pendiente). Si MARCanet sigue sin responder, se pausa y se reintenta solo
          if (++sinConexion >= 3) {
            await db.configuracion.update({ where: { id: "main" }, data: { esperaCuotaHasta: new Date(Date.now() + ESPERA_CAIDA_MS) } });
            mensaje = "MARCanet (IMPI) no responde; se reintenta sola en 15 min sin perder lo avanzado";
            break;
          }
          continue;
        }
        sinConexion = 0;
      }
    }
  } catch (e) {
    if (!(e instanceof MarcanetCuotaError)) throw e;
    await db.configuracion.update({ where: { id: "main" }, data: { esperaCuotaHasta: new Date(Date.now() + ESPERA_CUOTA_MS) } });
    mensaje = "Pausa obligatoria de MARCanet (10 min); continúa sola";
  } finally {
    await db.syncMarcanet.update({ where: { id: sync.id }, data: { ...t, total: pendientes.length, fin: new Date(), mensaje: mensaje ?? (i < pendientes.length ? `Tramo de la app: ${pendientes.length - i} siguen en el próximo tramo` : null) } });
  }
  return pendientes.length - i;
}

/** Cuántas registradas sin vigencia se consultan por día (para no gastar la cuota de MARCanet de golpe). */
export const VIGENCIAS_POR_DIA = 150;

/** Registradas a las que les falta la vigencia y que aún no se consultan desde que la app la guarda (hasta el tope del día). */
export async function marcasSinVigencia(db: PrismaClient, hoy = new Date()) {
  const inicioDia = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const hechas = await db.syncMarcanet.aggregate({ where: { modo: "VIGENCIA", inicio: { gte: inicioDia } }, _sum: { consultados: true, errores: true } });
  const cupo = VIGENCIAS_POR_DIA - (hechas._sum.consultados ?? 0) - (hechas._sum.errores ?? 0);
  if (cupo <= 0) return [];
  const lista = await db.expediente.findMany({
    where: { tipo: { in: TIPOS_SIGNO }, etapa: "CONCEDIDA", desistio: null, fechaVigencia: null, marcanetIntento: null, numeroExpediente: { not: null } },
    orderBy: { fechaConcesion: { sort: "asc", nulls: "last" } }, // las más antiguas primero: son las que antes vencen
  });
  return lista.filter((e) => valido(e.numeroExpediente)).slice(0, cupo);
}

const valido = (n: string | null) => /^\d{5,8}$/.test(n ?? "");

/** Una corrida: trabaja hasta `limite` en orden de prioridad. Devuelve true si queda trabajo. */
export async function trabajar(db: PrismaClient, limite = Date.now() + PRESUPUESTO_MS): Promise<boolean> {
  let cfg = await db.configuracion.findUniqueOrThrow({ where: { id: "main" } });
  // MARCanet pidió esperar: no se consulta hasta que pase (la cadena sigue viva)
  if (cfg.esperaCuotaHasta && cfg.esperaCuotaHasta > new Date()) return true;

  try {
    // 1) Auditorías
    for (const a of await db.auditoria.findMany({ where: { estado: { in: ["PENDIENTE", "BUSCANDO"] } }, orderBy: { creado: "asc" } })) {
      if (Date.now() > limite) return true;
      try {
        if (!(await avanzarAuditoria(db, a.id, limite))) return true;
      } catch (e) {
        if (e instanceof MarcanetCuotaError) throw e;
        await db.auditoria.updateMany({ where: { id: a.id, estado: { in: ["PENDIENTE", "BUSCANDO"] } }, data: { estado: "ERROR", avance: e instanceof Error ? e.message : "Error" } });
      }
    }

    // 2) Revisión semanal (o pedida con el botón): contestaciones vendidas hace más de 15 días (últimos 3 meses) que aún
    //    no se presentan; las que no se han revisado desde que se pidió
    if (cfg.solicitudActivos) {
      const desde = cfg.solicitudActivos;
      const pendientes = (await marcasRevisionSemanal(db)).filter((e) => faltaRevisar(e, desde));
      const faltan = pendientes.length ? await revisarMarcas(db, "ACTIVOS", pendientes, limite) : 0;
      if (faltan > 0) return true;
      await db.configuracion.update({ where: { id: "main" }, data: { solicitudActivos: null, ultimaRevisionActivos: new Date() } });
    }

    // 3) Marcas puntuales (reporte de un cliente)
    if (cfg.solicitudMarcas) {
      const desde = cfg.solicitudMarcasEn ?? new Date(0);
      const ids = cfg.solicitudMarcas.split(",").filter(Boolean);
      const pendientes = (await db.expediente.findMany({ where: { id: { in: ids } } })).filter((e) => valido(e.numeroExpediente) && faltaRevisar(e, desde));
      const faltan = pendientes.length ? await revisarMarcas(db, "MARCAS", pendientes, limite) : 0;
      if (faltan > 0) return true;
      await db.configuracion.update({ where: { id: "main" }, data: { solicitudMarcas: null, solicitudMarcasEn: null } });
    }

    // 3b) Pendientes por presentar: todos los días se verifica en MARCanet si ya aparece la presentación
    if (cfg.solicitudPendientes) {
      const desde = cfg.solicitudPendientes;
      const pendientes = (await expedientesPorVerificar(db, await cargarInhabiles(db))).filter((e) => faltaRevisar(e, desde));
      const faltan = pendientes.length ? await revisarMarcas(db, "PENDIENTES", pendientes, limite) : 0;
      if (faltan > 0) return true;
      await db.configuracion.update({ where: { id: "main" }, data: { solicitudPendientes: null, ultimaRevisionPendientes: new Date() } });
    }

    // 4) Búsqueda completa: pedida con el botón o en curso
    cfg = await db.configuracion.findUniqueOrThrow({ where: { id: "main" } });
    if (cfg.solicitudBusqueda) {
      const ahora = new Date();
      const enCurso = cfg.barridoInicio && !cfg.barridoTermino;
      const data: Record<string, unknown> = { solicitudBusqueda: null };
      if (enCurso && cfg.barridoPausa) Object.assign(data, ahora.getTime() - cfg.barridoPausa.getTime() < 30 * 3600 * 1000 ? { barridoPausa: null } : { barridoPausa: null, barridoInicio: ahora });
      else if (!enCurso) Object.assign(data, { barridoInicio: ahora, barridoTermino: null, barridoPausa: null });
      cfg = await db.configuracion.update({ where: { id: "main" }, data });
    }
    if (cfg.barridoInicio && !cfg.barridoTermino && !cfg.barridoPausa) {
      const inicio = cfg.barridoInicio;
      const pendientes = (await expedientesDelBarrido(db, new Date(), cfg.barridoTotal)).lista.filter((e) => faltaRevisar(e, inicio));
      const faltan = pendientes.length ? await revisarMarcas(db, "BARRIDO", pendientes, limite, inicio) : 0;
      if (faltan >= 10) return true;
      const fin = new Date();
      await db.configuracion.update({ where: { id: "main" }, data: { barridoTermino: fin, barridoTotal: false, ...(cfg.barridoTotal ? { ultimaActualizacionTotal: fin } : { ultimaActualizacionActivas: fin }) } });
      const ultimo = await db.syncMarcanet.findFirst({ where: { modo: "BARRIDO", barrido: inicio }, orderBy: { inicio: "desc" } });
      if (ultimo) await db.syncMarcanet.update({ where: { id: ultimo.id }, data: { mensaje: `Búsqueda completa TERMINADA · ${faltan} sin revisar` } });
    }

    // 5) Llenar poco a poco la «Fecha de vigencia» de las registradas que aún no la tienen (unas cuantas al día)
    const sinVigencia = await marcasSinVigencia(db);
    if (sinVigencia.length) return (await revisarMarcas(db, "VIGENCIA", sinVigencia, limite)) > 0;
    return false;
  } catch (e) {
    if (e instanceof MarcanetCuotaError) {
      await db.configuracion.update({ where: { id: "main" }, data: { esperaCuotaHasta: new Date(Date.now() + ESPERA_CUOTA_MS) } });
      return true;
    }
    throw e;
  }
}
