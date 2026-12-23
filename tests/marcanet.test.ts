// Consultas a MARCanet simuladas: lo incompleto, el captcha, la cuota y la falta de conexión no cambian ningún dato.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { PrismaClient } from "@prisma/client";
import { baseNueva, dia, marca, respuesta } from "./base";

let db: PrismaClient, cerrar: () => Promise<void>;
let sinc: typeof import("../lib/marcanet/sincronizar"), consulta: typeof import("../lib/marcanet/consulta");
const NADA = new Set() as never;
const real = globalThis.fetch;
// Las pausas de cortesía con MARCanet no hacen falta con respuestas simuladas (solo aquí; la app las conserva)
const reloj = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number, ...a: unknown[]) => reloj(f, ms === 3000 || ms === 5000 ? 0 : ms, ...(a as []))) as typeof setTimeout;
before(async () => { ({ db, cerrar } = await baseNueva("marcanet")); sinc = await import("../lib/marcanet/sincronizar"); consulta = await import("../lib/marcanet/consulta"); });
after(async () => { globalThis.fetch = real; await cerrar(); });

const foto = async (id: string) => {
  const { marcanetError, marcanetIntento, actualizado, ...e } = await db.expediente.findUniqueOrThrow({ where: { id }, include: { oficiosImpi: true, promocionesImpi: true, tramitesImpi: true, notificaciones: true, servicios: true, eventos: true } });
  void marcanetError; void marcanetIntento; void actualizado;
  return JSON.stringify(e);
};
const VS = '<input name="javax.faces.ViewState" value="x1"/>';
const ficha = (n: string) => `<html><body><form>${VS}<label>Número de expediente</label><span>${n}</span><label>Denominación</label><span>PRUEBA</span><label>Fecha de vigencia</label><span>01/02/2035</span>
<table><tbody id="frmDetalleExp:dtTblTramitesId_data"><tr><td><button id="frmDetalleExp:dtTblTramitesId:0:viewDetailBtn"></button></td><td>1</td><td>2027</td><td>SOLICITUD DE REGISTRO DE MARCA</td><td>01/01/2027</td><td></td></tr></tbody></table></form></body></html>`;
const OFICIOS = '<?xml version="1.0"?><partial-response><changes><update><![CDATA[<form id="frmDlgDicProm"><table></table></form>]]></update></changes></partial-response>';
/** Contesta en orden: abrir la búsqueda, buscar, ficha, oficios. */
function simular(n: string, x: { buscar?: string; ficha?: string; oficios?: string } = {}) {
  const orden = [VS, x.buscar ?? '<partial-response><redirect url="/marcanet/detalle"/></partial-response>', x.ficha ?? ficha(n), x.oficios ?? OFICIOS];
  let i = 0;
  globalThis.fetch = (async () => new Response(orden[Math.min(i++, 3)])) as typeof fetch;
}

test("respuesta completa: se lee, con la vigencia tal cual la da MARCanet", async () => {
  simular("3000999");
  const r = await consulta.consultarMarcanet("3000999");
  assert.ok(r.fechaVigencia);
  assert.equal(r.fechaVigencia.getUTCFullYear(), 2035);
});

test("fallas: ficha cortada, oficios cortados, captcha, otro expediente y formato inesperado no tocan los datos", async () => {
  const m = await marca(db, { fechaVigencia: dia("2034-01-01"), marcanetSync: dia("2027-01-01") });
  const n = m.numeroExpediente!;
  const antes = await foto(m.id);
  const casos: [string, Parameters<typeof simular>[1]][] = [
    ["ficha cortada", { ficha: ficha(n).slice(0, -20) }],
    ["sin tabla de trámites", { ficha: ficha(n).replace("dtTblTramitesId_data", "otra") }],
    ["oficios cortados", { oficios: OFICIOS.slice(0, 80) }],
    ["captcha", { ficha: "<html>Resuelve el captcha</html>" }],
    ["otro expediente", { ficha: ficha("1111111") }],
    ["formato inesperado", { buscar: "<html>Mantenimiento</html>" }],
  ];
  for (const [nombre, x] of casos) {
    simular(n, x);
    await db.expediente.update({ where: { id: m.id }, data: { marcanetIntento: null } });
    const r = await sinc.sincronizarMarcanet({ db, modo: "PRUEBA", expedientes: [m] });
    assert.equal(r.errores, 1, nombre);
    assert.equal(await foto(m.id), antes, nombre);
    const e = await db.expediente.findUniqueOrThrow({ where: { id: m.id } });
    assert.ok(e.marcanetError && e.marcanetIntento, nombre);
    assert.equal(e.marcanetSync!.getTime(), dia("2027-01-01").getTime(), `${nombre}: la última correcta no se mueve`);
  }
  assert.equal(await db.revisionMarca.count({ where: { expedienteId: m.id, ok: false } }), casos.length);
});

test("una falla no bloquea la cola: avanza por último intento; sin conexión sigue pendiente", async () => {
  const [a, b] = [await marca(db), await marca(db)];
  await sinc.anotarFalla(db, a.id, "MARCanet respondió incompleto");
  await sinc.anotarFalla(db, b.id, "fetch failed");
  const desde = new Date(Date.now() - 60000);
  assert.equal(sinc.faltaRevisar(await db.expediente.findUniqueOrThrow({ where: { id: a.id } }), desde), false);
  assert.equal(sinc.faltaRevisar(await db.expediente.findUniqueOrThrow({ where: { id: b.id } }), desde), true);
});

test("todo o nada: si falla a la mitad, no queda nada de esa marca", async () => {
  const m = await marca(db);
  const antes = await foto(m.id);
  const malo = { descripcion: "CITA A PAGO", numero: "20270010", fechaOficio: new Date("fecha mala"), estadoNotificacion: "", fechaNotificacion: null, tramite: "SOLICITUD DE REGISTRO" };
  const r = respuesta(m.numeroExpediente!, { numeroRegistro: "777", tramites: [{ folio: "1", anio: "2027", descripcion: "SOLICITUD DE REGISTRO", fechaInicio: dia("2027-01-01"), fechaConclusion: null }], oficios: [malo] });
  await assert.rejects(sinc.guardarConsulta(db, m.id, r as never, NADA));
  assert.equal(await foto(m.id), antes);
});

test("concesión: el estatus manual no se sobrescribe, se anota la diferencia; el automático sí cambia y deja historial", async () => {
  const manual = await marca(db, { etapa: "NEGATIVA", etapaManual: true });
  const auto = await marca(db);
  const datos = { numeroRegistro: "888", fechaConcesion: dia("2027-01-05"), fechaVigencia: dia("2037-01-05") };
  for (const m of [manual, auto]) await sinc.guardarConsulta(db, m.id, respuesta(m.numeroExpediente!, datos) as never, NADA);
  const [x, y] = [await db.expediente.findUniqueOrThrow({ where: { id: manual.id } }), await db.expediente.findUniqueOrThrow({ where: { id: auto.id }, include: { eventos: true } })];
  assert.equal(x.etapa, "NEGATIVA");
  assert.equal(x.estatusImpi, "CONCEDIDA");
  assert.equal(y.etapa, "CONCEDIDA");
  assert.ok(await db.evento.count({ where: { expedienteId: auto.id, autor: "MARCanet", titulo: { startsWith: "Estatus:" } } }));
});

test("vigencia: una consulta que no la trae no borra la que había; repetir la consulta no duplica", async () => {
  const m = await marca(db, { etapa: "CONCEDIDA", fechaVigencia: dia("2036-05-05") });
  const oficio = { descripcion: "CITA A PAGO", numero: "20270020", fechaOficio: dia("2027-01-01"), estadoNotificacion: "Notificado", fechaNotificacion: dia("2027-01-10"), tramite: "SOLICITUD DE REGISTRO" };
  for (let i = 0; i < 2; i++) await sinc.guardarConsulta(db, m.id, respuesta(m.numeroExpediente!, { oficios: [oficio] }) as never, NADA);
  assert.equal((await db.expediente.findUniqueOrThrow({ where: { id: m.id } })).fechaVigencia!.getTime(), dia("2036-05-05").getTime());
  assert.equal(await db.oficioImpi.count({ where: { expedienteId: m.id } }), 1);
});
