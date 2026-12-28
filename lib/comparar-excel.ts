// Compara el Excel de pagos con la app. Aquí solo se detectan diferencias: nada se cambia hasta que el administrador aprueba cada una.
import type { Prisma, PrismaClient } from "@prisma/client";
import { TIPOS_SERVICIO, fmtFecha, mxn, normalizarNombre, personaDeTitular } from "./catalogos";
import { cifrar } from "./crypto";
import { sincronizarDesdeCobro } from "./estado-oficio";
import { calcularPagos, leerAlias, leerPagos, textoPagoDe, tipoDeFila, tipoSinMarca, type Fila } from "./importar";
import { vincularPorNumero } from "./no-contratadas";

export type TipoDiferencia = "MARCA" | "SERVICIO" | "PAGO" | "NUMERO";
type Pagos = ReturnType<typeof calcularPagos>;
export type DatosFila = {
  titular: string; numero: string | null; telefono: string | null; correo: string | null; claveImpi: string | null;
  servicio: string; fecha: string | null; pagos: Pagos; textoPago: string | null; banco: string | null; vendedor: string | null; origen: string | null; columnasVenta: string | null;
  avance: string | null; estadoTrabajo: string | null; respuesta: string | null; notas: string | null;
  /** true = el administrador cambió quién vendió en la lista (manda sobre el Excel) */
  vendioEditado?: boolean;
  /** PAGO: lo que tenía la app al comparar */
  antes?: { costo: number | null; pagado: number };
};
export type Diferencia = { clave: string; tipo: TipoDiferencia; fila: number; cliente: string; denominacion: string; datos: DatosFila; aviso: string | null; expedienteId: string | null; servicioId: string | null };
export type ResumenComparacion = { filas: number; iguales: number; eliminadas: number; canceladas: number; appConMas: number; sinLeer: number[]; porRevisar: number };

const SELECT = {
  id: true, denominacion: true, numeroExpediente: true, cliente: { select: { nombre: true, nombreNorm: true, telefono: true } },
  servicios: { select: { id: true, fechaContratacion: true, costo: true, pagado: true, filaExcel: true } },
} as const;
type Exp = Prisma.ExpedienteGetPayload<{ select: typeof SELECT }>;
type Serv = Exp["servicios"][number];

const dia = (d: Date | null | undefined) => d?.toISOString().slice(0, 10) ?? null;
const mismoDia = (a: Date | null, b: Date | null) => !!a && !!b && dia(a) === dia(b);
const CERCA = 45 * 864e5;
/** Así nombra la app una marca que aún no tiene nombre. */
export const SIN_NOMBRE = "Sin denominación";

const datosDe = (grupo: Fila[], i: number): DatosFila => {
  const f = grupo[i], pagos = calcularPagos(f), cred = f.cred ?? grupo.map((x) => x.cred).filter(Boolean).pop() ?? null;
  return {
    titular: f.nombre || grupo.find((x) => x.nombre)!.nombre, numero: grupo[0].id, telefono: f.tel ?? grupo.map((x) => x.tel).find(Boolean) ?? null,
    correo: cred?.email ?? null, claveImpi: cred?.password ? cifrar(cred.password) : null,
    servicio: grupo.some((x) => x.marca) || f.id ? tipoDeFila(grupo, i, pagos.costo) : tipoSinMarca(f), fecha: dia(f.fechaPago), pagos, textoPago: textoPagoDe(f), banco: f.banco, vendedor: f.vendedor, origen: f.origen, columnasVenta: f.columnasVenta,
    avance: f.trabajadoTxt, estadoTrabajo: f.estadoTrabajo, respuesta: f.respuesta, notas: f.notas.join("\n") || null,
  };
};

export type EstadoApp = { expedientes: Exp[]; omitidos: Set<string>; cambios: { expedienteId: string; titulo: string }[]; borrados: { cuando: Date; expedienteId?: string; fecha: string | null; costo: number | null }[] };

/** Solo lectura. */
export async function leerApp(db: PrismaClient): Promise<EstadoApp> {
  const [expedientes, omitidos, cambios, papelera] = await Promise.all([
    db.expediente.findMany({ select: SELECT, orderBy: { creado: "asc" } }),
    db.omitido.findMany({ select: { clave: true } }),
    db.evento.findMany({ where: { OR: [{ titulo: { startsWith: "Solicitud nueva: " } }, { titulo: { startsWith: "Número de expediente corregido: " } }] }, select: { expedienteId: true, titulo: true } }),
    db.papelera.findMany({ where: { tipo: "COBRO" }, select: { creado: true, contenido: true } }),
  ]);
  const borrados = papelera.flatMap((p) => ((JSON.parse(p.contenido).filas?.Servicio ?? []) as { expedienteId: string; fechaContratacion: string | null; costo: number | null }[]).map((s) => ({ cuando: p.creado, expedienteId: s.expedienteId, fecha: s.fechaContratacion?.slice(0, 10) ?? null, costo: s.costo })));
  return { expedientes, omitidos: new Set(omitidos.map((o) => o.clave)), cambios, borrados };
}

/** Qué trae el Excel que no está (o está distinto) en la app. */
export function comparar(grupos: Iterable<Fila[]>, app: EstadoApp) {
  const porNumero = new Map(app.expedientes.filter((e) => e.numeroExpediente).map((e) => [e.numeroExpediente!, e]));
  const porNombre = new Map<string, Exp[]>(), porCliente = new Map<string, Exp[]>(), porMarca = new Map<string, Exp[]>(), porTelefono = new Map<string, string>();
  const agregar = (m: Map<string, Exp[]>, k: string, e: Exp) => { const l = m.get(k); if (l) l.push(e); else m.set(k, [e]); };
  const digitos = (t: string | null) => { const d = (t ?? "").replace(/\D/g, "").slice(-10); return d.length === 10 ? d : null; };
  for (const e of app.expedientes) {
    agregar(porNombre, `${e.cliente.nombreNorm}|${normalizarNombre(e.denominacion)}`, e);
    agregar(porCliente, e.cliente.nombreNorm, e);
    agregar(porMarca, normalizarNombre(e.denominacion), e);
    const t = digitos(e.cliente.telefono);
    if (t && !porTelefono.has(t)) porTelefono.set(t, e.cliente.nombre);
  }
  // Cobros de la app que aún no corresponden a ninguna fila (cada uno sirve para una sola fila)
  const libres = new Map(app.expedientes.map((e) => [e.id, [...e.servicios]]));
  const difs: Diferencia[] = [], usadas = new Map<string, number>(), sinLeer: number[] = [];
  let iguales = 0, eliminadas = 0, appConMas = 0;
  const exactos = (g: Fila[], e: Exp) => g.filter((f) => libres.get(e.id)!.some((s) => mismoDia(s.fechaContratacion, f.fechaPago) && s.costo === calcularPagos(f).costo)).length;

  // Primero las marcas con número reconocido: así un número nuevo no se queda con los cobros de otra marca del mismo nombre
  // y al final los pagos sin nombre de marca: se buscan entre los cobros del cliente que sobraron
  const turno = (g: Fila[]) => (porNumero.has(g[0].id ?? "") ? 0 : g.some((f) => f.marca) ? 1 : 2);
  const todos = [...grupos].sort((a, b) => turno(a) - turno(b));
  for (const g of todos) {
    const titular = g.find((f) => f.nombre)?.nombre, id = g[0].id, conocida = porNumero.get(id ?? "");
    const marca = g.find((f) => f.marca)?.marca ?? conocida?.denominacion ?? SIN_NOMBRE, sinMarca = marca === SIN_NOMBRE;
    if (!titular) { sinLeer.push(...g.map((f) => f.fila)); continue; }
    const cliente = personaDeTitular(titular), clienteNorm = normalizarNombre(cliente), marcaNorm = normalizarNombre(marca);
    if ((id && app.omitidos.has(`EXP:${id}`)) || app.omitidos.has(`CLI:${normalizarNombre(titular)}|${marcaNorm}`)) { eliminadas += g.length; continue; }

    if (sinMarca) {
      const p = calcularPagos(g[0]);
      const suya = (porCliente.get(clienteNorm) ?? []).find((e) => {
        const l = libres.get(e.id)!, k = l.findIndex((s) => dia(s.fechaContratacion) === dia(g[0].fechaPago) && s.costo === p.costo);
        return k >= 0 && l.splice(k, 1);
      });
      if (suya) { iguales += g.length; continue; }
    }
    const tocayas = sinMarca ? [] : [...(porNombre.get(`${clienteNorm}|${marcaNorm}`) ?? [])].map((e) => ({ e, n: exactos(g, e) })).sort((a, b) => b.n - a.n);
    let exp = conocida ?? null;
    if (!exp && id) {
      // El número no está en la app: es la misma marca solo si ahí consta el cambio de número o coincide alguno de sus cobros
      const conCambio = new Set(app.cambios.filter((c) => c.titulo.includes(`${id} →`)).map((c) => c.expedienteId));
      exp = tocayas.find((t) => conCambio.has(t.e.id))?.e ?? (tocayas[0]?.n ? tocayas[0].e : null);
    } else if (!exp) exp = tocayas[0]?.e ?? null;

    const pend = g.map((f, i) => ({ f, i, p: calcularPagos(f), s: null as Serv | null }));
    if (exp) {
      const disponibles = libres.get(exp.id)!;
      const reglas: ((x: (typeof pend)[number], s: Serv) => boolean)[] = [
        (x, s) => dia(s.fechaContratacion) === dia(x.f.fechaPago) && s.costo === x.p.costo && s.pagado === x.p.pagado,
        (x, s) => dia(s.fechaContratacion) === dia(x.f.fechaPago) && s.costo === x.p.costo,
        (x, s) => mismoDia(s.fechaContratacion, x.f.fechaPago),
        (x, s) => s.filaExcel === x.f.fila && (!s.fechaContratacion || !x.f.fechaPago || s.costo === x.p.costo),
        (x, s) => s.costo != null && s.costo === x.p.costo && (!s.fechaContratacion || !x.f.fechaPago || Math.abs(s.fechaContratacion.getTime() - x.f.fechaPago.getTime()) <= CERCA),
      ];
      for (const regla of reglas) for (const x of pend) {
        if (x.s) continue;
        const k = disponibles.findIndex((s) => regla(x, s));
        if (k >= 0) x.s = disponibles.splice(k, 1)[0];
      }
    }

    const poner = (tipo: TipoDiferencia, x: (typeof pend)[number], avisos: (string | null | undefined | false)[], antes?: DatosFila["antes"]) => {
      const base = [tipo, id ?? `${clienteNorm}|${marcaNorm}`, tipo === "NUMERO" ? "" : `${dia(x.f.fechaPago) ?? "s/f"}|${x.p.costo ?? 0}`, tipo === "PAGO" ? x.p.pagado : ""].join("·");
      const n = (usadas.get(base) ?? 0) + 1;
      usadas.set(base, n);
      difs.push({
        clave: n > 1 ? `${base}·${n}` : base, tipo, fila: x.f.fila, cliente, denominacion: marca, datos: { ...datosDe(g, x.i), ...(antes && { antes }) },
        aviso: avisos.filter(Boolean).join(" · ") || null, expedienteId: exp?.id ?? null, servicioId: tipo === "PAGO" ? x.s!.id : null,
      });
    };

    if (exp && id && !exp.numeroExpediente && /^\d{6,8}$/.test(id)) poner("NUMERO", pend[0], []);
    for (const x of pend) {
      if (x.s) {
        const [c, p] = [x.p.costo ?? 0, x.p.pagado], [ca, pa] = [x.s.costo ?? 0, x.s.pagado];
        // Solo lo que al Excel le consta de más. Si la app tiene más pagado, manda la app
        if (p < pa) { appConMas++; iguales++; }
        else if (p > pa || c > ca) poner("PAGO", x, [], { costo: x.s.costo, pagado: x.s.pagado });
        else iguales++;
        continue;
      }
      if (x.p.costo == null && !x.f.fechaPago) { iguales++; continue; } // renglón de seguimiento: no es un cobro
      const borrado = exp && app.borrados.find((b) => b.expedienteId === exp!.id && b.fecha === dia(x.f.fechaPago) && b.costo === x.p.costo);
      const tel = !porCliente.has(clienteNorm) && porTelefono.get(digitos(x.f.tel) ?? "");
      const homonima = !exp && tocayas[0]?.e;
      const ajena = !exp && !homonima && !sinMarca && (porMarca.get(marcaNorm) ?? []).find((e) => e.cliente.nombreNorm !== clienteNorm);
      poner(exp ? "SERVICIO" : "MARCA", x, [
        borrado && `Este cobro lo eliminaste en la app el ${fmtFecha(borrado.cuando)}`,
        sinMarca && "El Excel no trae el nombre de la marca: escríbelo si ya lo tienes",
        homonima && `Este cliente ya tiene «${homonima.denominacion}» con ${homonima.numeroExpediente ? `el expediente ${homonima.numeroExpediente}` : "expediente sin capturar"}: revisa que sea otra solicitud`,
        ajena && `«${ajena.denominacion}» ya está en la app con el cliente «${ajena.cliente.nombre}»: revisa que no sea la misma`,
        exp && id && exp.numeroExpediente && exp.numeroExpediente !== id && `En la app lleva el expediente ${exp.numeroExpediente}`,
        tel && `El mismo teléfono lo tiene el cliente «${tel}»: revisa que no sea la misma persona`,
      ]);
    }
  }
  // Un cobro del cliente en otra marca que no corresponde a ninguna fila del Excel podría ser este mismo (p. ej. si la marca cambió de nombre)
  for (const d of difs) {
    if ((d.tipo !== "MARCA" && d.tipo !== "SERVICIO") || !d.datos.fecha) continue;
    const otra = (porCliente.get(normalizarNombre(d.cliente)) ?? []).find((e) => libres.get(e.id)!.some((s) => dia(s.fechaContratacion) === d.datos.fecha && s.costo === d.datos.pagos.costo));
    if (otra) d.aviso = [`Este cliente tiene un cobro igual (misma fecha y monto) en «${otra.denominacion}»: revisa que no sea el mismo`, d.aviso].filter(Boolean).join(" · ");
  }
  return { difs: difs.sort((a, b) => a.fila - b.fila), iguales, eliminadas, appConMas, sinLeer: sinLeer.sort((a, b) => a - b) };
}

/** Lee el Excel, lo compara y deja la lista por revisar. Reemplaza lo que seguía pendiente; lo cancelado antes no se vuelve a proponer. */
export async function registrarComparacion(db: PrismaClient, archivo: ArrayBuffer | string, nombre: string, autor: string): Promise<ResumenComparacion> {
  const { filas, grupos, ignoradas } = await leerPagos(archivo, await leerAlias(db), true);
  if (!filas.length) throw new Error("No encontré filas con datos en la pestaña «Pagos»");
  const r = comparar(grupos.values(), await leerApp(db));
  const previas = await db.revisionExcel.findMany({ where: { estado: { in: ["PENDIENTE", "CANCELADA"] } }, select: { clave: true, estado: true, datos: true } });
  const canceladas = new Set(previas.filter((x) => x.estado === "CANCELADA").map((x) => x.clave));
  const nuevas = r.difs.filter((d) => !canceladas.has(d.clave));
  // Quién vendió, si ya se había corregido en la lista, se conserva al volver a subir el Excel
  const corregidas = new Map(previas.map((x) => [x.clave, JSON.parse(x.datos) as DatosFila] as const).filter(([, d]) => d.vendioEditado));
  for (const d of nuevas) { const c = corregidas.get(d.clave); if (c) Object.assign(d.datos, { vendedor: c.vendedor, vendioEditado: true }); }
  const resumen: ResumenComparacion = { filas: filas.length, iguales: r.iguales, eliminadas: r.eliminadas, canceladas: r.difs.length - nuevas.length, appConMas: r.appConMas, sinLeer: [...r.sinLeer, ...ignoradas].sort((a, b) => a - b), porRevisar: nuevas.length };
  await db.$transaction([
    // (si algo ya aprobado vuelve a faltar, es que después se quitó de la app: se propone de nuevo)
    db.revisionExcel.deleteMany({ where: { OR: [{ estado: "PENDIENTE" }, { estado: "APROBADA", clave: { in: nuevas.map((d) => d.clave) } }] } }),
    db.revisionExcel.createMany({ data: nuevas.map(({ datos, ...d }) => ({ ...d, datos: JSON.stringify(datos) })) }),
    db.cargaExcel.create({ data: { archivo: nombre.slice(0, 200), autor, resumen: JSON.stringify(resumen) } }),
  ]);
  return resumen;
}

const limpiarNombre = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 80) || null;

/** Corrige quién vendió en filas por revisar (todavía no cambia la app). */
export async function corregirVendio(db: PrismaClient, ids: string[], nombre: string) {
  const vendedor = limpiarNombre(nombre);
  const filas = await db.revisionExcel.findMany({ where: { id: { in: ids }, estado: "PENDIENTE", tipo: { not: "NUMERO" } }, select: { id: true, datos: true } });
  await db.$transaction(filas.map((f) => db.revisionExcel.updateMany({ where: { id: f.id, estado: "PENDIENTE" }, data: { datos: JSON.stringify({ ...(JSON.parse(f.datos) as DatosFila), vendedor, vendioEditado: true }) } })));
  return filas.length;
}

const fechaUTC = (s: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);

/** Aprueba una diferencia: la pasa a la app, completa o nada. Devuelve la marca que cambió. */
export async function aprobarDiferencia(db: PrismaClient, id: string, autor: string, { servicio, marca, vendio }: { servicio?: string; marca?: string; vendio?: string } = {}) {
  const r = await db.$transaction(async (tx) => {
    const tomada = await tx.revisionExcel.updateMany({ where: { id, estado: "PENDIENTE" }, data: { estado: "APROBADA", revisadoEl: new Date(), revisadoPor: autor } });
    if (!tomada.count) throw new Error("Esto ya se revisó. Recarga la página.");
    const x = await tx.revisionExcel.findUniqueOrThrow({ where: { id } });
    const d = JSON.parse(x.datos) as DatosFila;
    if (vendio !== undefined && (x.tipo === "PAGO" || limpiarNombre(vendio) !== d.vendedor)) Object.assign(d, { vendedor: limpiarNombre(vendio), vendioEditado: true });
    const evento = (expedienteId: string, titulo: string, detalle: string | null) => tx.evento.create({ data: { expedienteId, fecha: new Date(), titulo, detalle, autor } });
    const origen = `Excel de pagos, fila ${x.fila}`;
    const cambio = "Cambió en la app después de comparar. Vuelve a subir el Excel.";

    if (x.tipo === "PAGO") {
      const s = await tx.servicio.findUnique({ where: { id: x.servicioId! } });
      if (!s || s.costo !== d.antes!.costo || s.pagado !== d.antes!.pagado) throw new Error(cambio);
      await tx.servicio.update({ where: { id: s.id }, data: { ...d.pagos, textoPago: d.textoPago ?? s.textoPago, banco: s.banco ?? d.banco, ...(d.vendioEditado && { vendedor: d.vendedor }), editadoEnApp: true } });
      await evento(s.expedienteId, "Pago actualizado con el Excel", `Pagado ${mxn.format(s.pagado)} de ${mxn.format(s.costo ?? 0)} → ${mxn.format(d.pagos.pagado)} de ${mxn.format(d.pagos.costo ?? 0)}${d.vendioEditado && d.vendedor !== s.vendedor ? ` · Vendió: ${s.vendedor ?? "sin registrar"} → ${d.vendedor ?? "sin registrar"}` : ""} · ${origen}`);
      return { expedienteId: s.expedienteId, servicioId: s.id, numero: null as string | null };
    }

    let exp = x.expedienteId ? await tx.expediente.findUnique({ where: { id: x.expedienteId }, include: { cliente: true } }) : null;
    if (x.expedienteId && !exp) throw new Error(cambio);
    if (x.tipo === "NUMERO") {
      if (exp!.numeroExpediente) throw new Error(cambio);
      const otra = await tx.expediente.findUnique({ where: { numeroExpediente: d.numero! }, select: { denominacion: true } });
      if (otra) throw new Error(`El expediente ${d.numero} ya lo tiene «${otra.denominacion}»`);
      const pasa = !exp!.etapaManual && exp!.etapa === "POR_PRESENTAR";
      await tx.expediente.update({ where: { id: exp!.id }, data: { numeroExpediente: d.numero, ...(pasa && { etapa: "EN_TRAMITE" }) } });
      await evento(exp!.id, "Se capturó el número de expediente", `${d.numero} · ${origen}`);
      return { expedienteId: exp!.id, servicioId: null, numero: d.numero };
    }

    let creada = false;
    const denominacion = (x.tipo === "MARCA" && marca?.replace(/\s+/g, " ").trim().slice(0, 300)) || x.denominacion;
    if (!exp) {
      const nombre = personaDeTitular(d.titular), nombreNorm = normalizarNombre(nombre);
      const cliente = await tx.cliente.upsert({ where: { nombreNorm }, update: {}, create: { nombre, nombreNorm, telefono: d.telefono, email: d.correo } });
      // La marca pudo crearse al aprobar otra fila del mismo Excel
      exp = d.numero
        ? await tx.expediente.findUnique({ where: { numeroExpediente: d.numero }, include: { cliente: true } })
        : denominacion === SIN_NOMBRE ? null // (cada pago sin marca es su propio trámite)
        : await tx.expediente.findFirst({ where: { clienteId: cliente.id, denominacion: { equals: denominacion, mode: "insensitive" } }, include: { cliente: true }, orderBy: { creado: "desc" } });
      if (!exp) {
        exp = await tx.expediente.create({
          data: { clienteId: cliente.id, denominacion, titular: d.titular, numeroExpediente: d.numero, etapa: d.numero ? "EN_TRAMITE" : "POR_PRESENTAR", impiUsuario: d.correo, impiPasswordEnc: d.claveImpi },
          include: { cliente: true },
        });
        creada = true;
      }
    }
    // Un cobro igual dado de alta a mano después de comparar (y que no viene de otra fila aprobada) sería un duplicado
    const gemelos = await tx.servicio.findMany({ where: { expedienteId: exp.id, fechaContratacion: fechaUTC(d.fecha), costo: d.pagos.costo, creado: { gt: x.creado } }, select: { id: true } });
    if (gemelos.length > (await tx.revisionExcel.count({ where: { servicioId: { in: gemelos.map((s) => s.id) }, estado: "APROBADA", tipo: { in: ["MARCA", "SERVICIO"] } } }))) throw new Error("Ese cobro ya se registró en la app después de comparar. Puedes cancelarlo aquí.");
    // Datos de contacto: solo se llenan si estaban vacíos
    if ((!exp.cliente.telefono && d.telefono) || (!exp.cliente.email && d.correo)) await tx.cliente.update({ where: { id: exp.clienteId }, data: { telefono: exp.cliente.telefono ?? d.telefono, email: exp.cliente.email ?? d.correo } });
    const tipo = servicio && servicio in TIPOS_SERVICIO ? servicio : d.servicio;
    const s = await tx.servicio.create({
      data: {
        expedienteId: exp.id, tipo, fechaContratacion: fechaUTC(d.fecha), ...d.pagos, textoPago: d.textoPago, banco: d.banco, origenVenta: d.origen, vendedor: d.vendedor, columnasVenta: d.columnasVenta,
        avance: d.avance, estadoTrabajo: d.estadoTrabajo, respuestaImpi: d.respuesta, notas: d.notas, editadoEnApp: true,
      },
    });
    if (tipo === "TITULO") await tx.expediente.updateMany({ where: { id: exp.id, tituloVendido: null }, data: { tituloVendido: s.fechaContratacion ?? new Date() } });
    await evento(exp.id, `${creada ? "Marca y cobro agregados" : "Cobro agregado"} desde el Excel: ${(TIPOS_SERVICIO[tipo] ?? tipo).toLowerCase()}`, `Costo ${mxn.format(d.pagos.costo ?? 0)} · pagado ${mxn.format(d.pagos.pagado)}${d.vendedor ? ` · vendió ${d.vendedor}` : ""} · ${origen}`);
    await tx.revisionExcel.update({ where: { id }, data: { servicioId: s.id, expedienteId: exp.id } });
    return { expedienteId: exp.id, servicioId: s.id, numero: creada ? d.numero : null };
  }, { timeout: 30_000, maxWait: 15_000 });
  // Lo mismo que al dar de alta en la app: se liga con la marca «no contratada» y con el oficio en curso
  await vincularPorNumero(db, r.numero, r.expedienteId, autor);
  if (r.servicioId) await sincronizarDesdeCobro(db, r.servicioId, autor, { soloPago: true });
  return r;
}
