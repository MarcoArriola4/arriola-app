// Reglas sin base de datos: estatus único, pendientes en sus límites, vendedoras, sesión y respaldo cifrado.
import assert from "node:assert/strict";
import { test } from "node:test";
import { reporteParaCliente } from "../lib/auditoria-cliente";
import type { MarcaAuditada } from "../lib/marcanet/auditoria";
import { ESTATUS, estatusDe, estatusDeAuditada, textoAuditada, type DatosEstatus } from "../lib/estatus";
import { evaluar, type MarcaPendiente, type ServicioPendiente } from "../lib/pendientes";
import { normalizarExpediente } from "../lib/no-contratadas";
import { atraso, esCotizacion, esInteres } from "../lib/seguimiento";
import { calcularFechaLimite } from "../lib/plazos";
import { abrirRespaldo, cifrarRespaldo, huellas, porBorrar } from "../lib/respaldo";
import { esSesionPanel } from "../lib/sesion";
import { enlaceWhats } from "../lib/telefono";

const dia = (s: string) => new Date(`${s}T00:00:00Z`);
const HOY = new Date("2027-03-10T18:00:00Z"); // mediodía en la Ciudad de México
const mas = (n: number) => new Date(dia("2027-03-10").getTime() + n * 864e5);
const sinInhabiles = new Set() as unknown as Parameters<typeof evaluar>[2];
const M: MarcaPendiente = { tipo: "MARCA", numeroExpediente: "3000001", numeroRegistro: null, fechaConcesion: null, fechaVigencia: null, desistio: null, marcanetSync: null, marcanetIntento: null, marcanetError: null, notificaciones: [], tramitesImpi: [], promocionesImpi: [] };
const S: ServicioPendiente = { tipo: "REGISTRO", estadoTrabajo: "PENDIENTE", fechaContratacion: dia("2027-03-10"), creado: HOY, notificacionId: null, presentadoEl: null, confirmadoImpi: null, cierreManual: null, notificacion: null };
const E: DatosEstatus = { tipo: "MARCA", etapa: "EN_TRAMITE", etapaManual: false, desistio: null, juicioNulidad: null, numeroRegistro: null, fechaConcesion: null, fechaVigencia: null, ultimoEstatus: null, marcanetSync: HOY, tramitesImpi: [], servicios: [] };
const oficio = (fechaLimite: Date, x: object = {}) => ({ id: "n1", tipo: "ANTERIORIDAD", estado: "EN_TRABAJO", numeroOficio: "20270001", fechaNotificacion: dia("2027-01-10"), fechaLimite, fechaLimiteRevision: null, pendienteNotificar: false, ...x }) as unknown as NonNullable<ServicioPendiente["notificacion"]>;

test("estatus: cada caso da uno solo y conserva sus matices", () => {
  const id = (x: Partial<DatosEstatus>) => estatusDe({ ...E, ...x }, HOY);
  assert.equal(id({}).id, "EN_TRAMITE");
  assert.equal(id({ etapa: "CONFIRMA_ACTO" }).id, "NEGATIVA");
  assert.match(id({ etapa: "CONFIRMA_ACTO" }).matiz!, /confirma el acto/);
  assert.equal(id({ desistio: dia("2027-01-01"), etapa: "CONCEDIDA" }).matiz, "Ya no quiere continuar");
  assert.equal(id({ etapa: "NEGATIVA", juicioNulidad: dia("2027-01-01") }).id, "EN_RECURSO");
  // Concedida en 2015: no requiere la declaración de los 3 años; vence solo con la vigencia de MARCanet
  assert.equal(id({ etapa: "CONCEDIDA", fechaConcesion: dia("2015-01-01") }).id, "REGISTRADA");
  assert.equal(id({ etapa: "CONCEDIDA", fechaConcesion: dia("2015-01-01") }).faltaVigencia, true);
  assert.equal(id({ etapa: "CONCEDIDA", fechaConcesion: dia("2015-01-01"), fechaVigencia: dia("2035-01-01") }).faltaVigencia, false);
  assert.equal(id({ etapa: "CONCEDIDA", fechaConcesion: dia("2020-01-01"), fechaVigencia: dia("2030-01-01") }).id, "CADUCADA"); // sin declaración de uso en su plazo
});

test("estatus manual: manda, y si MARCanet dice otra cosa se avisa hasta que se elige", () => {
  const m = { ...E, etapaManual: true, etapa: "NEGATIVA", numeroRegistro: "123", estatusImpi: "CONCEDIDA" };
  assert.equal(estatusDe(m, HOY).id, "NEGATIVA");
  assert.equal(estatusDe(m, HOY).difiere?.id, "REGISTRADA");
  assert.equal(estatusDe({ ...m, estatusImpiVisto: "CONCEDIDA" }, HOY).difiere, null);
});

test("auditoría: usa los mismos nombres de estatus", () => {
  assert.equal(estatusDeAuditada({ estatus: "Caducada: no presentó declaración de uso" }), "CADUCADA");
  assert.ok(textoAuditada({ estatus: "Abandonada" }).startsWith(ESTATUS.ABANDONADA.txt));
  assert.equal(estatusDeAuditada({ estatus: "" }), null);
});

test("pendientes · contestación: colores en sus límites (7, 30) y vencido no desaparece", () => {
  const ev = (d: number) => evaluar({ ...S, tipo: "CONTESTACION", notificacion: oficio(mas(d)) }, M, sinInhabiles, HOY);
  assert.deepEqual([-40, -1, 0, 7, 8, 30, 31].map((d) => ev(d).color), ["rojo", "rojo", "rojo", "rojo", "amarillo", "amarillo", null]);
  assert.equal(ev(-1).texto, "Vencido hace 1 día");
  assert.equal(ev(-40).situacion, "ABIERTO");
});

test("pendientes · contestación: la evidencia debe ser de ese mismo oficio", () => {
  const s = { ...S, tipo: "CONTESTACION", notificacion: oficio(mas(20)) };
  const promo = (oficioRelacionado: string) => [{ folio: "1", anio: "2027", descripcion: "CONTESTACIÓN", fechaPresentacion: dia("2027-02-01"), oficioRelacionado }];
  assert.equal(evaluar(s, { ...M, promocionesImpi: promo("99999999") }, sinInhabiles, HOY).situacion, "ABIERTO");
  assert.equal(evaluar(s, { ...M, promocionesImpi: promo("20270001") }, sinInhabiles, HOY).situacion, "FUERA");
});

test("pendientes · declaración de uso: 3 meses después del 3er aniversario", () => {
  const ev = (concesion: string, t: MarcaPendiente["tramitesImpi"] = []) => evaluar({ ...S, tipo: "DDU" }, { ...M, fechaConcesion: dia(concesion), tramitesImpi: t }, sinInhabiles, HOY);
  assert.match(ev("2024-06-01").texto, /Se puede presentar a partir del/);
  assert.equal(ev("2024-06-01").color, null);
  assert.equal(ev("2024-01-15").limite!.toISOString().slice(0, 10), "2027-04-15");
  assert.equal(ev("2023-11-01").color, "rojo"); // venció el 1 de febrero
  assert.equal(evaluar({ ...S, tipo: "DDU" }, M, sinInhabiles, HOY).faltaFecha, true);
  const d = (f: string) => [{ folio: "1", anio: "2027", descripcion: "DECLARACIÓN DE USO", fechaInicio: dia(f) }];
  assert.equal(ev("2024-01-15", d("2027-02-01")).situacion, "FUERA");
  assert.equal(ev("2024-01-15", d("2025-02-01")).situacion, "ABIERTO"); // de otro periodo
});

test("pendientes · renovación: 6 meses antes y 6 después, solo con la vigencia de MARCanet", () => {
  const ev = (vigencia: Date | null) => evaluar({ ...S, tipo: "RENOVACION" }, { ...M, fechaConcesion: dia("2017-01-01"), fechaVigencia: vigencia }, sinInhabiles, HOY);
  assert.equal(ev(null).faltaFecha, true);
  assert.match(ev(mas(250)).texto, /a partir del/);
  assert.equal(ev(mas(100)).color, null);
  assert.equal(ev(mas(30)).color, "amarillo");
  const gracia = ev(mas(-20));
  assert.equal(gracia.color, "rojo");
  assert.match(gracia.plazo!, /6 meses posteriores/);
  assert.match(ev(mas(-220)).texto, /Vencido hace/);
});

test("pendientes · registro nuevo: amarillo a los 7 días, rojo a los 15; sale con su expediente", () => {
  const ev = (d: number) => evaluar({ ...S, fechaContratacion: mas(-d) }, { ...M, numeroExpediente: null }, sinInhabiles, HOY).color;
  assert.deepEqual([0, 6, 7, 14, 15, 90].map(ev), [null, null, "amarillo", "amarillo", "rojo", "rojo"]);
  const hecho = { ...S, estadoTrabajo: "HECHO", presentadoEl: HOY };
  assert.equal(evaluar(hecho, { ...M, numeroExpediente: null }, sinInhabiles, HOY).situacion, "SIN_CONFIRMAR");
  assert.equal(evaluar(hecho, M, sinInhabiles, HOY).situacion, "FUERA");
});

test("pendientes: marcado presentado sin evidencia sigue visible; el cierre con motivo lo saca", () => {
  const s = { ...S, tipo: "CONTESTACION", estadoTrabajo: "HECHO", presentadoEl: HOY, notificacion: oficio(mas(5)) };
  assert.equal(evaluar(s, M, sinInhabiles, HOY).situacion, "SIN_CONFIRMAR");
  assert.equal(evaluar({ ...s, cierreManual: HOY }, M, sinInhabiles, HOY).situacion, "FUERA");
});

test("vendedoras: atrasado a los 3 días sin fecha, o cuando pasa su fecha", () => {
  const L = { estado: "CONTESTO", cotizacion: false, volverLlamar: null as Date | null, ultimaLlamada: new Date(HOY.getTime() - 3 * 864e5), asignadoEl: HOY };
  assert.ok(atraso(L, 3, HOY));
  assert.equal(atraso({ ...L, ultimaLlamada: new Date(HOY.getTime() - 2.9 * 864e5) }, 3, HOY), null);
  assert.equal(atraso({ ...L, volverLlamar: new Date(HOY.getTime() + 1) }, 3, HOY), null);
  assert.equal(atraso({ ...L, volverLlamar: HOY }, 3, HOY)?.porFecha, true);
  assert.equal(atraso({ ...L, estado: "NO_INTERESA" }, 3, HOY), null);
  assert.ok(esInteres(L) && !esCotizacion(L));
  assert.ok(esCotizacion({ ...L, cotizacion: true }) && !esInteres({ ...L, cotizacion: true }));
});

test("sesión: la de una vendedora nunca vale en el panel del administrador", () => {
  assert.equal(esSesionPanel({ id: "u1", rol: "ADMIN" }), true);
  assert.equal(esSesionPanel({ vid: "v1", tipo: "vendedora" }), false);
  assert.equal(esSesionPanel({ id: "u1", vid: "v1" }), false);
  assert.equal(esSesionPanel({}), false);
});

test("respaldo: cifrado ida y vuelta, no abre con otra clave ni alterado, y retención", () => {
  const datos = { Cliente: [{ id: "a", nombre: "Peña Ñandú", creado: dia("2027-01-01").toISOString() }] };
  const clave = "clave-inventada-de-prueba-0123456789";
  const f = cifrarRespaldo(datos, clave);
  assert.ok(!f.toString("latin1").includes("Peña"));
  assert.deepEqual(huellas(abrirRespaldo(f, clave)), huellas(datos));
  assert.throws(() => abrirRespaldo(f, clave + "x"));
  const roto = Buffer.from(f); roto[roto.length - 5] ^= 1;
  assert.throws(() => abrirRespaldo(roto, clave));
  assert.deepEqual(porBorrar(["2027-03-10", "2027-02-20", "2027-01-15", "2027-01-01", "2025-12-01"], "2027-03-10").sort(), ["2025-12-01", "2027-01-15"]);
});

test("números de expediente y teléfonos", () => {
  assert.equal(normalizarExpediente("Exp. 03412345"), "3412345");
  assert.equal(normalizarExpediente("3412345 y 3412346 A"), null);
  assert.equal(normalizarExpediente(null), null);
  assert.equal(enlaceWhats("55 1234 5678 / 55 0000 0000"), "https://wa.me/525512345678");
  assert.equal(enlaceWhats("123"), null);
});

test("los plazos de la auditoría son los mismos de la app: descuentan inhábiles; la negativa va en días naturales", async () => {
  const { limiteOficio, usarInhabiles } = await import("../lib/cumplimiento");
  const inh = new Set(["2026-11-16", "2026-11-18"]);
  usarInhabiles(inh);
  const n = new Date("2026-11-13T00:00:00Z"); // viernes
  assert.equal(limiteOficio("REQ_PAGO", n)!.toISOString().slice(0, 10), "2026-11-24"); // 17, 19, 20, 23, 24
  assert.equal(limiteOficio("ANTERIORIDAD", new Date("2026-07-16T00:00:00Z"))!.toISOString().slice(0, 10), "2026-11-17"); // el 16 es inhábil
  assert.equal(limiteOficio("NEGATIVA", n)!.toISOString().slice(0, 10), "2026-12-13"); // 15 + 15 naturales
  assert.equal(calcularFechaLimite("NEGATIVA", n, inh).toISOString().slice(0, 10), "2026-12-13");
  for (const t of ["REQ_PAGO", "CONFIRMA_ACTO", "ANTERIORIDAD", "NEGATIVA"]) assert.equal(+limiteOficio(t, n)!, +calcularFechaLimite(t, n, inh));
});

test("reporte para cliente: solo lo importante, lo urgente primero, sin textos internos", () => {
  const m = (denominacion: string, x: Partial<MarcaAuditada>) => ({ denominacion, expediente: denominacion, registro: null, clase: "25", tipoMarca: "", encontradaComo: [{ como: "TITULAR", nombre: "ANA" }], estatus: "", tono: "verde", ultimo: null, fechaPresentacion: null, fechaConcesion: null, vigencia: null, enApp: null, ...x }) as MarcaAuditada;
  const G = { categoria: "GANADA" as const, vigencia: "2033-05-02T00:00:00.000Z", estatus: "Registrada · vigente hasta 02 may 2033", renovacion: { texto: "Vigente hasta 02/05/2033", tono: "verde" as const } };
  const P = { categoria: "PROCESO" as const };
  const r = reporteParaCliente({ busquedas: [], marcas: [
    m("A", { ...G, ddu: { texto: "Declaración de uso: le toca del 02/05/2027 al 02/08/2027", tono: "azul" } }),
    m("B", { ...G, ddu: { texto: "Declaración de uso POR PRESENTAR: vence el 04/01/2027", tono: "ambar" } }),
    m("C", { ...G, ddu: { texto: "Declaración de uso presentada en tiempo (01/06/2025)", tono: "verde" } }),
    m("D", { ...P, estatus: "Oficio por contestar (en plazo)", tono: "ambar", contestaciones: [{ texto: "Se le cita anterioridad (notificado 10/11/2026): por contestar, vence el 10/03/2027", tono: "ambar" }] }),
    m("E", { ...P, estatus: "No se pudo consultar", tono: "gris", error: "x" }),
    m("F", { categoria: "PERDIDA", estatus: "Caducada (no se presentó la declaración de uso en el plazo)", tono: "gris", enApp: { id: "1", clienteId: "2" } }),
  ] });
  const f = Object.fromEntries(r.grupos.flatMap((g) => g.secciones).flatMap((s) => s.filas).map((x) => [x.marca, { ...x, sigue: x.sigue.replaceAll("\u00a0", " ") }]));
  assert.deepEqual(r.grupos[0].secciones[0].filas.map((x) => x.marca), ["B", "A", "C"]);
  assert.equal(f.A.sigue, "Declaración de uso: del 2 may 2027 al 2 ago 2027");
  assert.equal(f.B.sigue, "Presentar la declaración de uso a más tardar el 4 ene 2027");
  assert.equal(f.C.sigue, "Renovar antes del 2 may 2033");
  assert.equal(f.D.sigue, "El IMPI señaló una marca parecida; responder a más tardar el 10 mar 2027");
  assert.equal(f.E.estatus, "Por confirmar");
  assert.equal(f.F.estatus, "Caducada");
  assert.deepEqual(r.grupos.map((g) => [g.titular, g.total]), [["ANA", 6]]);
  assert.equal(r.atencion, 2);
  assert.equal(r.avisos.length, 2);
  assert.doesNotMatch(JSON.stringify([r.grupos, r.glosario]), /contratada|undefined|sugerimos|MARCanet/i);
});

test("reporte para cliente: todas las marcas van bajo su titular del IMPI, sin huecos", () => {
  const m = (expediente: string, titular: string | null, como: "TITULAR" | "APODERADO", nombre: string) => ({ denominacion: expediente, expediente, registro: null, clase: "25", tipoMarca: "", titular, encontradaComo: [{ como, nombre }], estatus: "En trámite ante el IMPI", tono: "azul", categoria: "PROCESO", ultimo: null, fechaPresentacion: null, fechaConcesion: null, vigencia: null, enApp: null }) as MarcaAuditada;
  const r = reporteParaCliente({ busquedas: [], marcas: [
    m("1", "ANA LOPEZ MARTÍNEZ", "APODERADO", "OTRO"),
    m("2", null, "TITULAR", "ANA LOPEZ MARTINEZ"),
    m("3", "ANA LOPEZ MARTÍNEZ , LUIS PEREZ", "APODERADO", "ANA LOPEZ MARTINEZ"),
    m("4", "LUIS PEREZ, ANA LOPEZ MARTINEZ", "APODERADO", "ANA LOPEZ MARTINEZ"),
    m("5", "MODA NORTE, S.A. DE C.V.", "APODERADO", "ANA LOPEZ MARTINEZ"),
    m("6", null, "APODERADO", "ANA LOPEZ MARTINEZ"),
  ] });
  assert.deepEqual(r.grupos.map((g) => [g.titular, g.secciones.flatMap((s) => s.filas.map((f) => f.expediente)).join()]), [
    ["ANA LOPEZ MARTÍNEZ", "1,2"], ["ANA LOPEZ MARTÍNEZ y LUIS PEREZ", "3,4"], ["MODA NORTE, S.A. DE C.V.", "5"], ["Titular por confirmar", "6"],
  ]);
  assert.match(r.avisos.join(), /Titular por confirmar.*6 \(6\)/);
});
