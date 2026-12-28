"use server";
// Pendientes por presentar, estatus manual contra MARCanet, papelera, centro de actualizaciones y marcas no contratadas.
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requerirAdmin, requerirPermiso, requerirSesion } from "@/lib/auth";
import { BANCOS, ETAPAS, TIPOS_SERVICIO } from "@/lib/catalogos";
import { cambiarEstadoTrabajo, solicitarRevisionMarcas } from "@/app/actions";
import { despertarTrabajador } from "@/lib/despertar";
import { eliminar, restaurar, textoResumen } from "@/lib/papelera";
import { ABIERTOS, numeroValido } from "@/lib/pendientes";
import { SEGUIMIENTOS, actualizarNoContratada, contratar, registrarNoContratadas, vincular, vincularPorNumero } from "@/lib/no-contratadas";
import { intentar, type Resultado } from "@/lib/vendedoras";

const refrescar = () => revalidatePath("/", "layout");
const evento = (expedienteId: string, titulo: string, autor: string, detalle?: string | null) => db.evento.create({ data: { expedienteId, fecha: new Date(), titulo, detalle: detalle ?? null, autor } });

// ───────────── Pendientes por presentar ─────────────

/** "Ya lo presenté": queda «Sin confirmar en IMPI» y se sigue revisando hasta que MARCanet lo muestre. */
export async function yaLoPresente(servicioId: string, numero?: string | null): Promise<Resultado> {
  let conNumero = false;
  return intentar(async () => {
    const s = await requerirPermiso("contrataciones");
    const serv = await db.servicio.findUniqueOrThrow({ where: { id: servicioId }, include: { expediente: { select: { id: true, numeroExpediente: true, etapa: true, etapaManual: true } } } });
    const n = (numero ?? "").replace(/\s/g, "") || null;
    if (serv.tipo === "REGISTRO" && n && n !== serv.expediente.numeroExpediente) {
      if (!numeroValido(n)) throw new Error("El número de expediente lleva solo números (de 5 a 8)");
      const otra = await db.expediente.findUnique({ where: { numeroExpediente: n }, select: { denominacion: true } });
      if (otra) throw new Error(`Ese expediente ya lo tiene la marca «${otra.denominacion}». Si son la misma, únelas desde «Editar datos».`);
      // Cambiar un número que ya se tenía se hace en la ficha: ahí se aparta lo del expediente anterior
      if (serv.expediente.numeroExpediente) throw new Error(`Esta marca ya tiene el expediente ${serv.expediente.numeroExpediente}. Para cambiarlo usa «Editar datos del expediente» en su ficha.`);
      const pasa = !serv.expediente.etapaManual && serv.expediente.etapa === "POR_PRESENTAR";
      await db.expediente.update({ where: { id: serv.expediente.id }, data: { numeroExpediente: n, ...(pasa && { etapa: "EN_TRAMITE" }) } });
      await vincularPorNumero(db, n, serv.expediente.id, s.nombre);
      await evento(serv.expediente.id, "Se capturó el número de expediente", s.nombre, n);
    }
    // (volver a decirlo cuando ya estaba «trabajado» desde antes de este control también lo deja en seguimiento)
    if (serv.estadoTrabajo !== "HECHO") await cambiarEstadoTrabajo(servicioId, "HECHO");
    else await db.servicio.update({ where: { id: servicioId }, data: { presentadoEl: new Date(), presentadoPor: s.nombre } });
    const num = n ?? serv.expediente.numeroExpediente;
    conNumero = numeroValido(num);
    if (conNumero) await solicitarRevisionMarcas([serv.expediente.id]);
    refrescar();
  }, () => (conNumero ? "Marcado como presentado. Se sigue revisando en el IMPI." : "Marcado como presentado. Falta capturar su número de expediente."));
}

/** Cerrar a mano (para lo que MARCanet no muestra). Exige motivo; queda quién y cuándo. */
export async function cerrarPendiente(servicioId: string, motivo: string): Promise<Resultado> {
  return intentar(async () => {
    const s = await requerirPermiso("contrataciones");
    const m = motivo.replace(/\s+/g, " ").trim();
    if (m.length < 4) throw new Error("Escribe el motivo del cierre");
    const x = await db.servicio.update({ where: { id: servicioId }, data: { cierreManual: new Date(), cierreMotivo: m, cierrePor: s.nombre } });
    await evento(x.expedienteId, `Pendiente cerrado a mano: ${(TIPOS_SERVICIO[x.tipo] ?? x.tipo).toLowerCase()}`, s.nombre, `Motivo: ${m}`);
    refrescar();
  }, () => "Cerrado. Lo encuentras en «Cerrados».");
}

/** Vuelve a la lista de pendientes. */
export async function reabrirPendiente(servicioId: string): Promise<Resultado> {
  return intentar(async () => {
    const s = await requerirPermiso("contrataciones");
    const x = await db.servicio.findUniqueOrThrow({ where: { id: servicioId } });
    await db.servicio.update({
      where: { id: servicioId },
      data: { cierreManual: null, cierreMotivo: null, cierrePor: null, confirmadoImpi: null, evidenciaImpi: null, presentadoEl: null, presentadoPor: null, ...(!ABIERTOS.includes(x.estadoTrabajo ?? "") && { estadoTrabajo: "PENDIENTE", editadoEnApp: true }) },
    });
    await evento(x.expedienteId, `Pendiente reabierto: ${(TIPOS_SERVICIO[x.tipo] ?? x.tipo).toLowerCase()}`, s.nombre);
    refrescar();
  }, () => "De vuelta en pendientes");
}

/** Botón "Revisar ahora" de Pendientes: los consulta en MARCanet en segundo plano. */
export async function revisarPendientesAhora(): Promise<Resultado> {
  return intentar(async () => {
    await requerirSesion();
    await db.configuracion.update({ where: { id: "main" }, data: { solicitudPendientes: new Date() } });
    refrescar();
    await despertarTrabajador();
  }, () => "Revisión en marcha. Puedes cerrar esta pantalla.");
}

// ───────────── Estatus manual contra MARCanet ─────────────

/** MARCanet dice otra cosa que el estatus fijado a mano: el usuario elige cuál vale. */
export async function elegirEstatus(expedienteId: string, cual: "IMPI" | "MIO", motivo?: string | null): Promise<Resultado> {
  return intentar(async () => {
    const s = await requerirPermiso("marcas");
    const e = await db.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
    if (!e.estatusImpi) throw new Error("Ya no hay diferencia con MARCanet. Recarga la página.");
    const impi = ETAPAS[e.estatusImpi] ?? e.estatusImpi;
    const mio = ETAPAS[e.etapa] ?? e.etapa;
    await db.expediente.update({ where: { id: expedienteId }, data: cual === "IMPI" ? { etapa: e.estatusImpi, etapaManual: false, estatusImpi: null, estatusImpiEl: null, estatusImpiVisto: null } : { estatusImpiVisto: e.estatusImpi } });
    await evento(expedienteId, cual === "IMPI" ? `Estatus cambiado: ${mio} → ${impi}` : `Se conservó el estatus manual: ${mio}`, s.nombre, `${cual === "IMPI" ? "Se tomó el de MARCanet" : `MARCanet indica «${impi}»`}${motivo?.trim() ? ` · Motivo: ${motivo.trim()}` : ""}`);
    refrescar();
  }, () => "Listo");
}

// ───────────── Centro de actualizaciones ─────────────

/** Reintenta solo las marcas cuya última consulta falló. */
export async function reintentarFallidas(): Promise<Resultado<{ n: number }>> {
  return intentar(async () => {
    await requerirSesion();
    const fallidas = (await db.expediente.findMany({ where: { marcanetError: { not: null }, numeroExpediente: { not: null } }, select: { id: true, numeroExpediente: true }, orderBy: { marcanetIntento: { sort: "asc", nulls: "first" } } })).filter((e) => numeroValido(e.numeroExpediente));
    if (!fallidas.length) throw new Error("No hay consultas fallidas por reintentar");
    await solicitarRevisionMarcas(fallidas.map((e) => e.id));
    refrescar();
    return { n: Math.min(300, fallidas.length) };
  }, (r) => `Se están reintentando ${r?.n ?? 0}. Puedes cerrar esta pantalla.`);
}

// ───────────── Papelera (solo administrador) ─────────────

export async function restaurarDePapelera(ids: string[] | "TODO"): Promise<Resultado<{ listos: number; avisos: string[] }>> {
  return intentar(async () => {
    const a = await requerirAdmin();
    // Lo último que se borró, primero (así un cliente vuelve antes que lo que se borró antes que él)
    const lista = await db.papelera.findMany({ where: ids === "TODO" ? { tipo: { not: "IMPORTACION" } } : { id: { in: ids } }, select: { id: true }, orderBy: { creado: "desc" } });
    if (!lista.length) throw new Error("No hay nada que restaurar");
    let listos = 0;
    const avisos: string[] = [];
    for (const { id } of lista) {
      try { await restaurar(db, id, a.nombre); listos++; } catch (e) { avisos.push(e instanceof Error && !/prisma|invocation/i.test(e.message) ? e.message : "Un elemento no se pudo restaurar; sigue en la papelera"); }
    }
    refrescar();
    revalidatePath("/vendedoras", "layout");
    return { listos, avisos };
  }, (r) => `${r?.listos ?? 0} ${r?.listos === 1 ? "elemento restaurado" : "elementos restaurados"}`);
}

/** Qué se perdería al eliminar definitivamente. */
export async function resumenPapelera(ids: string[] | "TODO") {
  await requerirAdmin();
  const lista = await db.papelera.findMany({ where: ids === "TODO" ? {} : { id: { in: ids } }, select: { resumen: true, registros: true } });
  const suma: Record<string, number> = {};
  for (const p of lista) for (const [k, n] of Object.entries(JSON.parse(p.resumen) as Record<string, number>)) suma[k] = (suma[k] ?? 0) + n;
  return { elementos: lista.length, registros: lista.reduce((a, p) => a + p.registros, 0), incluye: textoResumen(suma) };
}

export async function eliminarDefinitivo(ids: string[] | "TODO", confirmacion: string, esperados: number): Promise<Resultado<{ n: number }>> {
  return intentar(async () => {
    await requerirAdmin();
    if (confirmacion.trim() !== "ELIMINAR") throw new Error("Para confirmar escribe ELIMINAR, en mayúsculas");
    return db.$transaction(async (tx) => {
      const donde = ids === "TODO" ? {} : { id: { in: ids } };
      // Si entró algo más a la papelera mientras se confirmaba, no se borra a ciegas
      if ((await tx.papelera.count({ where: donde })) !== esperados) throw new Error("La papelera cambió mientras confirmabas. Revisa de nuevo lo que se va a eliminar.");
      const r = await tx.papelera.deleteMany({ where: donde });
      revalidatePath("/admin/papelera");
      return { n: r.count };
    });
  }, (r) => `${r?.n ?? 0} eliminados definitivamente`);
}

// ───────────── Marcas no contratadas ─────────────

/** Importar las de auditorías guardadas. Primero vista previa (no escribe nada). */
export async function importarNoContratadas(aplicar: boolean) {
  const a = await requerirAdmin();
  const plan = await registrarNoContratadas(db, { aplicar, autor: a.nombre });
  if (aplicar) refrescar();
  return plan;
}

export async function actualizarNoContratadaAhora(id: string) {
  const s = await requerirSesion();
  const r = await actualizarNoContratada(db, id, s.nombre);
  revalidatePath("/clientes", "layout");
  return r;
}

export async function cambiarSeguimiento(id: string, seguimiento: string, comentario?: string | null): Promise<Resultado> {
  return intentar(async () => {
    const s = await requerirPermiso("marcas");
    if (!(seguimiento in SEGUIMIENTOS) || seguimiento === "CONTRATADA") throw new Error("Para contratarla usa «Ya la contrató»");
    const m = await db.marcaNoContratada.findUniqueOrThrow({ where: { id } });
    if (m.expedienteId) throw new Error("Esta marca ya está contratada");
    await db.marcaNoContratada.update({
      where: { id },
      data: {
        seguimiento, seguimientoEl: new Date(), seguimientoPor: s.nombre, ...(comentario?.trim() && { comentario: comentario.trim() }),
        historial: { create: { titulo: `Seguimiento: ${SEGUIMIENTOS[seguimiento].txt}`, detalle: comentario?.trim() || null, autor: s.nombre } },
      },
    });
    refrescar();
  }, () => "Seguimiento guardado");
}

/** Revisión manual: es la misma que una que ya administras, o es distinta. */
export async function resolverRevision(id: string, esLaMisma: boolean): Promise<Resultado> {
  return intentar(async () => {
    const s = await requerirPermiso("marcas");
    const m = await db.marcaNoContratada.findUniqueOrThrow({ where: { id } });
    await db.$transaction(async (tx) => {
      if (!esLaMisma) {
        await tx.marcaNoContratada.update({ where: { id }, data: { revisar: null, posibleExpedienteId: null, historial: { create: { titulo: "Revisada a mano: es otra marca", autor: s.nombre } } } });
        return;
      }
      const e = m.posibleExpedienteId ? await tx.expediente.findUnique({ where: { id: m.posibleExpedienteId } }) : null;
      if (!e) throw new Error("La marca con la que coincidía ya no está en la app");
      if (m.expediente && !e.numeroExpediente) {
        const otra = await tx.expediente.findUnique({ where: { numeroExpediente: m.expediente }, select: { denominacion: true } });
        if (otra) throw new Error(`Ese expediente ya lo tiene «${otra.denominacion}»`);
        await tx.expediente.update({ where: { id: e.id }, data: { numeroExpediente: m.expediente, numeroRegistro: e.numeroRegistro ?? m.registro, fechaPresentacion: e.fechaPresentacion ?? m.fechaPresentacion, fechaConcesion: e.fechaConcesion ?? m.fechaConcesion, fechaVigencia: e.fechaVigencia ?? m.fechaVigencia } });
      }
      await vincular(tx, id, e.id, "Es una marca que ya se administraba", s.nombre);
    });
    refrescar();
  }, () => "Listo");
}

/** "Ya la contrató": elige el servicio y pasa a administrada (entra a Pendientes). */
export async function contratarMarca(form: FormData): Promise<Resultado<{ url: string }>> {
  return intentar(async () => {
    const s = await requerirPermiso("altas");
    const t = (k: string) => String(form.get(k) ?? "").replace(/\s+/g, " ").trim();
    const dinero = (k: string) => { const n = Number(t(k).replace(/[$,\s]/g, "") || 0); if (!Number.isFinite(n) || n < 0) throw new Error("Escribe las cantidades solo con números"); return n; };
    if (!(t("servicio") in TIPOS_SERVICIO)) throw new Error("Elige el servicio");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t("fecha"))) throw new Error("Elige la fecha de contratación");
    const costo = dinero("costo");
    const pagado = dinero("pagado");
    if (pagado > costo) throw new Error("Lo pagado no puede ser más que el costo");
    const banco = t("banco");
    const r = await contratar(db, t("id"), { servicio: t("servicio"), costo, pagado, fecha: new Date(`${t("fecha")}T00:00:00Z`), banco: BANCOS.includes(banco) ? banco : null, vendedor: t("vendedor") || null, notas: t("notas") || null }, s.nombre);
    await evento(r.expedienteId, `Alta de servicio: ${(TIPOS_SERVICIO[t("servicio")] ?? "").toLowerCase()}`, s.nombre, "Venía de «No contratadas»");
    await solicitarRevisionMarcas([r.expedienteId]);
    refrescar();
    return { url: `/clientes/${r.clienteId}?marca=${r.expedienteId}` };
  }, () => "Contratada: ya está en Administradas y en Pendientes");
}

export async function eliminarNoContratada(id: string): Promise<Resultado> {
  return intentar(async () => {
    const s = await requerirPermiso("eliminar");
    const m = await db.marcaNoContratada.findUniqueOrThrow({ where: { id }, include: { cliente: { select: { nombre: true } } } });
    await eliminar(db, [{ modelo: "MarcaNoContratada", ids: [id] }], { tipo: "NO_CONTRATADA", titulo: m.denominacion, detalle: `${m.cliente.nombre} · exp. ${m.expediente ?? "s/n"}`, autor: s.nombre });
    refrescar();
  }, () => "En la papelera");
}
