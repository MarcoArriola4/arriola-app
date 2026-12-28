"use server";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { CERRADOS, cerrarSesionVendedora, crearSesionVendedora, fechaHoraLocalMx, intentar, panelDe, requerirVendedora, type Resultado } from "@/lib/vendedoras";
import { corregirRegistro, leerRegistro } from "@/lib/vendedoras-registros";
import { leerVenta } from "@/lib/ventas-vendedoras";
import { eliminar } from "@/lib/papelera";
import { reflejarResultado } from "@/lib/no-contratadas";

const MAX_INTENTOS = 5;
const VENTANA_MS = 15 * 60 * 1000;
const txt = (f: FormData, k: string) => String(f.get(k) ?? "").replace(/\s+/g, " ").trim() || null;

/** Entrar con nombre + contraseña (5 intentos fallidos = 15 min de espera). */
export async function entrarVendedora(form: FormData) {
  const nombre = txt(form, "nombre") ?? "";
  const password = String(form.get("password") ?? "");
  const clave = `vendedora:${nombre.toLowerCase()}`;
  if ((await db.intentoLogin.count({ where: { email: clave, fecha: { gte: new Date(Date.now() - VENTANA_MS) } } })) >= MAX_INTENTOS) redirect("/vendedoras/login?error=bloqueado");
  const v = await db.vendedora.findFirst({ where: { nombre: { equals: nombre, mode: "insensitive" } } });
  if (!v || !(await bcrypt.compare(password, v.passwordHash))) {
    await db.intentoLogin.create({ data: { email: clave } });
    redirect("/vendedoras/login?error=1");
  }
  if (!v.activa) redirect("/vendedoras/login?error=inactiva");
  await db.intentoLogin.deleteMany({ where: { email: clave } });
  await crearSesionVendedora(v.id, v.nombre);
  redirect(panelDe(v.id));
}

export async function salirVendedora() {
  const v = await requerirVendedora();
  await cerrarSesionVendedora(v.id);
  redirect("/vendedoras/login");
}

/** Registrar un contacto (llamada o WhatsApp): qué pasó, qué dijo, si se envió cotización y cuándo volver a contactar. */
export async function registrarLlamada(form: FormData): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const leadId = txt(form, "leadId") ?? "";
    const lead = await db.lead.findFirst({ where: { id: leadId, vendedoraId: v.id } });
    if (!lead) throw new Error("Este contacto ya no está en tu lista. Recarga la página.");
    const d = leerRegistro(form);
    const ahora = new Date();
    // Llamada sin contestar = se le manda WhatsApp (queda registrado y el contacto espera su respuesta)
    const conWhats = d.canal === "LLAMADA" && d.resultado === "NO_CONTESTO";
    await db.$transaction([
      db.llamada.create({ data: { ...d, leadId, vendedoraId: v.id, fecha: ahora } }),
      ...(conWhats
        ? [db.llamada.create({ data: { ...d, canal: "WHATSAPP", comentario: "WhatsApp enviado porque no contestó la llamada", cotizacion: false, interes: null, leadId, vendedoraId: v.id, fecha: new Date(ahora.getTime() + 1000) } })]
        : []),
      db.lead.update({
        where: { id: leadId },
        data: {
          estado: d.resultado,
          cotizacion: lead.cotizacion || d.cotizacion,
          ...(d.comentario && { comentario: d.comentario }),
          canal: conWhats ? "WHATSAPP" : d.canal,
          ...(d.contesto && { contestoPor: d.canal }),
          // El recordatorio nuevo reemplaza al anterior; si no se pone, el que ya se cumplió se cierra
          volverLlamar: d.volverLlamar ?? (lead.volverLlamar && lead.volverLlamar > ahora && !CERRADOS.includes(d.resultado) ? lead.volverLlamar : null),
          ultimaLlamada: ahora,
          intentos: { increment: conWhats ? 2 : 1 },
          ocultoEl: null, // si lo vuelve a trabajar, regresa a su lista
        },
      }),
    ]);
    // Si es una marca «no contratada» del Reporte 2, su seguimiento se actualiza en el panel del administrador
    await reflejarResultado(db, { expediente: lead.expediente, resultado: d.resultado, comentario: d.comentario, autora: v.nombre });
    revalidatePath("/vendedoras", "layout");
    revalidatePath("/llamadas");
  }, () => "Guardado");
}

/** Corregir un registro propio (qué pasó, qué dijo, canal, cotización, recordatorio). No borra nada. */
export async function editarRegistro(id: string, form: FormData): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    await corregirRegistro(id, form, v.id);
    revalidatePath("/vendedoras", "layout");
    revalidatePath("/llamadas");
  }, () => "Cambios guardados");
}

/** Observaciones de la vendedora sobre un contacto (el apartado de cada renglón). */
export async function guardarObservaciones(leadId: string, texto: string): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const r = await db.lead.updateMany({ where: { id: leadId, vendedoraId: v.id }, data: { observaciones: texto.trim().slice(0, 4000) || null } });
    if (!r.count) throw new Error("Este contacto ya no está en tu lista");
    revalidatePath("/llamadas");
  });
}

/** Poner (o cambiar) la próxima fecha de un contacto, sin registrar una llamada. */
export async function ponerFecha(leadId: string, cuando: string): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const fecha = fechaHoraLocalMx(cuando);
    if (!fecha) throw new Error("Elige la fecha y la hora");
    if (fecha <= new Date()) throw new Error("Elige una fecha que todavía no pase");
    const r = await db.lead.updateMany({ where: { id: leadId, vendedoraId: v.id, estado: { notIn: CERRADOS } }, data: { volverLlamar: fecha, ocultoEl: null } });
    if (!r.count) throw new Error("Este contacto ya no está en tu lista. Recarga la página.");
    revalidatePath("/vendedoras", "layout");
    revalidatePath("/llamadas");
  }, () => "Fecha guardada");
}

const refrescarContactos = () => {
  revalidatePath("/vendedoras", "layout");
  revalidatePath("/llamadas");
  revalidatePath("/comercial", "layout");
};
const idsDe = (ids: unknown) => {
  const l = Array.isArray(ids) ? [...new Set(ids.filter((x): x is string => typeof x === "string"))] : [];
  if (!l.length) throw new Error("Selecciona al menos un contacto");
  return l;
};
const cuantos = (n: number) => `${n} ${n === 1 ? "contacto" : "contactos"}`;

/** Ocultar contactos de su lista, o regresarlos. No borra nada: siguen en «Ocultos», en su historial y con el administrador. */
export async function ocultarContactos(ids: string[], ocultar: boolean): Promise<Resultado<{ n: number }>> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const r = await db.lead.updateMany({ where: { id: { in: idsDe(ids) }, vendedoraId: v.id }, data: { ocultoEl: ocultar ? new Date() : null } });
    if (!r.count) throw new Error("Ese contacto ya no está en tu lista. Recarga la página.");
    refrescarContactos();
    return { n: r.count };
  }, (r) => (ocultar ? `${cuantos(r?.n ?? 0)} en «Ocultos»` : `${cuantos(r?.n ?? 0)} de regreso en tu lista`));
}

/** Eliminar contactos propios: van con sus registros a la papelera del administrador. Los vendidos o con una venta registrada no se eliminan: solo se ocultan. */
export async function eliminarContactos(ids: string[]): Promise<Resultado<{ n: number; conVenta: number }>> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const leads = await db.lead.findMany({
      where: { id: { in: idsDe(ids) }, vendedoraId: v.id },
      select: { id: true, nombre: true, estado: true, _count: { select: { ventas: true } } },
    });
    if (!leads.length) throw new Error("Ese contacto ya no está en tu lista. Recarga la página.");
    const libres = leads.filter((l) => !l._count.ventas && l.estado !== "VENDIDO");
    const conVenta = leads.length - libres.length;
    if (!libres.length) throw new Error("Ya se vendió: no se puede eliminar, solo ocultar.");
    await eliminar(db, [{ modelo: "Lead", ids: libres.map((l) => l.id) }], {
      tipo: "CONTACTO", titulo: libres.length === 1 ? libres[0].nombre : `${libres.length} contactos de ${v.nombre}`, detalle: "Eliminado desde el panel de la vendedora", autor: v.nombre,
    });
    refrescarContactos();
    return { n: libres.length, conVenta };
  }, (r) => `${cuantos(r?.n ?? 0)} ${r?.n === 1 ? "eliminado" : "eliminados"}${r?.conVenta ? ` · ${cuantos(r.conVenta)} con venta no se ${r.conVenta === 1 ? "eliminó" : "eliminaron"}` : ""}`);
}

/** Agregar un contacto que consiguió la vendedora (queda para hoy). */
export async function agregarContactoPropio(form: FormData): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const nombre = txt(form, "nombre");
    const telefono = txt(form, "telefono");
    if (!nombre) throw new Error("Escribe el nombre del contacto");
    if (!telefono || telefono.replace(/\D/g, "").length < 8) throw new Error("Escribe un teléfono válido (10 dígitos)");
    await db.lead.create({
      data: { vendedoraId: v.id, nombre, telefono, marca: txt(form, "marca"), email: txt(form, "email"), nota: txt(form, "nota"), asignadoEl: new Date(), propio: true },
    });
    revalidatePath("/vendedoras", "layout");
    revalidatePath("/llamadas");
  }, () => "Contacto agregado");
}

/** Reportar una venta: queda "en revisión" hasta que el administrador la apruebe (entonces pasa a Contrataciones). */
export async function registrarVenta(form: FormData): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const leadId = txt(form, "leadId");
    if (leadId && !(await db.lead.findFirst({ where: { id: leadId, vendedoraId: v.id }, select: { id: true } }))) throw new Error("Este contacto ya no está en tu lista");
    if (leadId && (await db.ventaVendedora.findFirst({ where: { leadId, estado: "PENDIENTE", servicio: String(form.get("servicio") ?? "") } })))
      throw new Error("Ya reportaste esta venta y está en revisión. Si te equivocaste, corrígela en «Mis ventas».");
    await db.ventaVendedora.create({ data: { ...leerVenta(form), vendedoraId: v.id, leadId } });
    revalidatePath("/vendedoras", "layout");
    revalidatePath("/", "layout");
  }, () => "Venta enviada a revisión");
}

/** Corregir una venta propia que sigue en revisión o que fue rechazada (vuelve a revisión). */
export async function editarVenta(id: string, form: FormData): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const venta = await db.ventaVendedora.findFirst({ where: { id, vendedoraId: v.id } });
    if (!venta) throw new Error("Esta venta ya no existe");
    if (venta.estado === "APROBADA") throw new Error("Esta venta ya fue aprobada; si hay un error, avísale al administrador");
    await db.ventaVendedora.update({ where: { id }, data: { ...leerVenta(form), estado: "PENDIENTE", motivoRechazo: null, revisadoEl: null, revisadoPor: null } });
    revalidatePath("/vendedoras", "layout");
    revalidatePath("/", "layout");
  }, () => "Venta corregida y enviada a revisión");
}

/** Leer una nota del formulario: texto y, si se pone, fecha y hora del recordatorio (hora de México). */
function leerNota(form: FormData) {
  const texto = String(form.get("texto") ?? "").trim().slice(0, 4000);
  if (!texto) throw new Error("Escribe la nota");
  const cuandoTxt = txt(form, "recordarEl");
  const recordarEl = fechaHoraLocalMx(cuandoTxt);
  if (cuandoTxt && !recordarEl) throw new Error("La fecha y hora del recordatorio no es válida");
  return { texto, recordarEl };
}

/** Nueva nota de la vendedora (con recordatorio opcional). Solo la ve ella. */
export async function crearNota(form: FormData): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    await db.notaVendedora.create({ data: { ...leerNota(form), vendedoraId: v.id } });
    revalidatePath("/vendedoras", "layout");
  }, () => "Nota guardada");
}

/** Corregir una nota propia (texto o recordatorio). Al cambiarla vuelve a quedar pendiente. */
export async function editarNota(id: string, form: FormData): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const r = await db.notaVendedora.updateMany({ where: { id, vendedoraId: v.id }, data: { ...leerNota(form), hecha: false } });
    if (!r.count) throw new Error("Esta nota ya no existe");
    revalidatePath("/vendedoras", "layout");
  }, () => "Nota corregida");
}

/** Marcar una nota como hecha (o volver a dejarla pendiente). */
export async function marcarNota(id: string, hecha: boolean): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    const r = await db.notaVendedora.updateMany({ where: { id, vendedoraId: v.id }, data: { hecha } });
    if (!r.count) throw new Error("Esta nota ya no existe");
    revalidatePath("/vendedoras", "layout");
  });
}

/** Borrar una nota propia. */
export async function borrarNota(id: string): Promise<Resultado> {
  return intentar(async () => {
    const v = await requerirVendedora();
    if (!(await db.notaVendedora.count({ where: { id, vendedoraId: v.id } }))) throw new Error("Esta nota ya no existe");
    await eliminar(db, [{ modelo: "NotaVendedora", ids: [id] }], { tipo: "PERSONAL", titulo: `Nota de ${v.nombre}`, autor: v.nombre });
    revalidatePath("/vendedoras", "layout");
  }, () => "Nota borrada");
}
