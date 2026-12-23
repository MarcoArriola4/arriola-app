// "Qué sigue" de una marca: lo contratado sin presentar, el oficio en curso o su próximo periodo, lo que venza antes.
import { TIPOS_OFICIO, TIPOS_SERVICIO, esSigno, fmtFecha } from "./catalogos";
import { FALTA_VIGENCIA } from "./cumplimiento";
import { dduDelDespacho, type DatosEstatus, type Estatus } from "./estatus";
import { evaluar, type Evaluacion, type MarcaPendiente, type ServicioPendiente } from "./pendientes";
import { diasRestantes, esperandoImpi, estaVencida, fechaLimiteDDU, siguientePlazo, type Inhabiles } from "./plazos";

const ACTIVAS = ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"];
type Oficio = { tipo: string; estado: string; fechaNotificacion: Date; fechaLimite: Date; fechaLimiteRevision: Date | null; pendienteNotificar: boolean };
export type Marca<S extends ServicioPendiente = ServicioPendiente> = MarcaPendiente & Omit<DatosEstatus, "servicios"> & { servicios: S[]; notificaciones: Oficio[] };
export type QueSigue = { texto: string; fecha: Date | null; dias: number | null; tono: "rojo" | "ambar" | "normal" };

export function pendientesDe<S extends ServicioPendiente>(m: Marca<S>, inhabiles: Inhabiles, hoy = new Date()): { s: S; e: Evaluacion }[] {
  return m.servicios.map((s) => ({ s, e: evaluar(s, m, inhabiles, hoy) })).filter((x) => x.e.situacion !== "FUERA").sort((a, b) => a.e.orden - b.e.orden);
}

export function queSigue(m: Marca, est: Estatus, inhabiles: Inhabiles, hoy = new Date()): QueSigue {
  const cosas: QueSigue[] = [];
  const agregar = (texto: string, fecha: Date | null, forzar?: QueSigue["tono"]) => {
    const dias = fecha ? diasRestantes(fecha, hoy) : null;
    cosas.push({ texto, fecha, dias, tono: forzar ?? (dias == null ? "normal" : dias <= 7 ? "rojo" : dias <= 30 ? "ambar" : "normal") });
  };
  for (const { s, e } of pendientesDe(m, inhabiles, hoy)) {
    if (e.antiguo) continue;
    const t = s.tipo === "OTRO" ? "Otro servicio" : TIPOS_SERVICIO[s.tipo] ?? s.tipo;
    if (e.situacion === "SIN_CONFIRMAR") agregar(`${t}: ya se presentó, falta que MARCanet lo confirme`, null);
    else agregar(`Presentar ${t.toLowerCase()} · ${e.texto}`, e.limite, e.color === "rojo" ? "rojo" : e.color === "amarillo" ? "ambar" : "normal");
  }
  if (!["ABANDONADA", "CADUCADA"].includes(est.id)) {
    for (const n of m.notificaciones) {
      if (!ACTIVAS.includes(n.estado) || cosas.some((c) => c.texto.startsWith("Presentar contest"))) continue;
      const t = TIPOS_OFICIO[n.tipo] ?? n.tipo;
      if (n.pendienteNotificar) agregar(`${t}: el IMPI aún no lo notifica`, null);
      else if (esperandoImpi(n, hoy)) agregar(`${t}: en espera de la resolución del IMPI`, null);
      else if (estaVencida(n, hoy)) agregar(`${t}: venció el ${fmtFecha(n.fechaLimite)} sin contestación registrada`, n.fechaLimite);
      else { const p = siguientePlazo(n, hoy); agregar(`${n.estado === "RECIBIDA" ? "Avisar al cliente y contestar" : "Contestar"}: ${t}${p.etiqueta ? ` (${p.etiqueta.toLowerCase()})` : ""}`, p.fecha); }
    }
    if (est.id === "REGISTRADA" && esSigno(m.tipo)) {
      const contratado = (t: string) => cosas.some((c) => c.texto.startsWith(`Presentar ${(TIPOS_SERVICIO[t] ?? t).toLowerCase()}`));
      const ddu = m.fechaConcesion ? fechaLimiteDDU(m.fechaConcesion, inhabiles) : null;
      const hecha = dduDelDespacho(m) || m.tramitesImpi.some((t) => /DECLARACI[OÓ]N DE USO/i.test(t.descripcion));
      if (ddu && !hecha && !contratado("DDU")) agregar("Declaración de uso", ddu);
      if (m.fechaVigencia && !contratado("RENOVACION")) agregar("Renovación", m.fechaVigencia);
    }
  }
  const conFecha = cosas.filter((c) => c.fecha || c.tono !== "normal").sort((a, b) => (a.dias ?? 0) - (b.dias ?? 0));
  const primera = conFecha[0] ?? cosas[0];
  if (primera) return primera;
  const sin = (texto: string): QueSigue => ({ texto, fecha: null, dias: null, tono: "normal" });
  if (est.faltaVigencia) return sin(FALTA_VIGENCIA);
  if (est.id === "ABANDONADA" || est.id === "CADUCADA") return sin("Nada pendiente: ya no está vigente");
  if (est.id === "NEGATIVA") return sin("Sin trámite en curso");
  if (est.id === "POR_PRESENTAR") return sin("Falta presentar la solicitud");
  return sin("En espera del IMPI");
}
