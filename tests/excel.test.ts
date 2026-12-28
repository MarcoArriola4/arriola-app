// Comparar el Excel de pagos con la app: detecta lo que falta, no propone lo que ya está y solo cambia lo aprobado.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import ExcelJS from "exceljs";
import type { PrismaClient } from "@prisma/client";
import { baseNueva, dia, marca } from "./base";

let db: PrismaClient, cerrar: () => Promise<void>, m: typeof import("../lib/comparar-excel");
before(async () => { ({ db, cerrar } = await baseNueva("excel")); process.env.CREDENTIALS_KEY = "a".repeat(64); m = await import("../lib/comparar-excel"); });
after(() => cerrar());

type F = { n?: number | null; cliente: string; marca: string; id?: number; tel?: string; fecha?: string; costo?: number; pago?: string | number; verde?: "I" | "IJ"; h?: string; acceso?: string };
async function excel(filas: F[]) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Pagos");
  filas.forEach((f, i) => {
    const r = ws.getRow(6 + i), verde: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00FF00" } };
    if (f.n !== null) r.getCell(2).value = f.n ?? i + 1;
    r.getCell(3).value = f.cliente; r.getCell(4).value = f.marca; r.getCell(5).value = f.id ?? null; r.getCell(6).value = f.tel ?? null;
    r.getCell(7).value = f.fecha ? dia(f.fecha) : null; r.getCell(8).value = f.h ?? null; r.getCell(9).value = f.costo ?? null; r.getCell(10).value = f.pago ?? null; r.getCell(26).value = f.acceso ?? null;
    if (f.verde) r.getCell(9).fill = verde;
    if (f.verde === "IJ") r.getCell(10).fill = verde;
  });
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
const subir = async (filas: F[]) => m.registrarComparacion(db, await excel(filas), "pagos.xlsx", "Prueba");
const lista = () => db.revisionExcel.findMany({ where: { estado: "PENDIENTE" }, orderBy: { fila: "asc" } });
const conteos = async () => [await db.cliente.count(), await db.expediente.count(), await db.servicio.count()];
const limpiar = async () => { await db.revisionExcel.deleteMany(); await db.servicio.deleteMany(); await db.expediente.deleteMany(); await db.cliente.deleteMany(); };

test("marca nueva con dos cobros: comparar no cambia nada; aprobar crea cliente, marca y cobros una sola vez; al volver a subir ya no falta nada", async () => {
  await limpiar();
  const x: F[] = [
    { cliente: "ANA PRUEBA LÓPEZ / EMPRESA UNO", marca: "SOLECITO", id: 3999001, tel: "5511112222", fecha: "2026-11-03", costo: 3700, pago: 3700, verde: "I", acceso: "ana@ejemplo.com / secreta1" },
    { cliente: "ANA PRUEBA LÓPEZ / EMPRESA UNO", marca: "SOLECITO", id: 3999001, fecha: "2026-12-01", costo: 3200, pago: "si", verde: "IJ", h: "Hacer Ant 20/11/2026" },
  ];
  const antes = await conteos();
  assert.equal((await subir(x)).porRevisar, 2);
  assert.deepEqual(await conteos(), antes);
  const l = await lista();
  assert.ok(l.every((d) => d.tipo === "MARCA" && !d.datos.includes("secreta1")));
  for (const d of l) await m.aprobarDiferencia(db, d.id, "Prueba");
  await assert.rejects(m.aprobarDiferencia(db, l[0].id, "Prueba"), /ya se revisó/);
  const e = await db.expediente.findUniqueOrThrow({ where: { numeroExpediente: "3999001" }, include: { cliente: true, servicios: { orderBy: { fechaContratacion: "asc" } } } });
  assert.deepEqual([e.cliente.nombre, e.cliente.telefono, e.etapa], ["ANA PRUEBA LÓPEZ", "5511112222", "EN_TRAMITE"]);
  assert.deepEqual(e.servicios.map((s) => [s.tipo, s.costo, s.pagado, s.estadoPago]), [["REGISTRO", 7400, 3700, "PARCIAL"], ["CONTESTACION", 3200, 3200, "PAGADO"]]);
  assert.equal((await subir(x)).porRevisar, 0);
});

test("servicio que falta y pago distinto: solo se propone lo que el Excel tiene de más; si la app va más adelante, manda la app", async () => {
  await limpiar();
  const e = await marca(db, { denominacion: "LUNITA", numeroExpediente: "3999002" });
  const cliente = (await db.cliente.findUniqueOrThrow({ where: { id: e.clienteId } })).nombre, base = { cliente, marca: "LUNITA", id: 3999002 };
  const s = (fecha: string, costo: number, pagado: number) => db.servicio.create({ data: { expedienteId: e.id, tipo: "REGISTRO", fechaContratacion: dia(fecha), costo, pagado } });
  const debe = await s("2026-10-01", 7400, 3700);
  await s("2026-10-05", 3200, 3200);
  const r = await subir([
    { ...base, fecha: "2026-10-01", costo: 3700, pago: 3700, verde: "IJ" }, // en el Excel ya pagó todo
    { ...base, fecha: "2026-10-05", costo: 3200 }, // en la app ya está pagado
    { ...base, fecha: "2026-12-10", costo: 2500, pago: "si", verde: "IJ", h: "DDU" }, // no está
  ]);
  assert.deepEqual([r.porRevisar, r.appConMas], [2, 1]);
  const [pago, falta] = await lista();
  assert.deepEqual([pago.tipo, pago.servicioId, falta.tipo, falta.expedienteId], ["PAGO", debe.id, "SERVICIO", e.id]);
  await m.aprobarDiferencia(db, pago.id, "Prueba");
  await m.aprobarDiferencia(db, falta.id, "Prueba", { servicio: "RENOVACION" });
  assert.deepEqual((await db.servicio.findMany({ where: { expedienteId: e.id }, orderBy: { fechaContratacion: "asc" } })).map((x) => [x.tipo, x.costo, x.pagado]), [["REGISTRO", 7400, 7400], ["REGISTRO", 3200, 3200], ["RENOVACION", 2500, 2500]]);
});

test("cancelar: la app no cambia y no se vuelve a proponer, aunque la fila cambie de renglón", async () => {
  await limpiar();
  const f: F = { cliente: "LUIS PRUEBA DÍAZ", marca: "NUBE", fecha: "2026-12-02", costo: 7400 };
  await subir([f]);
  const antes = await conteos();
  await db.revisionExcel.updateMany({ data: { estado: "CANCELADA" } });
  const r = await subir([{ cliente: "OTRO PRUEBA RUIZ", marca: "RAYO", fecha: "2026-12-03", costo: 7400 }, f]);
  assert.deepEqual([r.porRevisar, r.canceladas], [1, 1]);
  assert.deepEqual(await conteos(), antes);
  assert.equal((await lista())[0].denominacion, "RAYO");
});

test("mismo nombre con otro expediente es otra marca y lo avisa; si consta el cambio de número, es la misma; sin expediente en la app, lo propone", async () => {
  await limpiar();
  const a = await marca(db, { denominacion: "TIGRE", numeroExpediente: "3999010" });
  const c = (await db.cliente.findUniqueOrThrow({ where: { id: a.clienteId } })).nombre;
  await db.servicio.create({ data: { expedienteId: a.id, fechaContratacion: dia("2026-09-01"), costo: 7400, pagado: 7400 } });
  const nuevo: F = { cliente: c, marca: "TIGRE", id: 3999011, fecha: "2026-12-05", costo: 7400 };
  await subir([nuevo]);
  let [d] = await lista();
  assert.equal(d.tipo, "MARCA");
  assert.match(d.aviso!, /3999010/);
  await db.evento.create({ data: { expedienteId: a.id, fecha: new Date(), titulo: "Solicitud nueva: 3999011 → 3999010" } });
  await subir([nuevo]);
  [d] = await lista();
  assert.deepEqual([d.tipo, d.expedienteId], ["SERVICIO", a.id]);
  await db.expediente.update({ where: { id: a.id }, data: { numeroExpediente: null, etapa: "POR_PRESENTAR" } });
  await db.evento.deleteMany();
  await subir([{ ...nuevo, id: 3999012, fecha: "2026-09-01", costo: 7400, verde: "I" }]);
  [d] = await lista();
  assert.equal(d.tipo, "NUMERO");
  await m.aprobarDiferencia(db, d.id, "Prueba");
  const x = await db.expediente.findUniqueOrThrow({ where: { id: a.id } });
  assert.deepEqual([x.numeroExpediente, x.etapa], ["3999012", "EN_TRAMITE"]);
});

test("si el cobro se dio de alta a mano después de comparar, no se duplica; las filas sin identificar se avisan", async () => {
  await limpiar();
  const e = await marca(db, { denominacion: "PINO", numeroExpediente: "3999020" });
  const cliente = (await db.cliente.findUniqueOrThrow({ where: { id: e.clienteId } })).nombre;
  const r = await subir([{ cliente, marca: "PINO", id: 3999020, fecha: "2026-12-07", costo: 3200 }, { n: null, cliente: "", marca: "SIN CLIENTE", fecha: "2026-12-08", costo: 7400 }]);
  assert.deepEqual(r.sinLeer, [7]);
  const [d] = await lista();
  await db.servicio.create({ data: { expedienteId: e.id, tipo: "CONTESTACION", fechaContratacion: dia("2026-12-07"), costo: 3200 } });
  await assert.rejects(m.aprobarDiferencia(db, d.id, "Prueba"), /ya se registró/);
  assert.equal((await db.revisionExcel.findUniqueOrThrow({ where: { id: d.id } })).estado, "PENDIENTE");
  assert.equal(await db.servicio.count({ where: { expedienteId: e.id } }), 1);
});

test("pagos sin nombre de marca o sin consecutivo: se proponen; cada uno es su trámite, se puede escribir la marca, y si ya está en la app no sale", async () => {
  await limpiar();
  const c = "RITA PRUEBA MORA", x: F[] = [
    { cliente: c, marca: "", fecha: "2026-12-10", costo: 3700, pago: "Faltan $3,700", verde: "I", h: "Hacer R.A." },
    { cliente: c, marca: "", fecha: "2026-12-10", costo: 3700, pago: "Faltan $3,700", verde: "I", h: "Hacer R.A." },
    { cliente: c, marca: "", fecha: "2026-12-11", costo: 699, pago: "si", verde: "IJ", h: "TITULO" },
    { n: null, cliente: c, marca: "ROSAL", fecha: "2026-12-12", costo: 7400 },
  ];
  await subir(x);
  const l = await lista();
  assert.deepEqual(l.map((d) => JSON.parse(d.datos).servicio), ["REGISTRO", "REGISTRO", "TITULO", "REGISTRO"]);
  await m.aprobarDiferencia(db, l[0].id, "Prueba", { marca: "  CLAVEL " });
  for (const d of l.slice(1)) await m.aprobarDiferencia(db, d.id, "Prueba");
  assert.deepEqual((await db.expediente.findMany({ select: { denominacion: true } })).map((e) => e.denominacion).sort(), ["CLAVEL", "ROSAL", "Sin denominación", "Sin denominación"]);
  assert.equal(await db.cliente.count(), 1);
  assert.equal((await subir(x)).porRevisar, 0);
});

test("quién vendió: se corrige en la lista, se conserva al volver a subir, y pasa al cobro al aprobar", async () => {
  await limpiar();
  const e = await marca(db, { denominacion: "FARO", numeroExpediente: "3999030" });
  const cliente = (await db.cliente.findUniqueOrThrow({ where: { id: e.clienteId } })).nombre, base = { cliente, marca: "FARO", id: 3999030 };
  const viejo = await db.servicio.create({ data: { expedienteId: e.id, fechaContratacion: dia("2026-10-01"), costo: 7400, pagado: 3700, vendedor: "Zaira" } });
  const x: F[] = [{ ...base, fecha: "2026-10-01", costo: 7400, verde: "I" }, { ...base, fecha: "2026-12-01", costo: 3200 }, { ...base, fecha: "2026-12-02", costo: 2500 }];
  await subir(x);
  const [, b] = await lista();
  assert.equal(await m.corregirVendio(db, [b.id], "  Gabriel "), 1);
  await subir(x);
  const [p2, b2, c2] = await lista();
  assert.equal(JSON.parse(b2.datos).vendedor, "Gabriel");
  await m.aprobarDiferencia(db, p2.id, "Prueba"); // sin corregir: se queda quien estaba en la app
  await m.aprobarDiferencia(db, b2.id, "Prueba", { vendio: "Gabriel" });
  await m.aprobarDiferencia(db, c2.id, "Prueba", { vendio: "Tanya" });
  assert.equal((await db.servicio.findUniqueOrThrow({ where: { id: viejo.id } })).vendedor, "Zaira");
  assert.deepEqual((await db.servicio.findMany({ where: { expedienteId: e.id }, orderBy: { fechaContratacion: "asc" } })).map((s) => s.vendedor), ["Zaira", "Gabriel", "Tanya"]);
});
