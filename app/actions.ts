"use server";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requerirAdmin, requerirPermiso, requerirSesion } from "@/lib/auth";
import { cifrar, descifrar } from "@/lib/crypto";
import { plazosDeOficio } from "@/lib/plazos";
import { cargarInhabiles, recalcularPlazos } from "@/lib/inhabiles";
import { ESTADOS_TRABAJO, ETAPAS, PRECIO_TITULO, SEGUIMIENTOS_DEUDA, TIPOS_SERVICIO, TIPOS_SIGNO, esSigno, claveVendedor, normalizarNombre, TIPOS_OFICIO } from "@/lib/catalogos";
import { enviarResumen } from "@/lib/alertas";
import { anotarFalla, faltaRevisar, sincronizarExpediente, sincronizarMarcanet, ultimoIntento } from "@/lib/marcanet/sincronizar";
import { eliminar, moverAPapelera } from "@/lib/papelera";
import { vincularPorNumero } from "@/lib/no-contratadas";
import { soltarExpedienteAnterior, tieneDatosImpi } from "@/lib/cambio-expediente";
import { numeroValido } from "@/lib/pendientes";
import { sello } from "@/lib/sello";
import { SELECT_ESTATUS, estatusDe, textoAuditada, textoEstatus } from "@/lib/estatus";
import { expedientesDelBarrido } from "@/lib/marcanet/seleccion";
import { MarcanetCuotaError } from "@/lib/marcanet/consulta";
import { estadoBarrido } from "@/lib/marcanet/estado";
import { HORAS_REANUDAR } from "@/lib/marcanet/auditoria";
import { despertarTrabajador } from "@/lib/despertar";
import { hayTrabajo } from "@/lib/trabajador";
import { PERMISOS } from "@/lib/permisos";
import { PASOS_OFICIO, aplicarPasoOficio, cobroDeOficio, sincronizarDesdeCobro, textoPlazo } from "@/lib/estado-oficio";

const str = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").trim();
  return v || null;
};
const num = (f: FormData, k: string) => {
  const v = str(f, k);
  return v ? Number(v.replace(/[$,\s]/g, "")) : null;
};
/** "2026-10-13" → medianoche UTC */
const fecha = (f: FormData, k: string) => {
  const v = str(f, k);
  return v ? new Date(`${v}T00:00:00Z`) : null;
};
const hoyUTC = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

function refrescar(expedienteId?: string) {
  revalidatePath("/", "layout");
  if (expedienteId) revalidatePath(`/expedientes/${expedienteId}`);
}

// ───────────── Notificaciones ─────────────

export async function crearNotificacion(form: FormData) {
  await requerirPermiso("oficios");
  const expedienteId = str(form, "expedienteId");
  const tipo = str(form, "tipo") ?? "OTRO";
  const fNotif = fecha(form, "fechaNotificacion");
  if (!expedienteId || !fNotif) throw new Error("Faltan datos");
  const plazos = plazosDeOficio(tipo, fNotif, await cargarInhabiles());
  const manual = fecha(form, "fechaLimite");
  const nueva = await db.notificacion.create({
    data: { editadoEnApp: true, expedienteId, tipo, fechaNotificacion: fNotif, ...plazos, ...(manual && { fechaLimite: manual, limiteManual: true }), notas: str(form, "notas") },
  });
  await db.expediente.update({
    where: { id: expedienteId },
    data: { etapa: tipo === "NEGATIVA" || tipo === "CONFIRMA_ACTO" ? "NEGATIVA" : "CON_OFICIO", ultimoEstatus: `${TIPOS_OFICIO[tipo]} ${fNotif.toISOString().slice(0, 10)}` },
  });
  const autor = (await requerirSesion()).nombre;
  await db.evento.create({ data: { autor, expedienteId, fecha: fNotif, titulo: `Notificación IMPI: ${TIPOS_OFICIO[tipo]}`, detalle: [textoPlazo(nueva), str(form, "notas")].filter(Boolean).join(" · ") } });
  // Si la contestación de la marca ya se vendió, el oficio queda ligado a esa venta (avisado / pagado)
  const venta = await cobroDeOficio(db, nueva);
  if (venta) await sincronizarDesdeCobro(db, venta.id, autor);
  refrescar(expedienteId);
}

export async function avisarCliente(form: FormData) {
  const sesion = await requerirPermiso("oficios");
  const n = await aplicarPasoOficio(db, str(form, "id")!, "AVISADO", { fecha: fecha(form, "fecha"), monto: num(form, "monto") }, sesion.nombre);
  refrescar(n.expedienteId);
}

export async function registrarPagoNotificacion(form: FormData) {
  const sesion = await requerirPermiso("oficios");
  const n = await aplicarPasoOficio(db, str(form, "id")!, "EN_TRABAJO", { fecha: fecha(form, "fecha"), monto: num(form, "monto"), banco: str(form, "banco") }, sesion.nombre);
  refrescar(n.expedienteId);
}

export async function marcarContestada(form: FormData) {
  const sesion = await requerirPermiso("oficios");
  const n = await aplicarPasoOficio(db, str(form, "id")!, "CONTESTADA", { fecha: fecha(form, "fecha"), medio: str(form, "medioDefensa") }, sesion.nombre);
  refrescar(n.expedienteId);
}

export async function marcarNoPago(form: FormData) {
  const sesion = await requerirPermiso("oficios");
  const n = await aplicarPasoOficio(db, str(form, "id")!, "NO_PAGO", {}, sesion.nombre);
  refrescar(n.expedienteId);
}

export async function regresarNotificacion(form: FormData) {
  const sesion = await requerirPermiso("oficios");
  const id = str(form, "id")!;
  const orden = ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA", "CONTESTADA"];
  const actual = await db.notificacion.findUniqueOrThrow({ where: { id } });
  const prev = actual.estado === "NO_PAGO" || actual.estado === "CERRADA" ? "AVISADO" : orden[Math.max(0, orden.indexOf(actual.estado) - 1)];
  const n = await aplicarPasoOficio(db, id, prev, {}, sesion.nombre);
  refrescar(n.expedienteId);
}

/** Pone un oficio directamente en cualquier paso (desde la ficha de la marca o Reportes). */
export async function fijarPasoOficio(id: string, estado: string, fechaISO?: string | null) {
  const sesion = await requerirPermiso("oficios");
  if (!(estado in PASOS_OFICIO)) throw new Error("Paso inválido");
  const n = await aplicarPasoOficio(db, id, estado, { fecha: fechaISO ? new Date(`${fechaISO}T00:00:00Z`) : null }, sesion.nombre);
  refrescar(n.expedienteId);
}

export async function editarNotificacion(form: FormData) {
  await requerirPermiso("oficios");
  const id = str(form, "id")!;
  const actual = await db.notificacion.findUniqueOrThrow({ where: { id } });
  const tipo = str(form, "tipo") ?? actual.tipo;
  const fNotif = fecha(form, "fechaNotificacion") ?? actual.fechaNotificacion;
  const manual = fecha(form, "fechaLimite");
  const n = await db.notificacion.update({
    where: { id },
    data: {
      editadoEnApp: true,
      tipo,
      fechaNotificacion: fNotif,
      ...plazosDeOficio(tipo, fNotif, await cargarInhabiles()),
      limiteManual: !!manual,
      ...(manual && { fechaLimite: manual }),
      notas: str(form, "notas"),
    },
  });
  await db.evento.create({ data: { autor: (await requerirSesion()).nombre, expedienteId: n.expedienteId, fecha: hoyUTC(), titulo: `Se corrigió la notificación (${TIPOS_OFICIO[n.tipo] ?? n.tipo})`, detalle: textoPlazo(n) } });
  refrescar(n.expedienteId);
}

/** "No es este oficio": la contestación vendida no corresponde a este oficio; se desliga y el oficio vuelve a "recibida". */
export async function desligarVenta(notificacionId: string) {
  const sesion = await requerirPermiso("oficios");
  const n = await db.notificacion.findUniqueOrThrow({ where: { id: notificacionId }, include: { servicio: true } });
  if (n.servicio) await db.servicio.update({ where: { id: n.servicio.id }, data: { notificacionId: null } });
  const regresa = ["AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"].includes(n.estado);
  await db.notificacion.update({
    where: { id: notificacionId },
    data: { sinVenta: true, editadoEnApp: true, ...(regresa && { estado: "RECIBIDA", fechaAvisoCliente: null, fechaPago: null }) },
  });
  const venta = n.servicio ? ` del ${(n.servicio.fechaContratacion ?? n.servicio.creado).toISOString().slice(0, 10)}` : "";
  await db.evento.create({
    data: { autor: sesion.nombre, expedienteId: n.expedienteId, fecha: hoyUTC(), titulo: `La contestación vendida${venta} no es de este oficio (${TIPOS_OFICIO[n.tipo] ?? n.tipo})`, detalle: regresa ? "El oficio regresó a «recibida · falta avisar»; la venta sigue en Contrataciones sin ligar." : null },
  });
  refrescar(n.expedienteId);
}

export async function eliminarNotificacion(form: FormData) {
  await requerirPermiso("eliminar");
  const id = str(form, "id")!;
  const n = await db.notificacion.findUniqueOrThrow({ where: { id }, include: { servicio: true } });
  const s = await requerirSesion();
  const marca = await db.expediente.findUniqueOrThrow({ where: { id: n.expedienteId }, select: { denominacion: true } });
  await eliminar(db, [{ modelo: "Notificacion", ids: [id] }], { tipo: "OFICIO", titulo: `${TIPOS_OFICIO[n.tipo] ?? n.tipo} · ${marca.denominacion}`, detalle: `Notificado el ${n.fechaNotificacion.toISOString().slice(0, 10)}`, autor: s.nombre });
  await db.evento.create({ data: { autor: (await requerirSesion()).nombre, expedienteId: n.expedienteId, fecha: hoyUTC(), titulo: `Se eliminó la notificación (${TIPOS_OFICIO[n.tipo] ?? n.tipo} del ${n.fechaNotificacion.toISOString().slice(0, 10)})` } });
  refrescar(n.expedienteId);
}

// ───────────── Expedientes ─────────────

export async function crearExpediente(form: FormData) {
  await requerirPermiso("marcas");
  let clienteId = str(form, "clienteId");
  if (!clienteId) {
    const nombre = str(form, "clienteNombre");
    if (!nombre) throw new Error("Falta el cliente");
    const c = await db.cliente.upsert({
      where: { nombreNorm: normalizarNombre(nombre) },
      update: {},
      create: { nombre, nombreNorm: normalizarNombre(nombre), telefono: str(form, "telefono"), email: str(form, "email") },
    });
    clienteId = c.id;
  }
  const e = await db.expediente.create({
    data: {
      clienteId,
      tipo: str(form, "tipo") ?? "MARCA",
      denominacion: str(form, "denominacion")!,
      numeroExpediente: str(form, "numeroExpediente"),
      etapa: str(form, "numeroExpediente") ? "EN_TRAMITE" : "POR_PRESENTAR",
      fechaPresentacion: fecha(form, "fechaPresentacion"),
    },
  });
  const costo = num(form, "costo");
  if (costo) {
    const pagado = num(form, "pagado") ?? 0;
    await db.servicio.create({
      data: {
        expedienteId: e.id,
        tipo: "REGISTRO",
        fechaContratacion: fecha(form, "fechaContratacion") ?? hoyUTC(),
        costo,
        pagado,
        estadoPago: pagado <= 0 ? "PENDIENTE" : pagado < costo ? "PARCIAL" : "PAGADO",
        banco: str(form, "banco"),
        origenVenta: str(form, "origenVenta"),
      vendedor: str(form, "vendedor"),
      },
    });
  }
  await db.evento.create({ data: { autor: (await requerirSesion()).nombre, expedienteId: e.id, fecha: hoyUTC(), titulo: "Expediente creado en la app" } });
  await vincularPorNumero(db, e.numeroExpediente, e.id, (await requerirSesion()).nombre);
  refrescar();
  redirect(`/clientes/${clienteId}?marca=${e.id}`);
}

export type ResultadoEdicion = { ok: boolean; mensaje?: string; conflicto?: { id: string; denominacion: string; cliente: string; numero: string }; cambioDe?: string; revisar?: boolean };

export async function actualizarExpediente(form: FormData): Promise<ResultadoEdicion> {
  await requerirPermiso("marcas");
  const id = str(form, "id")!;
  const antes = await db.expediente.findUniqueOrThrow({ where: { id } });
  const etapa = str(form, "etapa") ?? antes.etapa;
  const numero = str(form, "numeroExpediente");
  // El número de expediente es único: si ya lo tiene otra marca, se avisa en lugar de fallar
  if (numero && numero !== antes.numeroExpediente) {
    const otra = await db.expediente.findUnique({ where: { numeroExpediente: numero }, include: { cliente: { select: { nombre: true } } } });
    if (otra) {
      return {
        ok: false,
        mensaje: `El expediente ${numero} ya existe en la app: "${otra.denominacion}" (${otra.cliente.nombre}).`,
        conflicto: { id: otra.id, denominacion: otra.denominacion, cliente: otra.cliente.nombre, numero },
      };
    }
  }
  const sesion = await requerirSesion();
  // Cambió el número y hay datos del IMPI del anterior: se pregunta si es una solicitud nueva o solo una corrección
  const conDatos = !!numero && numero !== antes.numeroExpediente && esSigno(antes.tipo) && (await tieneDatosImpi(db, antes));
  const elegido = str(form, "cambioExpediente");
  const cambio = conDatos && (elegido === "NUEVA" || elegido === "CORRECCION") ? elegido : null;
  if (conDatos && !cambio) return { ok: false, cambioDe: antes.numeroExpediente ?? "sin número" };
  if (cambio && !numeroValido(numero)) return { ok: false, mensaje: "El número de expediente lleva solo números (de 5 a 8)." };
  const registro = str(form, "numeroRegistro"), presentacion = fecha(form, "fechaPresentacion"), concesion = fecha(form, "fechaConcesion");
  const igual = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();
  await db.$transaction(async (tx) => {
    const limpio = cambio ? await soltarExpedienteAnterior(tx, antes, cambio, numero!, sesion.nombre) : {};
    const nueva = cambio === "NUEVA";
    await tx.expediente.update({
      where: { id },
      data: {
        denominacion: str(form, "denominacion") ?? antes.denominacion,
        tipo: str(form, "tipo") ?? antes.tipo,
        numeroExpediente: numero,
        numeroRegistro: registro,
        etapa,
        ...(etapa !== antes.etapa && fijarManual(antes)),
        fechaPresentacion: presentacion,
        fechaConcesion: concesion,
        notas: str(form, "notas"),
        ...limpio,
        // Solicitud nueva: lo que se escribió en este mismo formulario sí se respeta; lo que venía del anterior se limpia
        ...(nueva && registro !== antes.numeroRegistro && { numeroRegistro: registro }),
        ...(nueva && !igual(presentacion, antes.fechaPresentacion) && { fechaPresentacion: presentacion }),
        ...(nueva && !igual(concesion, antes.fechaConcesion) && { fechaConcesion: concesion }),
        ...(nueva && etapa !== antes.etapa && etapa !== "EN_TRAMITE" && { etapa, etapaManual: true }),
      },
    });
  }, { timeout: 60_000, maxWait: 15_000 });
  if (etapa !== antes.etapa) {
    await db.evento.create({ data: { autor: (await requerirSesion()).nombre, expedienteId: id, fecha: new Date(), titulo: `Estatus cambiado: ${ETAPAS[antes.etapa] ?? antes.etapa} → ${ETAPAS[etapa] ?? etapa}`, detalle: str(form, "motivo") ?? "Al editar los datos del expediente" } });
  }
  if (numero && numero !== antes.numeroExpediente) await vincularPorNumero(db, numero, id, sesion.nombre);
  refrescar(id);
  return { ok: true, revisar: !!cambio };
}

/**
 * Une dos registros que en realidad son la misma marca: pasa cobros, notificaciones, historial y datos del IMPI
 * de `origenId` a `destinoId` y borra el origen. Solo admin.
 */
export async function unirExpedientes(origenId: string, destinoId: string) {
  const sesion = await requerirAdmin();
  if (origenId === destinoId) return { ok: false };
  const [origen, destino] = await Promise.all([
    db.expediente.findUniqueOrThrow({ where: { id: origenId } }),
    db.expediente.findUniqueOrThrow({ where: { id: destinoId } }),
  ]);
  await db.$transaction(async (tx) => {
    await tx.servicio.updateMany({ where: { expedienteId: origenId }, data: { expedienteId: destinoId } });
    await tx.notificacion.updateMany({ where: { expedienteId: origenId }, data: { expedienteId: destinoId } });
    await tx.evento.updateMany({ where: { expedienteId: origenId }, data: { expedienteId: destinoId } });
    await tx.notaMarca.updateMany({ where: { expedienteId: origenId }, data: { expedienteId: destinoId } });
    await tx.marcaNoContratada.updateMany({ where: { expedienteId: origenId }, data: { expedienteId: destinoId } });
    await tx.expediente.update({
      where: { id: destinoId },
      data: {
        notas: [destino.notas, origen.notas, `Unido con "${origen.denominacion}" (exp. ${origen.numeroExpediente ?? "s/n"})`].filter(Boolean).join("\n"),
        impiUsuario: destino.impiUsuario ?? origen.impiUsuario,
        impiPasswordEnc: destino.impiPasswordEnc ?? origen.impiPasswordEnc,
      },
    });
    // El registro duplicado y sus datos de MARCanet van a la papelera (los del destino son los de su número real)
    await moverAPapelera(tx, [{ modelo: "Expediente", ids: [origenId] }], { tipo: "UNION", titulo: origen.denominacion, detalle: `Se unió a "${destino.denominacion}" (exp. ${destino.numeroExpediente ?? "s/n"}): sus cobros, oficios, notas e historial pasaron a esa marca`, autor: sesion.nombre });
    await tx.evento.create({
      data: { autor: sesion.nombre, expedienteId: destinoId, fecha: hoyUTC(), titulo: `Se unió el registro "${origen.denominacion}" (exp. ${origen.numeroExpediente ?? "s/n"}) a esta marca` },
    });
  });
  revalidatePath("/", "layout");
  return { ok: true, clienteId: destino.clienteId, destinoId };
}

export async function agregarEvento(form: FormData) {
  await requerirPermiso("marcas");
  const expedienteId = str(form, "expedienteId")!;
  await db.evento.create({ data: { autor: (await requerirSesion()).nombre, expedienteId, fecha: fecha(form, "fecha") ?? hoyUTC(), titulo: str(form, "titulo")!, detalle: str(form, "detalle") } });
  refrescar(expedienteId);
}

export async function guardarCredenciales(form: FormData) {
  await requerirPermiso("marcas");
  const id = str(form, "id")!;
  const password = str(form, "password");
  await db.expediente.update({
    where: { id },
    data: { impiUsuario: str(form, "usuario"), ...(password ? { impiPasswordEnc: cifrar(password) } : {}) },
  });
  refrescar(id);
}

export async function verPasswordImpi(expedienteId: string) {
  await requerirSesion();
  const e = await db.expediente.findUnique({ where: { id: expedienteId }, select: { impiPasswordEnc: true } });
  return e?.impiPasswordEnc ? descifrar(e.impiPasswordEnc) : null;
}

// ───────────── Pagos ─────────────

export async function crearServicio(form: FormData) {
  await requerirPermiso("cobros");
  const expedienteId = str(form, "expedienteId")!;
  const costo = num(form, "costo") ?? 0;
  const pagado = num(form, "pagado") ?? 0;
  const nuevo = await db.servicio.create({
    data: {
      expedienteId,
      tipo: str(form, "tipo") ?? "OTRO",
      fechaContratacion: fecha(form, "fechaContratacion") ?? hoyUTC(),
      costo,
      pagado,
      estadoPago: pagado <= 0 ? "PENDIENTE" : pagado < costo ? "PARCIAL" : "PAGADO",
      banco: str(form, "banco"),
      origenVenta: str(form, "origenVenta"),
      vendedor: str(form, "vendedor"),
      notas: str(form, "notas"),
    },
  });
  if (nuevo.tipo === "CONTESTACION") await ventaDeContestacion(nuevo.id, (await requerirSesion()).nombre);
  if (nuevo.tipo === "TITULO") await db.expediente.updateMany({ where: { id: expedienteId, tituloVendido: null }, data: { tituloVendido: nuevo.fechaContratacion ?? hoyUTC() } });
  refrescar(expedienteId);
}

export async function registrarAbono(form: FormData) {
  await requerirPermiso("cobros");
  const id = str(form, "id")!;
  const s = await db.servicio.findUniqueOrThrow({ where: { id } });
  const abono = num(form, "monto") ?? (s.costo ?? 0) - s.pagado;
  const pagado = s.pagado + abono;
  await db.servicio.update({
    where: { id },
    data: {
      editadoEnApp: true,
      pagado,
      estadoPago: pagado <= 0 ? "PENDIENTE" : s.costo && pagado < s.costo ? "PARCIAL" : "PAGADO",
      banco: str(form, "banco") ?? s.banco,
      ...parcialidadesSegun(s, pagado),
    },
  });
  await db.evento.create({ data: { autor: (await requerirSesion()).nombre, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: "Pago registrado", detalle: `$${abono}` } });
  await sincronizarDesdeCobro(db, id, (await requerirSesion()).nombre, { soloPago: true });
  refrescar(s.expedienteId);
}

// ───────────── Configuración ─────────────

export async function guardarConfiguracion(form: FormData) {
  await requerirAdmin();
  await db.configuracion.upsert({
    where: { id: "main" },
    update: { emailAlertas: str(form, "emailAlertas"), diasAlerta: str(form, "diasAlerta") ?? "60,30,15,7,1", diasSeguimientoPago: num(form, "diasSeguimientoPago") ?? 5, diasSeguimientoVendedoras: Math.max(1, num(form, "diasSeguimientoVendedoras") ?? 3) },
    create: { id: "main", emailAlertas: str(form, "emailAlertas") },
  });
  revalidatePath("/admin");
}

export async function cambiarPassword(form: FormData) {
  const s = await requerirSesion();
  const actual = str(form, "actual") ?? "";
  const nueva = str(form, "nueva") ?? "";
  const u = await db.usuario.findUniqueOrThrow({ where: { id: s.id } });
  if (!(await bcrypt.compare(actual, u.passwordHash))) redirect("/cuenta?error=password");
  if (nueva.length < 8) redirect("/cuenta?error=corta");
  await db.usuario.update({ where: { id: s.id }, data: { passwordHash: await bcrypt.hash(nueva, 10) } });
  redirect("/cuenta?ok=password");
}

const permisosDeForm = (form: FormData) => form.getAll("permisos").map(String).filter((p) => p in PERMISOS).join(",");

export async function crearUsuario(form: FormData) {
  await requerirAdmin();
  const password = str(form, "password") ?? "";
  if (password.length < 8) redirect("/admin/usuarios?error=corta");
  const email = str(form, "email")!.toLowerCase();
  if (await db.usuario.findUnique({ where: { email } })) redirect("/admin/usuarios?error=existe");
  await db.usuario.create({
    data: { email, nombre: str(form, "nombre")!, rol: str(form, "rol") ?? "OPERATIVO", permisos: permisosDeForm(form), passwordHash: await bcrypt.hash(password, 10) },
  });
  redirect("/admin/usuarios?ok=creado");
}

/** El admin edita nombre, correo, rol, permisos o estado de un usuario (y, si quiere, le pone contraseña nueva). */
export async function editarUsuario(form: FormData) {
  const sesion = await requerirAdmin();
  const id = str(form, "id")!;
  const u = await db.usuario.findUniqueOrThrow({ where: { id } });
  const rol = str(form, "rol") ?? u.rol;
  const activo = form.get("activo") === "on";
  // Nunca quedarse sin administrador activo (ni quitarse uno mismo el acceso)
  if (id === sesion.id && (rol !== "ADMIN" || !activo)) redirect("/admin/usuarios?error=propio");
  const email = (str(form, "email") ?? u.email).toLowerCase();
  if (email !== u.email && (await db.usuario.findUnique({ where: { email } }))) redirect("/admin/usuarios?error=existe");
  const nueva = str(form, "password");
  if (nueva && nueva.length < 8) redirect("/admin/usuarios?error=corta");
  await db.usuario.update({
    where: { id },
    data: { nombre: str(form, "nombre") ?? u.nombre, email, rol, activo, permisos: permisosDeForm(form), ...(nueva && { passwordHash: await bcrypt.hash(nueva, 10) }) },
  });
  redirect("/admin/usuarios?ok=guardado");
}

export async function eliminarUsuario(form: FormData) {
  const sesion = await requerirAdmin();
  const id = str(form, "id")!;
  if (id === sesion.id) redirect("/admin/usuarios?error=propio");
  const u = await db.usuario.findUniqueOrThrow({ where: { id } });
  await eliminar(db, [{ modelo: "Usuario", ids: [id] }], { tipo: "USUARIO", titulo: u.nombre, detalle: u.email, autor: sesion.nombre });
  redirect("/admin/usuarios?ok=eliminado");
}

/** Cada usuario puede cambiar su propio nombre. */
export async function cambiarMiNombre(form: FormData) {
  const s = await requerirSesion();
  const nombre = (str(form, "nombre") ?? "").replace(/\s+/g, " ").trim();
  if (nombre.length < 2) redirect("/cuenta?error=nombre");
  await db.usuario.update({ where: { id: s.id }, data: { nombre } });
  revalidatePath("/", "layout");
  redirect("/cuenta?ok=nombre");
}

export async function enviarAlertasAhora() {
  await requerirSesion();
  const r = await enviarResumen();
  redirect(`/admin?envio=${r.enviado ? "ok" : encodeURIComponent(r.motivo ?? "error")}`);
}

export async function buscarExpedientes(q: string) {
  await requerirSesion();
  const t = q.trim();
  if (t.length < 2) return [];
  return db.expediente.findMany({
    where: {
      OR: [
        { denominacion: { contains: t, mode: "insensitive" as const } },
        { numeroExpediente: { contains: t, mode: "insensitive" as const } },
        { numeroRegistro: { contains: t, mode: "insensitive" as const } },
        { cliente: { nombre: { contains: t, mode: "insensitive" as const } } },
      ],
    },
    select: { id: true, denominacion: true, numeroExpediente: true, etapa: true, cliente: { select: { nombre: true } } },
    take: 12,
    orderBy: { actualizado: "desc" },
  });
}

export async function buscarClientes(q: string) {
  await requerirSesion();
  const t = q.trim();
  if (t.length < 2) return [];
  return db.cliente.findMany({
    where: { OR: [{ nombre: { contains: t, mode: "insensitive" as const } }, { nombreNorm: { contains: normalizarNombre(t), mode: "insensitive" as const } }, { telefono: { contains: t, mode: "insensitive" as const } }] },
    select: { id: true, nombre: true, telefono: true },
    take: 10,
    orderBy: { nombre: "asc" },
  });
}

// ───────────── Búsqueda general ─────────────

export type ResultadoBusqueda = {
  clienteId: string;
  cliente: string;
  telefono: string | null;
  expedienteId: string | null;
  denominacion: string | null;
  numeroExpediente: string | null;
  numeroRegistro: string | null;
  estatus: string | null;
  noContratada?: boolean;
  marcas: number;
};

export async function buscarGlobal(q: string): Promise<ResultadoBusqueda[]> {
  await requerirSesion();
  const t = q.trim();
  if (t.length < 2) return [];
  const norm = normalizarNombre(t);
  const digitos = t.replace(/\D/g, "");
  const [exps, clientes] = await Promise.all([
    db.expediente.findMany({
      where: {
        OR: [
          { denominacion: { contains: t, mode: "insensitive" as const } },
          { numeroExpediente: { contains: t, mode: "insensitive" as const } },
          { numeroRegistro: { contains: t, mode: "insensitive" as const } },
        ],
      },
      select: { ...SELECT_ESTATUS, id: true, clienteId: true, denominacion: true, numeroExpediente: true, cliente: { include: { _count: { select: { expedientes: true } } } } },
      take: 15,
    }),
    db.cliente.findMany({
      where: {
        OR: [
          { nombreNorm: { contains: norm, mode: "insensitive" as const } },
          { email: { contains: t.toLowerCase(), mode: "insensitive" as const } },
          ...(digitos.length >= 4 ? [{ telefono: { contains: digitos, mode: "insensitive" as const } }] : []),
        ],
      },
      include: { _count: { select: { expedientes: true } } },
      take: 10,
    }),
  ]);
  const res: ResultadoBusqueda[] = exps.map((e) => ({
    clienteId: e.clienteId,
    cliente: e.cliente.nombre,
    telefono: e.cliente.telefono,
    expedienteId: e.id,
    denominacion: e.denominacion,
    numeroExpediente: e.numeroExpediente,
    numeroRegistro: e.numeroRegistro,
    estatus: textoEstatus(estatusDe(e)),
    marcas: e.cliente._count.expedientes,
  }));
  for (const c of clientes) {
    if (res.some((r) => r.clienteId === c.id)) continue;
    res.push({ clienteId: c.id, cliente: c.nombre, telefono: c.telefono, expedienteId: null, denominacion: null, numeroExpediente: null, numeroRegistro: null, estatus: null, marcas: c._count.expedientes });
  }
  // Marcas del IMPI que el cliente no nos ha contratado
  const nc = await db.marcaNoContratada.findMany({
    where: { expedienteId: null, OR: [{ denominacion: { contains: t, mode: "insensitive" as const } }, { expediente: { contains: t } }, { registro: { contains: t } }] },
    include: { cliente: { include: { _count: { select: { expedientes: true } } } } }, take: 5,
  });
  for (const m of nc) res.push({ clienteId: m.clienteId, cliente: m.cliente.nombre, telefono: m.cliente.telefono, expedienteId: null, denominacion: m.denominacion, numeroExpediente: m.expediente, numeroRegistro: m.registro, estatus: `NO CONTRATADA · ${textoAuditada(m)}`, noContratada: true, marcas: m.cliente._count.expedientes });
  return res.slice(0, 20);
}

// ───────────── Administración ─────────────

export type ResultadoCliente = { ok: boolean; mensaje?: string; conflicto?: { id: string; nombre: string } };

export async function actualizarCliente(form: FormData): Promise<ResultadoCliente> {
  await requerirPermiso("altas");
  const id = str(form, "id")!;
  const nombre = str(form, "nombre")!;
  // El nombre es único: si ya existe otro cliente con ese nombre, se ofrece unirlos en lugar de fallar
  const otro = await db.cliente.findUnique({ where: { nombreNorm: normalizarNombre(nombre) } });
  if (otro && otro.id !== id) return { ok: false, mensaje: `Ya existe el cliente "${otro.nombre}".`, conflicto: { id: otro.id, nombre: otro.nombre } };
  await db.cliente.update({
    where: { id },
    data: { nombre, nombreNorm: normalizarNombre(nombre), telefono: str(form, "telefono"), email: str(form, "email"), rfc: str(form, "rfc"), notas: str(form, "notas") },
  });
  revalidatePath(`/clientes/${id}`);
  return { ok: true };
}

/**
 * Une dos clientes que son la misma persona: pasa todas las marcas (con sus cobros, oficios e historial) y auditorías
 * de `origenId` a `destinoId`, junta los datos de contacto y elimina el origen. Solo administradores.
 */
export async function unirClientes(origenId: string, destinoId: string) {
  const sesion = await requerirAdmin();
  if (origenId === destinoId) return { ok: false, mensaje: "Es el mismo cliente." };
  const [o, d] = await Promise.all([db.cliente.findUniqueOrThrow({ where: { id: origenId } }), db.cliente.findUniqueOrThrow({ where: { id: destinoId } })]);
  const juntar = (a: string | null, b: string | null) => [...new Set([a, b].filter(Boolean).flatMap((x) => x!.split(" / ")))].join(" / ") || null;
  const marcas = await db.expediente.findMany({ where: { clienteId: origenId }, select: { id: true, titular: true } });
  await db.$transaction(async (tx) => {
    for (const m of marcas) {
      // Cada marca conserva su titular (para verse separada dentro del cliente)
      await tx.expediente.update({ where: { id: m.id }, data: { clienteId: destinoId, titular: m.titular ?? o.nombre } });
      await tx.evento.create({ data: { autor: sesion.nombre, expedienteId: m.id, fecha: hoyUTC(), titulo: `Cliente unido: "${o.nombre}" → "${d.nombre}"` } });
    }
    await tx.auditoria.updateMany({ where: { clienteId: origenId }, data: { clienteId: destinoId } });
    await tx.marcaNoContratada.updateMany({ where: { clienteId: origenId }, data: { clienteId: destinoId } });
    await moverAPapelera(tx, [{ modelo: "Cliente", ids: [origenId] }], { tipo: "UNION", titulo: o.nombre, detalle: `Se unió con "${d.nombre}": sus ${marcas.length} marcas y sus auditorías pasaron a ese cliente`, autor: sesion.nombre });
    await tx.cliente.update({
      where: { id: destinoId },
      data: { telefono: juntar(d.telefono, o.telefono), email: d.email ?? o.email, rfc: d.rfc ?? o.rfc, notas: [d.notas, o.notas, `Se unió con "${o.nombre}" (${marcas.length} marcas)`].filter(Boolean).join("\n") },
    });
  });
  revalidatePath("/", "layout");
  return { ok: true, destinoId };
}

/** Elimina un cliente sin marcas (los que tienen marcas se unen a otro o se eliminan sus marcas primero). Solo administradores. */
export async function eliminarCliente(id: string) {
  const sesion = await requerirAdmin();
  const n = await db.expediente.count({ where: { clienteId: id } });
  if (n) return { ok: false, mensaje: `Este cliente tiene ${n} marca(s). Únelo con otro cliente o elimina sus marcas primero.` };
  const [c, auditorias] = await Promise.all([db.cliente.findUniqueOrThrow({ where: { id } }), db.auditoria.findMany({ where: { clienteId: id }, select: { id: true } })]);
  await eliminar(db, [{ modelo: "Cliente", ids: [id] }, { modelo: "Auditoria", ids: auditorias.map((a) => a.id) }], { tipo: "CLIENTE", titulo: c.nombre, detalle: c.telefono, autor: sesion.nombre });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function editarServicio(form: FormData) {
  await requerirPermiso("cobros");
  const id = str(form, "id")!;
  const costo = num(form, "costo") ?? 0;
  const pagado = num(form, "pagado") ?? 0;
  const previo = await db.servicio.findUniqueOrThrow({ where: { id } });
  const s = await db.servicio.update({
    where: { id },
    data: {
      tipo: str(form, "tipo") ?? undefined,
      fechaContratacion: fecha(form, "fechaContratacion"),
      costo,
      pagado,
      estadoPago: pagado <= 0 ? "PENDIENTE" : pagado < costo ? "PARCIAL" : "PAGADO",
      banco: str(form, "banco"),
      origenVenta: str(form, "origenVenta"),
      vendedor: str(form, "vendedor"),
      notas: str(form, "notas"),
      editadoEnApp: true,
      ...parcialidadesSegun(previo, pagado),
    },
  });
  await db.evento.create({ data: { autor: (await requerirSesion()).nombre, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: "Se editó un cobro", detalle: `Costo $${costo} · pagado $${pagado}` } });
  if (s.pagado > 0) await sincronizarDesdeCobro(db, s.id, (await requerirSesion()).nombre, { soloPago: true });
  refrescar(s.expedienteId);
}

export async function eliminarServicio(form: FormData) {
  await requerirPermiso("eliminar");
  const id = str(form, "id")!;
  const s = await db.servicio.findUniqueOrThrow({ where: { id }, include: { expediente: { select: { denominacion: true, cliente: { select: { nombre: true } } } } } });
  const autor = (await requerirSesion()).nombre;
  await eliminar(db, [{ modelo: "Servicio", ids: [id] }], { tipo: "COBRO", titulo: `${TIPOS_SERVICIO[s.tipo] ?? s.tipo} · ${s.expediente.denominacion}`, detalle: [s.expediente.cliente.nombre, s.costo ? `$${s.costo}` : null].filter(Boolean).join(" · "), autor });
  await db.evento.create({ data: { autor, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: "Se eliminó un cobro", detalle: s.costo ? `$${s.costo}` : null } });
  refrescar(s.expedienteId);
}

const TIPO_EXP_POR_SERVICIO: Record<string, string> = {
  MARCA: "MARCA", AVISO: "AVISO", NOMBRE_COMERCIAL: "NOMBRE_COMERCIAL", PATENTE: "PATENTE", MODELO_UTILIDAD: "MODELO_UTILIDAD", DISENO_INDUSTRIAL: "DISENO_INDUSTRIAL", OBRA: "OBRA", EMPRESA: "EMPRESA",
};

/** Alta desde el apartado Admin: cliente (nuevo o existente) + servicio de cualquier tipo + cobro. */
export async function altaServicio(form: FormData) {
  const sesion = await requerirPermiso("altas");
  let clienteId = str(form, "clienteId");
  if (!clienteId) {
    const nombre = str(form, "clienteNombre");
    if (!nombre) throw new Error("Falta el nombre del cliente");
    const c = await db.cliente.upsert({
      where: { nombreNorm: normalizarNombre(nombre) },
      update: {},
      create: { nombre, nombreNorm: normalizarNombre(nombre), telefono: str(form, "telefono"), email: str(form, "email"), rfc: str(form, "rfc") },
    });
    clienteId = c.id;
  }

  // servicio: MARCA | AVISO | NOMBRE_COMERCIAL | PATENTE | OBRA (registro nuevo) o CONTESTACION | DDU | RENOVACION | OTRO (sobre una marca)
  const servicio = str(form, "servicio") ?? "MARCA";
  const esRegistro = servicio in TIPO_EXP_POR_SERVICIO;
  let expedienteId = esRegistro ? null : str(form, "expedienteId");
  if (!expedienteId) {
    const numero = str(form, "numeroExpediente");
    const existente = numero ? await db.expediente.findUnique({ where: { numeroExpediente: numero } }) : null;
    if (existente) expedienteId = existente.id;
    else {
      const e = await db.expediente.create({
        data: {
          clienteId,
          tipo: TIPO_EXP_POR_SERVICIO[servicio] ?? "MARCA",
          denominacion: str(form, "denominacion") ?? "Sin denominación",
          numeroExpediente: numero,
          numeroRegistro: str(form, "numeroRegistro"),
          fechaConcesion: fecha(form, "fechaConcesion"),
          etapa: str(form, "numeroRegistro") ? "CONCEDIDA" : numero ? "EN_TRAMITE" : "POR_PRESENTAR",
          impiUsuario: str(form, "impiUsuario"),
          impiPasswordEnc: str(form, "impiPassword") ? cifrar(str(form, "impiPassword")!) : null,
        },
      });
      expedienteId = e.id;
    }
  }

  const costo = num(form, "costo") ?? 0;
  const pagado = num(form, "pagado") ?? 0;
  const tipoServicio = esRegistro ? "REGISTRO" : servicio;
  const alta = await db.servicio.create({
    data: {
      expedienteId,
      tipo: tipoServicio,
      fechaContratacion: fecha(form, "fechaContratacion") ?? hoyUTC(),
      costo,
      pagado,
      estadoPago: pagado <= 0 ? "PENDIENTE" : pagado < costo ? "PARCIAL" : "PAGADO",
      banco: str(form, "banco"),
      origenVenta: str(form, "origenVenta"),
      vendedor: str(form, "vendedor"),
      notas: str(form, "notas"),
    },
  });
  await db.evento.create({
    data: { autor: sesion.nombre, expedienteId, fecha: hoyUTC(), titulo: `Alta de servicio: ${TIPOS_SERVICIO_TXT[tipoServicio] ?? tipoServicio}`, detalle: costo ? `Costo $${costo} · pagado $${pagado}` : null },
  });
  // Si era una marca «no contratada» del Reporte 2, queda ligada y contratada
  await vincularPorNumero(db, str(form, "numeroExpediente"), expedienteId, sesion.nombre);
  if (tipoServicio === "CONTESTACION") await ventaDeContestacion(alta.id, sesion.nombre);
  if (tipoServicio === "TITULO") await db.expediente.updateMany({ where: { id: expedienteId, tituloVendido: null }, data: { tituloVendido: alta.fechaContratacion ?? hoyUTC() } });
  refrescar(expedienteId);
  return { url: `/clientes/${clienteId}?marca=${expedienteId}&ok=alta`, servicioId: alta.id, clienteId, expedienteId };
}

/**
 * Contestación vendida (Alta o Contrataciones): el oficio en curso de esa marca queda ligado como avisado / pagado
 * (sin volver a pedir "ya avisé" ni "ya pagó"), y la marca se consulta en MARCanet en ese momento (en segundo plano):
 * si el oficio aún no estaba en la app, entra ya ligado a la venta.
 */
async function ventaDeContestacion(servicioId: string, autor: string) {
  const s = await db.servicio.findUniqueOrThrow({ where: { id: servicioId }, include: { expediente: { select: { numeroExpediente: true } } } });
  await sincronizarDesdeCobro(db, servicioId, autor, { soloPago: true });
  if (/^\d{5,8}$/.test(s.expediente.numeroExpediente ?? "")) await pedirMarcasMarcanet([s.expedienteId]);
}

const TIPOS_SERVICIO_TXT: Record<string, string> = { REGISTRO: "registro", CONTESTACION: "contestación", DDU: "declaración de uso", RENOVACION: "renovación", TITULO: "título de concesión", OTRO: "otro" };

// ───────────── Marcas recién concedidas: título de concesión ─────────────

/** "Ya notifiqué el título al cliente" (o deshacerlo). */
export async function marcarTituloNotificado(expedienteId: string, hecho: boolean) {
  const sesion = await requerirSesion();
  await db.expediente.update({ where: { id: expedienteId }, data: { tituloNotificado: hecho ? new Date() : null } });
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId, fecha: hoyUTC(), titulo: hecho ? "Se notificó al cliente la concesión de la marca (título)" : "Se quitó la marca de «título notificado»" } });
  refrescar(expedienteId);
}

/** Nota del seguimiento del título ("le interesa, llamar el lunes"). */
export async function guardarNotaTitulo(expedienteId: string, nota: string) {
  await requerirSesion();
  await db.expediente.update({ where: { id: expedienteId }, data: { tituloNota: nota.replace(/\s+/g, " ").trim() || null } });
  refrescar(expedienteId);
}

/** "Ya se vendió el título": registra la venta (Contrataciones) y deja la marca como vendida y notificada. */
export async function venderTitulo(form: FormData) {
  const sesion = await requerirPermiso("cobros");
  const expedienteId = str(form, "expedienteId")!;
  const costo = num(form, "costo") ?? PRECIO_TITULO;
  const pagado = num(form, "pagado") ?? 0;
  const f = fecha(form, "fechaContratacion") ?? hoyUTC();
  await db.servicio.create({
    data: {
      expedienteId, tipo: "TITULO", fechaContratacion: f, costo, pagado,
      estadoPago: pagado <= 0 ? "PENDIENTE" : pagado < costo ? "PARCIAL" : "PAGADO",
      banco: str(form, "banco"), vendedor: str(form, "vendedor"), editadoEnApp: true,
    },
  });
  const e = await db.expediente.findUniqueOrThrow({ where: { id: expedienteId }, select: { tituloNotificado: true } });
  await db.expediente.update({ where: { id: expedienteId }, data: { tituloVendido: f, ...(!e.tituloNotificado && { tituloNotificado: f }) } });
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId, fecha: f, titulo: "Se vendió el título de concesión", detalle: `$${costo} · pagado $${pagado}${str(form, "vendedor") ? ` · vendió ${str(form, "vendedor")}` : ""}` } });
  refrescar(expedienteId);
  revalidatePath("/contrataciones");
}

/**
 * Cuántos títulos de concesión cuentan como 1 venta. clave = null: la regla general; clave = vendedora: solo para ella
 * (n = null quita su regla y vuelve a la general). Solo cambia el conteo de ventas, no las ventas registradas.
 */
export async function guardarReglaTitulos(clave: string | null, n: number | null) {
  await requerirAdmin();
  if (n != null && (!Number.isInteger(n) || n < 1 || n > 50)) throw new Error("Número inválido");
  const cfg = await db.configuracion.findUniqueOrThrow({ where: { id: "main" } });
  if (!clave) {
    if (n == null) return;
    await db.configuracion.update({ where: { id: "main" }, data: { titulosPorVenta: n } });
  } else {
    let mapa: Record<string, number> = {};
    try { mapa = JSON.parse(cfg.titulosPorVentaVendedor ?? "{}"); } catch {}
    const k = claveVendedor(clave);
    if (n == null) delete mapa[k];
    else mapa[k] = n;
    await db.configuracion.update({ where: { id: "main" }, data: { titulosPorVentaVendedor: Object.keys(mapa).length ? JSON.stringify(mapa) : null } });
  }
  revalidatePath("/contrataciones");
}

/** Quitar "vendido" (la venta registrada se queda en Contrataciones; se borra desde ahí si fue un error). */
export async function quitarTituloVendido(expedienteId: string) {
  const sesion = await requerirSesion();
  await db.expediente.update({ where: { id: expedienteId }, data: { tituloVendido: null } });
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId, fecha: hoyUTC(), titulo: "Se quitó la marca de «título vendido»" } });
  refrescar(expedienteId);
}

export async function marcasDeCliente(clienteId: string) {
  await requerirSesion();
  return db.expediente.findMany({ where: { clienteId }, select: { id: true, denominacion: true, numeroExpediente: true, numeroRegistro: true }, orderBy: { denominacion: "asc" } });
}

// ───────────── Días inhábiles y plazos ─────────────

export async function previsualizarPlazos(tipo: string, fechaNotificacion: string) {
  await requerirSesion();
  if (!fechaNotificacion) return null;
  const p = plazosDeOficio(tipo, new Date(`${fechaNotificacion}T00:00:00Z`), await cargarInhabiles());
  return { fechaLimite: p.fechaLimite.toISOString(), fechaLimiteRevision: p.fechaLimiteRevision?.toISOString() ?? null };
}

export async function agregarDiaInhabil(form: FormData) {
  await requerirAdmin();
  const f = fecha(form, "fecha");
  const motivo = str(form, "motivo");
  if (!f || !motivo) throw new Error("Faltan datos");
  await cargarInhabiles();
  await db.diaInhabil.upsert({ where: { fecha: f }, update: { motivo, fuente: str(form, "fuente") }, create: { fecha: f, motivo, fuente: str(form, "fuente") } });
  const n = await recalcularPlazos();
  revalidatePath("/", "layout");
  redirect(`/admin/inhabiles?ok=${n}`);
}

export async function eliminarDiaInhabil(form: FormData) {
  const sesion = await requerirAdmin();
  const f = fecha(form, "fecha");
  if (!f) return;
  const dia = await db.diaInhabil.findUniqueOrThrow({ where: { fecha: f } });
  await eliminar(db, [{ modelo: "DiaInhabil", ids: [f] }], { tipo: "INHABIL", titulo: `${f.toISOString().slice(0, 10)} · ${dia.motivo}`, autor: sesion.nombre });
  const n = await recalcularPlazos();
  revalidatePath("/", "layout");
  redirect(`/admin/inhabiles?ok=${n}`);
}

// ───────────── MARCanet ─────────────

export async function actualizarDesdeMarcanet(expedienteId: string) {
  await requerirSesion();
  const exp = await db.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
  if (!exp.numeroExpediente || !/^\d{5,8}$/.test(exp.numeroExpediente)) return { ok: false, mensaje: "Esta marca no tiene un número de expediente válido." };
  try {
    const r = await sincronizarMarcanet({ modo: "EXPEDIENTE", expedientes: [exp] });
    refrescar(expedienteId);
    if (r.mensaje && /cuota/i.test(r.mensaje)) return { ok: false, mensaje: "MARCanet pidió esperar unos 10 minutos (límite de consultas del IMPI). Intenta más tarde." };
    if (r.errores) return { ok: false, mensaje: (await db.expediente.findUnique({ where: { id: expedienteId } }))?.marcanetError ?? "No se pudo consultar MARCanet." };
    const exp2 = await db.expediente.findUnique({ where: { id: expedienteId }, select: { etapa: true } });
    if (exp.etapa !== "CONCEDIDA" && exp2?.etapa === "CONCEDIDA") return { ok: true, mensaje: "¡Marca concedida! Ya aparece en Notificaciones › Marcas concedidas para avisar al cliente." };
    return { ok: true, mensaje: r.nuevos ? `${r.nuevos} oficio(s) nuevo(s) detectado(s).` : r.contestados ? "Se registró la contestación ante el IMPI." : "Actualizado; sin cambios nuevos." };
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : "No se pudo consultar MARCanet." };
  }
}

/** Revisa ahora (en segundo plano) los expedientes con oficios en curso. */
export async function revisarActivosEnMarcanet() {
  await requerirAdmin();
  // En Vercel las funciones duran segundos: la revisión masiva corre en GitHub Actions
  if (process.env.VERCEL) {
    const repo = process.env.GITHUB_REPO;
    redirect(repo ? `https://github.com/${repo}/actions/workflows/marcanet.yml` : "/admin?marcanet=github");
  }
  const expedientes = await db.expediente.findMany({
    where: { numeroExpediente: { not: null }, notificaciones: { some: { estado: { in: ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"] } } } },
  });
  void sincronizarMarcanet({ modo: "MANUAL", expedientes }).then(() => revalidatePath("/", "layout")).catch(() => {});
  redirect("/admin?marcanet=iniciado");
}

// ───────────── Estatus, trabajo y parcialidades (admin) ─────────────

/** Ajusta qué parcialidades quedan cubiertas con lo pagado (1er pago primero). */
function parcialidadesSegun(s: { parcialidad1: number | null; parcialidad2: number | null }, pagado: number) {
  if (s.parcialidad2 == null) return {};
  const p1 = s.parcialidad1 ?? 0;
  return { parcialidad1Pagada: pagado >= p1, parcialidad2Pagada: pagado >= p1 + s.parcialidad2 };
}

/** Al fijar un estatus a mano se recuerda qué decía la app hasta ese momento (ya lo vio: no se vuelve a avisar por eso mismo). */
const fijarManual = (antes: { etapa: string; etapaManual: boolean; estatusImpi: string | null; marcanetSync: Date | null }) => {
  const impi = antes.etapaManual ? antes.estatusImpi : antes.marcanetSync ? antes.etapa : null;
  return { etapaManual: true, estatusImpi: impi, estatusImpiVisto: impi, ...(!antes.etapaManual && impi && { estatusImpiEl: new Date() }) };
};

export async function cambiarEtapa(expedienteId: string, etapa: string, motivo?: string | null) {
  const sesion = await requerirPermiso("marcas");
  const antes = await db.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
  if (!(etapa in ETAPAS)) throw new Error("Estatus inválido");
  if (antes.etapa === etapa) return;
  await db.expediente.update({ where: { id: expedienteId }, data: { etapa, ...fijarManual(antes) } });
  await db.evento.create({
    data: { autor: sesion.nombre, expedienteId, fecha: new Date(), titulo: `Estatus cambiado: ${ETAPAS[antes.etapa] ?? antes.etapa} → ${ETAPAS[etapa] ?? etapa}`, detalle: motivo?.trim() ? `Motivo: ${motivo.trim()}` : "Cambio a mano, sin motivo escrito" },
  });
  refrescar(expedienteId);
}

export async function cambiarEstadoTrabajo(servicioId: string, estadoTrabajo: string | null) {
  const sesion = await requerirPermiso("contrataciones");
  const previo = await db.servicio.findUniqueOrThrow({ where: { id: servicioId }, select: { estadoTrabajo: true } });
  const s = await db.servicio.update({ where: { id: servicioId }, data: { estadoTrabajo, ...sello(estadoTrabajo, sesion.nombre, previo), editadoEnApp: true } });
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: `Trabajo marcado como: ${estadoTrabajo ? ESTADOS_TRABAJO[estadoTrabajo]?.txt ?? estadoTrabajo : "sin estado"}`, detalle: `${TIPOS_SERVICIO_TXT[s.tipo] ?? s.tipo}${s.avance ? ` · ${s.avance}` : ""}` } });
  // El oficio de esa contestación se mueve igual en el tablero, la ficha y Reportes
  await sincronizarDesdeCobro(db, servicioId, sesion.nombre);
  refrescar(s.expedienteId);
}

/** Marca como pagada (o no) una de las dos parcialidades y recalcula el total pagado. */
export async function marcarParcialidad(servicioId: string, cual: 1 | 2, pagada: boolean) {
  const sesion = await requerirPermiso("cobros");
  const s = await db.servicio.findUniqueOrThrow({ where: { id: servicioId } });
  const p1ok = cual === 1 ? pagada : !!s.parcialidad1Pagada;
  const p2ok = cual === 2 ? pagada : !!s.parcialidad2Pagada;
  const pagado = (p1ok ? s.parcialidad1 ?? 0 : 0) + (p2ok ? s.parcialidad2 ?? 0 : 0);
  const costo = s.costo ?? 0;
  await db.servicio.update({
    where: { id: servicioId },
    data: { parcialidad1Pagada: p1ok, parcialidad2Pagada: p2ok, pagado, estadoPago: pagado <= 0 ? "PENDIENTE" : pagado < costo ? "PARCIAL" : "PAGADO", editadoEnApp: true },
  });
  await db.evento.create({
    data: { autor: sesion.nombre, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: `${cual === 1 ? "1er" : "2º"} pago marcado como ${pagada ? "pagado" : "pendiente"}`, detalle: `$${cual === 1 ? s.parcialidad1 : s.parcialidad2}` },
  });
  if (pagado > 0) await sincronizarDesdeCobro(db, servicioId, sesion.nombre, { soloPago: true });
  refrescar(s.expedienteId);
}

/** Marca un cobro como pagado completo (las dos parcialidades, si las hay). */
export async function marcarPagadoCompleto(servicioId: string) {
  const sesion = await requerirPermiso("cobros");
  const s = await db.servicio.findUniqueOrThrow({ where: { id: servicioId } });
  const costo = s.costo ?? 0;
  await db.servicio.update({
    where: { id: servicioId },
    data: { pagado: costo, estadoPago: "PAGADO", editadoEnApp: true, ...(s.parcialidad2 != null && { parcialidad1Pagada: true, parcialidad2Pagada: true }) },
  });
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: "Cobro marcado como pagado completo", detalle: `$${costo}` } });
  await sincronizarDesdeCobro(db, servicioId, sesion.nombre, { soloPago: true });
  refrescar(s.expedienteId);
}

// ───────────── Actualizar todas las marcas con MARCanet (botón) ─────────────

const HORAS_CONTINUAR = 30;

/**
 * Marcas para el botón (orden: oficios en curso, activas, resto).
 * - "activos": solo las que tienen oficios en curso.
 * - "todas": las de la búsqueda completa. Si una búsqueda se detuvo hace menos de 30 h, continúa donde se quedó.
 */
export async function listaParaActualizar(modo: "todas" | "activos" = "todas") {
  await requerirSesion();
  if (modo === "activos") {
    const lista = await db.expediente.findMany({
      where: { numeroExpediente: { not: null }, tipo: { in: TIPOS_SIGNO }, notificaciones: { some: { estado: { in: ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"] } } } },
      select: { id: true, numeroExpediente: true, marcanetSync: true, marcanetIntento: true },
    });
    lista.sort((a, b) => (ultimoIntento(a)?.getTime() ?? 0) - (ultimoIntento(b)?.getTime() ?? 0));
    return { ids: lista.filter((e) => /^\d{5,8}$/.test(e.numeroExpediente ?? "")).map((e) => e.id), continua: false, yaRevisadas: 0 };
  }
  const { lista } = await expedientesDelBarrido(db);
  const cfg = await db.configuracion.findUnique({ where: { id: "main" } });
  const limite = Date.now() - HORAS_CONTINUAR * 3600 * 1000;
  // ¿Desde cuándo cuenta lo ya revisado? La búsqueda automática detenida o una manual detenida, si fue hace < 30 h
  let desde: Date | null = null;
  if (cfg?.barridoInicio && !cfg.barridoTermino && cfg.barridoPausa && cfg.barridoPausa.getTime() > limite) desde = cfg.barridoInicio;
  else {
    const manual = await db.syncMarcanet.findFirst({ where: { modo: "MANUAL", fin: { gte: new Date(limite) }, mensaje: { startsWith: "Detenida a mano" } }, orderBy: { inicio: "desc" } });
    if (manual) desde = manual.inicio;
  }
  const pendientes = desde ? lista.filter((e) => faltaRevisar(e, desde!)) : lista;
  return { ids: pendientes.map((e) => e.id), continua: !!desde, yaRevisadas: lista.length - pendientes.length };
}

/** El tache del reloj: detiene la búsqueda completa automática (GitHub la deja en el siguiente bloque de 5 marcas). */
export async function detenerBusqueda() {
  await requerirAdmin();
  await db.configuracion.update({ where: { id: "main" }, data: { barridoPausa: new Date() } });
  revalidatePath("/", "layout");
  return estadoBarrido();
}

/** Vuelve a dejar la búsqueda completa en manos de la revisión automática (sigue donde se quedó). */
export async function reanudarBusqueda() {
  await requerirAdmin();
  await db.configuracion.update({ where: { id: "main" }, data: { barridoPausa: null } });
  revalidatePath("/", "layout");
  await despertarTrabajador();
  return estadoBarrido();
}

export type ResultadoUna = { ok: boolean; cuota?: boolean; nuevos: number; contestados: number; mensaje?: string; nuevasDetalle: { denominacion: string; clienteId: string; expedienteId: string }[] };

/** Consulta una marca en MARCanet (lo llama el botón, una por una, para no pasar el límite de tiempo de Vercel). */
export async function actualizarUnaMarcanet(expedienteId: string): Promise<ResultadoUna> {
  await requerirSesion();
  const exp = await db.expediente.findUnique({ where: { id: expedienteId } });
  if (!exp?.numeroExpediente) return { ok: false, nuevos: 0, contestados: 0, nuevasDetalle: [] };
  try {
    const r = await sincronizarExpediente(db, exp, await cargarInhabiles());
    return {
      ok: true,
      nuevos: r.nuevos,
      contestados: r.contestados,
      nuevasDetalle: r.nuevos ? [{ denominacion: exp.denominacion, clienteId: exp.clienteId, expedienteId: exp.id }] : [],
    };
  } catch (e) {
    if (e instanceof MarcanetCuotaError) return { ok: false, cuota: true, nuevos: 0, contestados: 0, nuevasDetalle: [] };
    const mensaje = e instanceof Error ? e.message : "Error";
    await anotarFalla(db, expedienteId, mensaje);
    return { ok: false, nuevos: 0, contestados: 0, mensaje, nuevasDetalle: [] };
  }
}

export async function registrarCorridaManual(t: { total: number; consultados: number; errores: number; nuevos: number; contestados: number; mensaje?: string; inicio?: string; modo?: "todas" | "activos" }) {
  await requerirSesion();
  const { inicio, modo, ...datos } = t;
  await db.syncMarcanet.create({ data: { modo: modo === "activos" ? "ACTIVOS" : "MANUAL", ...datos, inicio: inicio ? new Date(inicio) : new Date(), fin: new Date(), mensaje: datos.mensaje ?? null } });
  // Si se terminó a mano una búsqueda completa detenida, queda como terminada
  const cfg = await db.configuracion.findUnique({ where: { id: "main" } });
  if (modo !== "activos" && !datos.mensaje && cfg?.barridoInicio && !cfg.barridoTermino && cfg.barridoPausa) {
    await db.configuracion.update({ where: { id: "main" }, data: { barridoTermino: new Date(), barridoPausa: null } });
  }
  revalidatePath("/", "layout");
}

/** Contestación ya trabajada; falta pagar los derechos en el sistema del IMPI para presentarla. */
export async function marcarPagarSistema(form: FormData) {
  const sesion = await requerirPermiso("oficios");
  const n = await aplicarPasoOficio(db, str(form, "id")!, "PAGAR_SISTEMA", {}, sesion.nombre);
  refrescar(n.expedienteId);
}


// ───────────── Vendedor y nota de estatus (tabla de contrataciones) ─────────────

export async function cambiarVendedor(servicioId: string, nombre: string) {
  const sesion = await requerirPermiso("contrataciones");
  const vendedor = nombre.replace(/\s+/g, " ").trim() || null;
  const s = await db.servicio.update({ where: { id: servicioId }, data: { vendedor, editadoEnApp: true } });
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: `Vendió: ${vendedor ?? "sin registrar"}` } });
  revalidatePath("/contrataciones");
}

/** Nota libre sobre el estatus del proceso ("Esperando logo", "Presentar el lunes"…). */
export async function cambiarNotaEstado(servicioId: string, nota: string) {
  const sesion = await requerirPermiso("contrataciones");
  const s = await db.servicio.update({ where: { id: servicioId }, data: { avance: nota.trim() || null, editadoEnApp: true } });
  if (nota.trim()) await db.evento.create({ data: { autor: sesion.nombre, expedienteId: s.expedienteId, fecha: hoyUTC(), titulo: `Nota de estatus: ${nota.trim()}`, detalle: TIPOS_SERVICIO_TXT[s.tipo] ?? s.tipo } });
  revalidatePath("/contrataciones");
  refrescar(s.expedienteId);
}

/** Renombra a un vendedor en todos sus registros (p. ej. "Columna S" → "Gabriel"). */
export async function renombrarVendedor(clave: string, nuevo: string) {
  await requerirAdmin();
  const nombre = nuevo.replace(/\s+/g, " ").trim();
  if (!nombre) return 0;
  const todos = await db.servicio.findMany({ where: { OR: [{ vendedor: { not: null } }, { origenVenta: { not: null } }] }, select: { id: true, vendedor: true, origenVenta: true } });
  const ids = todos.filter((s) => claveVendedor(s.vendedor ?? s.origenVenta ?? "") === clave).map((s) => s.id);
  await db.aliasVendedor.upsert({ where: { clave }, update: { nombre }, create: { clave, nombre } });
  await db.servicio.updateMany({ where: { id: { in: ids } }, data: { vendedor: nombre } });
  revalidatePath("/contrataciones");
  return ids.length;
}


/** Avance de la búsqueda completa automática (para el reloj de arena). */
export async function consultarEstadoBarrido() {
  await requerirSesion();
  return estadoBarrido();
}


// ───────────── Eliminar marca y "Ya no quiere continuar" ─────────────

/** Elimina una marca registrada por error (p. ej. duplicada). Queda anotada para que el Excel no la vuelva a crear. Solo admin. */
export async function eliminarExpediente(expedienteId: string) {
  const sesion = await requerirPermiso("eliminar");
  const e = await db.expediente.findUniqueOrThrow({ where: { id: expedienteId }, include: { cliente: true } });
  await db.$transaction(async (tx) => {
    const claves = [`CLI:${e.cliente.nombreNorm}|${normalizarNombre(e.denominacion)}`, ...(e.titular ? [`CLI:${normalizarNombre(e.titular)}|${normalizarNombre(e.denominacion)}`] : [])];
    if (e.numeroExpediente) claves.push(`EXP:${e.numeroExpediente}`);
    for (const clave of claves) {
      await tx.omitido.upsert({ where: { clave }, update: {}, create: { clave, motivo: `Eliminada en la app: ${e.denominacion} (${e.cliente.nombre})` } });
    }
    // (solo se quitan de "omitidos" al restaurar las que se agregaron aquí)
    await moverAPapelera(tx, [{ modelo: "Expediente", ids: [expedienteId] }], { tipo: "MARCA", titulo: e.denominacion, detalle: `${e.cliente.nombre} · exp. ${e.numeroExpediente ?? "s/n"}`, autor: sesion.nombre, omitidos: claves });
  }, { timeout: 60_000 });
  revalidatePath("/", "layout");
  return { clienteId: e.clienteId };
}

/**
 * "Ya no quiere continuar": la marca queda como abandonada (ya no es nuestro cliente) y sus oficios salen del tablero.
 * `activar = false` lo deshace.
 */
export async function marcarDesistio(expedienteId: string, activar: boolean) {
  const sesion = await requerirPermiso("marcas");
  const e = await db.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
  if (activar) {
    const abiertos = await db.notificacion.findMany({ where: { expedienteId, estado: { in: ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA", "NO_PAGO"] } } });
    await db.notificacion.updateMany({ where: { id: { in: abiertos.map((n) => n.id) } }, data: { estado: "CERRADA", editadoEnApp: true } });
    await db.expediente.update({
      where: { id: expedienteId },
      data: { desistio: new Date(), etapa: "ABANDONADA", etapaManual: true, notas: [e.notas, `Etapa antes de "ya no quiere continuar": ${e.etapa}`].filter(Boolean).join("\n") },
    });
    await db.evento.create({
      data: { autor: sesion.nombre, expedienteId, fecha: hoyUTC(), titulo: "El cliente ya no quiere continuar · marca abandonada (ya no es nuestro cliente)", detalle: abiertos.length ? `${abiertos.length} oficio(s) cerrado(s)` : null },
    });
  } else {
    const previa = e.notas?.match(/Etapa antes de "ya no quiere continuar": (\w+)/g)?.pop()?.split(": ")[1];
    const cerradas = await db.notificacion.findMany({ where: { expedienteId, estado: "CERRADA" } });
    for (const n of cerradas) await db.notificacion.update({ where: { id: n.id }, data: { estado: n.fechaPago ? "EN_TRABAJO" : n.fechaAvisoCliente ? "AVISADO" : "RECIBIDA" } });
    await db.expediente.update({ where: { id: expedienteId }, data: { desistio: null, etapa: previa && previa !== "ABANDONADA" ? previa : "EN_TRAMITE", etapaManual: false } });
    await db.evento.create({ data: { autor: sesion.nombre, expedienteId, fecha: hoyUTC(), titulo: "Se reactivó la marca (el cliente sí continúa)" } });
  }
  refrescar(expedienteId);
}

/**
 * Juicio de nulidad contra la negativa (va al Tribunal: no aparece en MARCanet, por eso se registra a mano).
 * Con juicio la marca sigue en la búsqueda de MARCanet sin importar cuánto tiempo pase. `fechaISO = null` lo quita.
 */
export async function marcarJuicioNulidad(expedienteId: string, fechaISO: string | null) {
  const sesion = await requerirPermiso("marcas");
  const e = await db.expediente.findUniqueOrThrow({ where: { id: expedienteId } });
  if (fechaISO) {
    const f = new Date(`${fechaISO}T00:00:00Z`);
    if (Number.isNaN(f.getTime())) throw new Error("Fecha inválida");
    await db.expediente.update({ where: { id: expedienteId }, data: { juicioNulidad: f, etapa: "EN_JUICIO", etapaManual: true, ultimoEstatus: `Juicio de nulidad presentado ${fechaISO}` } });
    await db.evento.create({ data: { autor: sesion.nombre, expedienteId, fecha: f, titulo: "Se presentó juicio de nulidad contra la negativa", detalle: "Registrado en la app (no aparece en MARCanet). La marca sigue en la revisión con MARCanet." } });
  } else {
    await db.expediente.update({ where: { id: expedienteId }, data: { juicioNulidad: null, etapa: e.etapa === "EN_JUICIO" ? "NEGATIVA" : e.etapa, etapaManual: false } });
    await db.evento.create({ data: { autor: sesion.nombre, expedienteId, fecha: hoyUTC(), titulo: "Se quitó el juicio de nulidad registrado" } });
  }
  refrescar(expedienteId);
}

// ───────────── Seguimiento de clientes que deben ─────────────

/** Qué pasó con lo que debe un cliente (va a pagar, no contesta, ya no quiere). `estado = null` lo borra. */
export async function fijarSeguimientoCliente(clienteId: string, estado: string | null, nota: string | null) {
  const sesion = await requerirSesion();
  if (estado && !(estado in SEGUIMIENTOS_DEUDA)) throw new Error("Seguimiento inválido");
  const texto = nota?.replace(/\s+/g, " ").trim() || null;
  await db.cliente.update({
    where: { id: clienteId },
    data: estado || texto
      ? { seguimiento: estado, seguimientoNota: texto, seguimientoFecha: new Date(), seguimientoAutor: sesion.nombre }
      : { seguimiento: null, seguimientoNota: null, seguimientoFecha: null, seguimientoAutor: null },
  });
  revalidatePath("/");
  revalidatePath("/pagos");
  revalidatePath(`/clientes/${clienteId}`);
}

// ───────────── Bloc de notas con recordatorio (personal: solo lo ve su usuario) ─────────────

/** "2026-10-22T09:00" capturado en hora de la Ciudad de México → fecha real. */
/** Valor de un campo de fecha/hora (hora de la Ciudad de México) → Date. Acepta "AAAA-MM-DD", "AAAA-MM-DDTHH:MM"
 *  y con segundos o milésimas (así lo manda Safari en el iPhone). Si no se entiende, la nota se guarda sin recordatorio. */
const fechaHoraMx = (v: string | null) => {
  const m = v?.trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${(m[2] ?? "09").padStart(2, "0")}:${m[3] ?? "00"}:00-06:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export async function crearRecordatorio(form: FormData) {
  const s = await requerirSesion();
  const texto = str(form, "texto");
  if (!texto) return;
  await db.recordatorio.create({ data: { usuarioId: s.id, texto, recordarEn: fechaHoraMx(str(form, "recordarEn")) } });
  revalidatePath("/", "layout");
}

export async function editarRecordatorio(form: FormData) {
  const s = await requerirSesion();
  const id = str(form, "id")!;
  const texto = str(form, "texto");
  if (!texto) return;
  await db.recordatorio.updateMany({ where: { id, usuarioId: s.id }, data: { texto, recordarEn: fechaHoraMx(str(form, "recordarEn")) } });
  revalidatePath("/", "layout");
}

export async function marcarRecordatorio(id: string, hecho: boolean) {
  const s = await requerirSesion();
  await db.recordatorio.updateMany({ where: { id, usuarioId: s.id }, data: { hecho } });
  revalidatePath("/", "layout");
}

/** Pospone un recordatorio (minutos desde ahora). */
export async function posponerRecordatorio(id: string, minutos: number) {
  const s = await requerirSesion();
  await db.recordatorio.updateMany({ where: { id, usuarioId: s.id }, data: { recordarEn: new Date(Date.now() + minutos * 60000) } });
  revalidatePath("/", "layout");
}

export async function eliminarRecordatorio(id: string) {
  const s = await requerirSesion();
  if (!(await db.recordatorio.count({ where: { id, usuarioId: s.id } }))) return;
  // En la papelera se ve de quién es, no lo que dice (las notas son personales)
  await eliminar(db, [{ modelo: "Recordatorio", ids: [id] }], { tipo: "PERSONAL", titulo: `Nota personal de ${s.nombre}`, autor: s.nombre });
  revalidatePath("/", "layout");
}

/** Recordatorios de este usuario que ya tocan (para el aviso que aparece en cualquier pantalla). */
export async function recordatoriosQueTocan() {
  const s = await requerirSesion();
  const r = await db.recordatorio.findMany({ where: { usuarioId: s.id, hecho: false, recordarEn: { lte: new Date() } }, orderBy: { recordarEn: "asc" }, take: 5 });
  return r.map((x) => ({ id: x.id, texto: x.texto, recordarEn: x.recordarEn!.toISOString() }));
}

// ───────────── Notas de cada marca ─────────────

export async function crearNotaMarca(form: FormData) {
  const s = await requerirPermiso("marcas");
  const expedienteId = str(form, "expedienteId")!;
  const texto = str(form, "texto");
  if (!texto) return;
  await db.notaMarca.create({ data: { expedienteId, texto, autor: s.nombre } });
  await db.evento.create({ data: { autor: s.nombre, expedienteId, fecha: hoyUTC(), titulo: "Nota agregada", detalle: texto.length > 140 ? `${texto.slice(0, 140)}…` : texto } });
  refrescar(expedienteId);
}

export async function editarNotaMarca(form: FormData) {
  await requerirPermiso("marcas");
  const id = str(form, "id")!;
  const texto = str(form, "texto");
  if (!texto) return;
  const n = await db.notaMarca.update({ where: { id }, data: { texto, editado: new Date() } });
  refrescar(n.expedienteId);
}

export async function eliminarNotaMarca(id: string) {
  const s = await requerirPermiso("marcas");
  const n = await db.notaMarca.findUniqueOrThrow({ where: { id }, include: { expediente: { select: { denominacion: true } } } });
  await eliminar(db, [{ modelo: "NotaMarca", ids: [id] }], { tipo: "NOTA", titulo: `Nota de ${n.expediente.denominacion}`, detalle: n.texto.slice(0, 160), autor: s.nombre });
  refrescar(n.expedienteId);
}

/**
 * Seguimiento de un oficio de la tabla de MARCanet que aún no tiene tarjeta en la app: se crea (o se liga a la que ya había)
 * para poder marcar si se avisó, si el cliente pagó, si se trabajó, etc. Solo afecta a esa misma marca.
 */
/**
 * Un oficio de MARCanet que es el título / la concesión: la marca queda Concedida (confirmada a mano) con la fecha
 * del oficio, y aparece en Notificaciones › Marcas concedidas para avisar al cliente y vender el título.
 */
export async function marcarOficioComoTitulo(oficioImpiId: string) {
  const sesion = await requerirPermiso("oficios");
  const o = await db.oficioImpi.findUniqueOrThrow({ where: { id: oficioImpiId }, include: { expediente: { select: { etapa: true, fechaConcesion: true } } } });
  const f = o.fechaNotificacion ?? o.fechaOficio ?? hoyUTC();
  await db.expediente.update({ where: { id: o.expedienteId }, data: { etapa: "CONCEDIDA", etapaManual: true, fechaConcesion: o.expediente.fechaConcesion ?? f } });
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId: o.expedienteId, fecha: f, titulo: "Oficio marcado como título de concesión: la marca queda Concedida", detalle: `${o.descripcion} · oficio ${o.numero}` } });
  refrescar(o.expedienteId);
}

export async function seguimientoOficioImpi(oficioImpiId: string, tipo: string) {
  const sesion = await requerirPermiso("oficios");
  if (!(tipo in TIPOS_OFICIO)) throw new Error("Tipo de oficio inválido");
  const o = await db.oficioImpi.findUniqueOrThrow({ where: { id: oficioImpiId } });
  if (await db.notificacion.findUnique({ where: { numeroOficio: o.numero } })) return;
  const fNotif = o.fechaNotificacion ?? o.fechaOficio ?? hoyUTC();
  const plazos = plazosDeOficio(tipo, fNotif, await cargarInhabiles());
  // ¿Ya había una tarjeta de ese oficio sin número (del Excel o capturada a mano)? Se liga en lugar de duplicarla
  const previa = (await db.notificacion.findMany({ where: { expedienteId: o.expedienteId, tipo, numeroOficio: null } }))
    .find((n) => Math.abs(n.fechaNotificacion.getTime() - fNotif.getTime()) <= 20 * 864e5);
  if (previa) {
    await db.notificacion.update({ where: { id: previa.id }, data: { numeroOficio: o.numero, editadoEnApp: true } });
  } else {
    const promo = await db.promocionImpi.findFirst({ where: { expedienteId: o.expedienteId, oficioRelacionado: o.numero }, orderBy: { fechaPresentacion: "desc" } });
    await db.notificacion.create({
      data: {
        expedienteId: o.expedienteId, tipo, fechaNotificacion: fNotif, ...plazos, numeroOficio: o.numero, fuente: "MARCANET", editadoEnApp: true,
        pendienteNotificar: !o.fechaNotificacion,
        ...(promo?.fechaPresentacion ? { estado: "CONTESTADA", fechaContestacion: promo.fechaPresentacion } : {}),
        notas: `MARCanet: ${o.descripcion} · oficio ${o.numero}`,
      },
    });
  }
  await db.evento.create({ data: { autor: sesion.nombre, expedienteId: o.expedienteId, fecha: hoyUTC(), titulo: `Seguimiento del oficio ${o.numero}: ${TIPOS_OFICIO[tipo]}`, detalle: o.descripcion } });
  refrescar(o.expedienteId);
}

/** Botón "Actualizar todas": pide la búsqueda completa a la revisión automática (corre sola hasta el final, aunque cierres la app). */
export async function solicitarBusqueda() {
  await requerirSesion();
  // Botón normal: marcas activas y las próximas a declaración de uso o renovación (si continúa una detenida, sigue igual)
  const cfg = await db.configuracion.findUnique({ where: { id: "main" } });
  const continua = cfg?.barridoInicio && !cfg.barridoTermino;
  await db.configuracion.update({ where: { id: "main" }, data: { solicitudBusqueda: new Date(), ...(!continua && { barridoTotal: false }) } });
  revalidatePath("/", "layout");
  await despertarTrabajador();
  return estadoBarrido();
}

/** Botón de Admin: actualización TOTAL (todas las marcas, sin omitir ninguna) para el reporte general. */
export async function solicitarActualizacionTotal() {
  await requerirAdmin();
  const cfg = await db.configuracion.findUnique({ where: { id: "main" } });
  // Si hay una búsqueda normal en curso, se convierte en total (lo ya revisado cuenta)
  const enCurso = cfg?.barridoInicio && !cfg.barridoTermino;
  await db.configuracion.update({ where: { id: "main" }, data: { barridoTotal: true, ...(enCurso && !cfg?.barridoPausa ? {} : { solicitudBusqueda: new Date() }) } });
  revalidatePath("/", "layout");
  await despertarTrabajador();
  return estadoBarrido();
}

/** Botón "Revisar ahora las contestaciones vendidas" (la revisión semanal, ya): la atiende la revisión automática (aunque cierres la app). */
export async function solicitarRevisionActivos() {
  await requerirSesion();
  await db.configuracion.update({ where: { id: "main" }, data: { solicitudActivos: new Date() } });
  revalidatePath("/", "layout");
  await despertarTrabajador();
  return estadoBarrido();
}

/** Desde el reporte de un cliente: pide revisar ya en MARCanet esas marcas (lo hace la revisión automática en ≤15 min). */
export async function solicitarRevisionMarcas(ids: string[]) {
  await requerirSesion();
  await pedirMarcasMarcanet(ids);
  revalidatePath("/clientes", "layout");
}

async function pedirMarcasMarcanet(ids: string[]) {
  const cfg = await db.configuracion.findUnique({ where: { id: "main" } });
  const todas = [...new Set([...(cfg?.solicitudMarcas?.split(",").filter(Boolean) ?? []), ...ids])].slice(0, 300);
  await db.configuracion.update({ where: { id: "main" }, data: { solicitudMarcas: todas.join(","), solicitudMarcasEn: new Date() } });
  await despertarTrabajador();
}

// ───────────── Auditoría + Reporte (búsqueda en MARCanet por titular y por apoderado) ─────────────

/** Pide la auditoría: cada nombre se busca como titular y como apoderado (la hace la revisión automática). */
export async function crearAuditoria(form: FormData) {
  const sesion = await requerirPermiso("reporte2"); // administradores y usuarios con permiso
  const clienteId = str(form, "clienteId");
  const extra = (str(form, "otros") ?? "").split(/\n/).map((t) => t.replace(/\s+/g, " ").trim()).filter((t) => t.length >= 3);
  const elegidos = form.getAll("nombres").map((v) => String(v).replace(/\s+/g, " ").trim()).filter(Boolean);
  const nombres = [...new Set([...elegidos, ...extra])].slice(0, 15);
  if (!nombres.length) redirect(`/clientes/${clienteId}/auditoria?error=nombres`);
  // Si la misma auditoría (mismos nombres) está corriendo o se detuvo hace menos de 12 h, se sigue esa
  const clave = JSON.stringify([...nombres].sort());
  const igual = (await db.auditoria.findMany({ where: { clienteId, estado: { in: ["PENDIENTE", "BUSCANDO", "DETENIDA"] } }, orderBy: { creado: "desc" } }))
    .find((a) => JSON.stringify((JSON.parse(a.nombres) as string[]).sort()) === clave);
  if (igual) redirect(`/auditorias/${await reactivar(igual.id, sesion.nombre)}`);
  const a = await db.auditoria.create({ data: { clienteId, nombres: JSON.stringify(nombres), autor: sesion.nombre } });
  await despertarTrabajador();
  redirect(`/auditorias/${a.id}`);
}

/** La ✕: detiene la auditoría en curso. Lo hecho queda guardado y se puede reanudar donde se quedó durante 12 h. */
export async function detenerAuditoria(id: string) {
  const sesion = await requerirPermiso("reporte2");
  await db.auditoria.updateMany({ where: { id, estado: { in: ["PENDIENTE", "BUSCANDO"] } }, data: { estado: "DETENIDA", detenida: new Date(), avance: `Detenida por ${sesion.nombre}` } });
  revalidatePath(`/auditorias/${id}`);
}

/**
 * Vuelve a activar una auditoría: si se detuvo hace menos de 12 h sigue donde se quedó; si pasaron más
 * (o tuvo error) empieza de cero; si ya había terminado, se hace una nueva con los mismos nombres. Devuelve su id.
 */
export async function reactivarAuditoria(id: string) {
  const sesion = await requerirPermiso("reporte2");
  return reactivar(id, sesion.nombre);
}

async function reactivar(id: string, autor: string) {
  const a = await db.auditoria.findUniqueOrThrow({ where: { id } });
  const ahora = new Date();
  let nuevaId = a.id;
  if (a.estado === "LISTA") {
    nuevaId = (await db.auditoria.create({ data: { clienteId: a.clienteId, nombres: a.nombres, autor } })).id;
  } else if (a.estado === "DETENIDA" && a.detenida && ahora.getTime() - a.detenida.getTime() <= HORAS_REANUDAR * 3600 * 1000) {
    const pausa = Math.round((ahora.getTime() - a.detenida.getTime()) / 1000);
    await db.auditoria.updateMany({ where: { id, estado: "DETENIDA" }, data: { estado: "BUSCANDO", detenida: null, avance: "Reanudando donde se quedó…", pausaSeg: { increment: pausa } } });
  } else if (a.estado === "DETENIDA" || a.estado === "ERROR") {
    await db.auditoria.update({ where: { id }, data: { estado: "PENDIENTE", detenida: null, pausaSeg: 0, avance: null, resultado: null, terminado: null, creado: ahora, autor } });
  }
  await despertarTrabajador();
  if (a.clienteId) revalidatePath(`/clientes/${a.clienteId}`);
  return nuevaId;
}

export async function eliminarAuditoria(id: string) {
  const s = await requerirAdmin();
  const a = await db.auditoria.findUniqueOrThrow({ where: { id } });
  // Las marcas no contratadas que salieron de aquí se quedan
  await eliminar(db, [{ modelo: "Auditoria", ids: [id] }], { tipo: "AUDITORIA", titulo: (JSON.parse(a.nombres) as string[]).join(" · "), detalle: `Del ${a.creado.toLocaleDateString("es-MX")}`, autor: s.nombre });
  revalidatePath(`/clientes/${a.clienteId}/auditoria`);
  return a.clienteId;
}


/** Lo llaman las pantallas que muestran avance: si hay trabajo pendiente y nadie lo está haciendo, lo arranca. */
export async function asegurarTrabajador() {
  await requerirSesion();
  const cfg = await db.configuracion.findUnique({ where: { id: "main" }, select: { trabajadorHasta: true } });
  if (cfg?.trabajadorHasta && cfg.trabajadorHasta > new Date()) return;
  if (await hayTrabajo(db)) await despertarTrabajador();
}

/** Al abrir Notificaciones: lo nuevo ya se vio (se quita el numerito del menú). */
export async function marcarNotificacionesVistas() {
  const s = await requerirSesion();
  await db.usuario.update({ where: { id: s.id }, data: { notifVistasHasta: new Date() } });
  // (sin recargar la página: en esta visita las nuevas siguen resaltadas; el numerito se quita al cambiar de pantalla)
}
