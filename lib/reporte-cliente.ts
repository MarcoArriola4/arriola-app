// Reporte rápido de un cliente (estatus de sus marcas explicado para el cliente). Lo usan la pantalla y el Word.
import { consultaCorrecta } from "./pendientes";
import type { PrismaClient } from "@prisma/client";
import { ACTIVAS } from "./consultas";
import { TIPOS_OFICIO, esSigno, fmtFecha, normalizarNombre } from "./catalogos";
import { cargarInhabiles } from "./inhabiles";
import { diasRestantes, esperandoImpi, fechaLimiteDDU, siguientePlazo } from "./plazos";
import { FALTA_VIGENCIA } from "./cumplimiento";
import { ESTATUS, estatusDe, textoEstatus, type IdEstatus } from "./estatus";

export const claveTitular = (t: string) => normalizarNombre(t).replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();

export async function datosReporteCliente(db: PrismaClient, id: string, titular?: string) {
  const c = await db.cliente.findUnique({
    where: { id },
    include: {
      expedientes: {
        include: {
          notificaciones: { where: { estado: { in: [...ACTIVAS, "NO_PAGO"] } }, orderBy: { fechaNotificacion: "desc" } },
          oficiosImpi: { orderBy: { fechaOficio: "desc" }, take: 1 },
          tramitesImpi: { select: { descripcion: true, fechaInicio: true, fechaConclusion: true } },
          servicios: { select: { tipo: true, estadoTrabajo: true } },
        },
      },
    },
  });
  if (!c) return null;
  const inhabiles = await cargarInhabiles(db);
  const hoy = new Date();

  // Agrupadas por titular, ordenadas por titular y luego por marca
  const todas = c.expedientes.map((e) => ({ ...e, tit: (e.titular ?? c.nombre).replace(/\s+/g, " ").trim() }));
  const titulares = [...new Map(todas.map((e) => [claveTitular(e.tit), e.tit])).entries()].sort((a, b) => a[1].localeCompare(b[1], "es"));
  const elegidas = titular ? todas.filter((e) => claveTitular(e.tit) === titular) : todas;
  const estatus = (e: (typeof elegidas)[number]) => estatusDe(e, hoy);

  const marca = (e: (typeof elegidas)[number]) => {
    const signo = esSigno(e.tipo);
    const ddu = signo && e.fechaConcesion ? fechaLimiteDDU(e.fechaConcesion, inhabiles) : null;
    const renov = signo ? e.fechaVigencia : null;
    const oficio = e.notificaciones.find((n) => ACTIVAS.includes(n.estado));
    const proximos: string[] = [];
    const est = estatus(e);
    const caduca = est.id === "CADUCADA";
    if (caduca) proximos.push(`${est.matiz}. ${est.detalle}. Ya no está vigente.`);
    else if (e.desistio) proximos.push("Sin seguimiento (el titular decidió no continuar)");
    else if (oficio) {
      if (esperandoImpi(oficio)) proximos.push(`${TIPOS_OFICIO[oficio.tipo]}: en espera de la resolución del IMPI`);
      else if (oficio.pendienteNotificar) proximos.push(`${TIPOS_OFICIO[oficio.tipo]}: emitido, pendiente de notificación`);
      else {
        const p = siguientePlazo(oficio);
        proximos.push(`${TIPOS_OFICIO[oficio.tipo]}: responder a más tardar el ${fmtFecha(p.fecha)}${p.etiqueta ? ` (${p.etiqueta.toLowerCase()})` : ""}`);
      }
    }
    if (!caduca && ddu && diasRestantes(ddu, hoy) >= -30 && diasRestantes(ddu, hoy) <= 365) proximos.push(`Declaración de uso: a más tardar el ${fmtFecha(ddu)}`);
    if (!caduca && renov && diasRestantes(renov, hoy) <= 365 && diasRestantes(renov, hoy) >= -180) proximos.push(`Renovación: vence el ${fmtFecha(renov)}`);
    if (est.faltaVigencia) proximos.push(FALTA_VIGENCIA);
    if (!proximos.length && renov && est.id === "REGISTRADA") proximos.push(`Vigente hasta el ${fmtFecha(renov)}`);
    const ultimo = e.ultimaActImpi && e.ultimaActImpiFecha ? `${fmtFecha(e.ultimaActImpiFecha)} · ${e.ultimaActImpi}` : e.oficiosImpi[0] ? `${fmtFecha(e.oficiosImpi[0].fechaOficio)} · ${e.oficiosImpi[0].descripcion}` : null;
    return {
      id: e.id, denominacion: e.denominacion, tipo: e.tipo, numeroExpediente: e.numeroExpediente, numeroRegistro: e.numeroRegistro,
      fechaPresentacion: e.fechaPresentacion, fechaConcesion: e.fechaConcesion, marcanetSync: consultaCorrecta(e),
      estatus: { id: est.id, txt: est.id === "CADUCADA" ? est.txt : textoEstatus(est), cls: ESTATUS[est.id].cls }, ultimo, proximos,
    };
  };

  const grupos = titulares
    .filter(([k]) => !titular || k === titular)
    .map(([k, nombre]) => ({ nombre, marcas: elegidas.filter((e) => claveTitular(e.tit) === k).sort((a, b) => a.denominacion.localeCompare(b.denominacion, "es")).map(marca) }))
    .filter((g) => g.marcas.length);

  const cuenta = (ids: IdEstatus[]) => elegidas.filter((e) => ids.includes(estatus(e).id)).length;
  const resumen = [
    { t: "Marcas", n: elegidas.length },
    { t: "Registradas", n: cuenta(["REGISTRADA"]) },
    { t: "En trámite", n: cuenta(["POR_PRESENTAR", "EN_TRAMITE", "CON_OFICIO"]) },
    { t: "Negativa / juicio", n: cuenta(["NEGATIVA", "EN_RECURSO"]) },
    ...(cuenta(["CADUCADA"]) ? [{ t: "Caducadas o vencidas", n: cuenta(["CADUCADA"]) }] : []),
    ...(cuenta(["ABANDONADA"]) ? [{ t: "Abandonadas", n: cuenta(["ABANDONADA"]) }] : []),
  ];
  const sincronizadas = elegidas.map((e) => consultaCorrecta(e)).filter(Boolean) as Date[];
  return {
    cliente: { id: c.id, nombre: c.nombre },
    hoy,
    titulares: titulares.map(([k, n]) => ({ clave: k, nombre: n })),
    titularNombre: titular ? grupos[0]?.nombre ?? null : null,
    ids: elegidas.filter((e) => e.numeroExpediente && esSigno(e.tipo)).map((e) => e.id),
    resumen,
    grupos,
    /** la consulta a MARCanet más antigua y la más reciente de estas marcas */
    consultaMasVieja: sincronizadas.length ? new Date(Math.min(...sincronizadas.map((d) => d.getTime()))) : null,
    consultaMasNueva: sincronizadas.length ? new Date(Math.max(...sincronizadas.map((d) => d.getTime()))) : null,
  };
}

export type DatosReporteCliente = NonNullable<Awaited<ReturnType<typeof datosReporteCliente>>>;
