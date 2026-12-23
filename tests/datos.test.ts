// Con base de datos: papelera, marcas no contratadas y contactos de vendedoras.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { baseNueva, dia, marca } from "./base";

let db: PrismaClient, cerrar: () => Promise<void>;
let pap: typeof import("../lib/papelera"), nc: typeof import("../lib/no-contratadas"), resp: typeof import("../lib/respaldo");
before(async () => { ({ db, cerrar } = await baseNueva("datos")); [pap, nc, resp] = await Promise.all([import("../lib/papelera"), import("../lib/no-contratadas"), import("../lib/respaldo")]); });
after(() => cerrar());
const huella = async () => { const { Papelera, ...r } = resp.huellas(await resp.leerBase(db)); void Papelera; return r; };

test("papelera: un cliente completo va y vuelve idéntico, con ids y vínculos", async () => {
  const m = await marca(db);
  const n = await db.notificacion.create({ data: { expedienteId: m.id, tipo: "ANTERIORIDAD", fechaNotificacion: dia("2027-01-01"), fechaLimite: dia("2027-05-01") } });
  await db.servicio.create({ data: { expedienteId: m.id, tipo: "CONTESTACION", costo: 3200, pagado: 100, notificacionId: n.id } });
  await db.evento.create({ data: { expedienteId: m.id, titulo: "Prueba", fecha: dia("2027-01-02") } });
  await db.notaMarca.create({ data: { expedienteId: m.id, texto: "Nota" } });
  const antes = await huella();
  const movidos = await pap.eliminar(db, [{ modelo: "Cliente", ids: [m.clienteId] }], { tipo: "CLIENTE", titulo: "Prueba", autor: "yo" });
  assert.equal(movidos, 6);
  assert.equal(await db.cliente.count({ where: { id: m.clienteId } }), 0);
  const p = await db.papelera.findFirstOrThrow({ where: { titulo: "Prueba" } });
  await pap.restaurar(db, p.id);
  await db.evento.deleteMany({ where: { titulo: "Marca restaurada de la papelera" } }); // el único rastro nuevo
  assert.deepEqual(await huella(), antes);
});

test("papelera: si el expediente se volvió a crear, avisa y no sobrescribe; y quita el registro en Omitido al restaurar", async () => {
  const m = await marca(db);
  await db.omitido.create({ data: { clave: `EXP:${m.numeroExpediente}`, denominacion: m.denominacion } as never }).catch(() => db.omitido.create({ data: { clave: `EXP:${m.numeroExpediente}` } as never }));
  await pap.eliminar(db, [{ modelo: "Expediente", ids: [m.id] }], { tipo: "MARCA", titulo: "Repetida", omitidos: [`EXP:${m.numeroExpediente}`] });
  const p = await db.papelera.findFirstOrThrow({ where: { titulo: "Repetida" } });
  const otra = await marca(db, { numeroExpediente: m.numeroExpediente });
  await assert.rejects(pap.restaurar(db, p.id), /ya existe otro registro/);
  assert.equal(await db.papelera.count({ where: { id: p.id } }), 1);
  await db.expediente.delete({ where: { id: otra.id } });
  await pap.restaurar(db, p.id);
  assert.equal(await db.omitido.count({ where: { clave: `EXP:${m.numeroExpediente}` } }), 0);
});

test("papelera: si el borrado falla, no se borra ni se guarda nada", async () => {
  const m = await marca(db);
  const antes = await db.papelera.count();
  await assert.rejects(pap.eliminar(db, [{ modelo: "Expediente", ids: [m.id] }], { tipo: "MARCA", titulo: "Falla" }, async () => { throw new Error("a la mitad"); }));
  assert.equal(await db.expediente.count({ where: { id: m.id } }), 1);
  assert.equal(await db.papelera.count(), antes);
});

const auditada = (expediente: string, x: object = {}) => ({ expediente, denominacion: `NC ${expediente}`, registro: null, clase: 25, tipoSolicitud: "REGISTRO DE MARCA", tipoMarca: "NOMINATIVA", encontradaComo: [{ como: "TITULAR", nombre: "PERSONA PRUEBA" }], estatus: "En trámite", tono: "azul", categoria: "PROCESO", fechaPresentacion: null, fechaConcesion: null, vigencia: null, ...x });
const auditoria = (clienteId: string, marcas: object[], creado: string) =>
  db.auditoria.create({ data: { clienteId, nombres: '["PERSONA PRUEBA"]', estado: "LISTA", creado: dia(creado), terminado: dia(creado), resultado: JSON.stringify({ busquedas: [], marcas }) } as never });

test("no contratadas: dos auditorías no duplican, la que falta se conserva, y no cuentan como administradas", async () => {
  const m = await marca(db);
  const cuantas = [await db.expediente.count(), await db.servicio.count()];
  await auditoria(m.clienteId, [auditada("4000001"), auditada("4000002"), auditada(m.numeroExpediente!), auditada("sin número")], "2027-01-01");
  const vista = await nc.registrarNoContratadas(db, { aplicar: false });
  assert.equal(await db.marcaNoContratada.count(), 0, "la vista previa no guarda");
  const plan = await nc.registrarNoContratadas(db, { aplicar: true });
  assert.deepEqual([plan.nuevas, plan.administradas, plan.porRevisar], [vista.nuevas, vista.administradas, vista.porRevisar]);
  assert.deepEqual([plan.nuevas, plan.administradas, plan.porRevisar], [3, 1, 1]);
  await auditoria(m.clienteId, [auditada("04000001", { estatus: "Abandonada", categoria: "PERDIDA" })], "2027-02-01");
  await nc.registrarNoContratadas(db, { aplicar: true });
  const todas = await db.marcaNoContratada.findMany({ orderBy: { clave: "asc" } });
  assert.equal(todas.length, 3);
  assert.equal(todas.find((x) => x.expediente === "4000001")!.estatus, "Abandonada");
  assert.ok(todas.some((x) => x.expediente === "4000002"));
  assert.deepEqual([await db.expediente.count(), await db.servicio.count()], cuantas);
  await db.auditoria.deleteMany();
  assert.equal(await db.marcaNoContratada.count(), 3, "borrar la auditoría no borra sus marcas");
});

test("no contratadas: al contratarla se vuelve administrada, conserva su historial y no se puede contratar dos veces", async () => {
  const x = await db.marcaNoContratada.findFirstOrThrow({ where: { expediente: "4000002" }, include: { historial: true } });
  await nc.reflejarResultado(db, { expediente: "4000002", resultado: "COTIZACION", comentario: "Le interesa", autora: "Vendedora" });
  assert.equal((await db.marcaNoContratada.findUniqueOrThrow({ where: { id: x.id } })).seguimiento, "INTERESADO");
  const r = await nc.contratar(db, x.id, { servicio: "CONTESTACION", costo: 3200, pagado: 0, fecha: dia("2027-03-01") }, "yo");
  assert.equal(r.yaExistia, false);
  assert.ok((await db.evento.count({ where: { expedienteId: r.expedienteId, titulo: { startsWith: "Antes de contratarla" } } })) >= x.historial.length);
  assert.equal((await db.servicio.findUniqueOrThrow({ where: { id: r.servicioId } })).estadoTrabajo, "PENDIENTE");
  await assert.rejects(nc.contratar(db, x.id, { servicio: "CONTESTACION", costo: 1, pagado: 0, fecha: dia("2027-03-01") }, "yo"));
  const dudosa = await db.marcaNoContratada.findFirstOrThrow({ where: { revisar: { not: null } } });
  await assert.rejects(nc.contratar(db, dudosa.id, { servicio: "REGISTRO", costo: 1, pagado: 0, fecha: dia("2027-03-01") }, "yo"), /revisión manual/);
});

test("contactos: un bloque completo va a la papelera con sus llamadas, la venta se conserva, y todo vuelve ligado", async () => {
  const v = await db.vendedora.create({ data: { nombre: "Vendedora Prueba", passwordHash: "x" } as never });
  const carga = await db.cargaContactos.create({ data: { vendedoraId: v.id, dia: dia("2027-03-01"), origen: "EXCEL", cuantos: 2 } as never });
  const leads = await Promise.all([1, 2].map((i) => db.lead.create({ data: { vendedoraId: v.id, nombre: `Contacto ${i}`, telefono: "5500000000", asignadoEl: dia("2027-03-01"), cargaId: carga.id } })));
  await db.llamada.create({ data: { vendedoraId: v.id, leadId: leads[0].id, contesto: true, resultado: "CONTESTO" } as never });
  const venta = await db.ventaVendedora.create({ data: { vendedoraId: v.id, leadId: leads[0].id, clienteNombre: "Contacto 1", fechaCobro: dia("2027-03-02") } as never });
  const antes = await huella();
  await pap.eliminar(db, [{ modelo: "Lead", ids: leads.map((l) => l.id) }], { tipo: "CONTACTO", titulo: "Bloque" });
  assert.deepEqual([await db.lead.count(), await db.llamada.count(), await db.ventaVendedora.count()], [0, 0, 1]);
  assert.equal((await db.ventaVendedora.findUniqueOrThrow({ where: { id: venta.id } })).leadId, null);
  await pap.restaurar(db, (await db.papelera.findFirstOrThrow({ where: { titulo: "Bloque" } })).id);
  const despues = await huella();
  for (const t of ["Lead", "Llamada"]) assert.equal(despues[t], antes[t], t);
  assert.equal((await db.ventaVendedora.findUniqueOrThrow({ where: { id: venta.id } })).leadId, leads[0].id);
});
