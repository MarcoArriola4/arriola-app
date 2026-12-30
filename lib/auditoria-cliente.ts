// Reporte para entregar al cliente: sale de los mismos datos del Reporte 2, pero solo con lo que el cliente necesita saber
// de cada marca: en qué va, hasta cuándo está vigente y qué sigue. Sin recomendaciones, sin «no contratadas» ni detalle de búsquedas.
import { categoriaDe, type MarcaAuditada, type ResultadoAuditoria } from "./marcanet/auditoria";
import { CLASES_NIZA } from "./redaccion-auditoria";

export type TonoCliente = "verde" | "azul" | "ambar" | "rojo" | "gris";
export type FilaCliente = {
  marca: string;
  expediente: string;
  registro: string | null;
  clase: string; // "Clase 25 · ropa, calzado y sombrerería"
  estatus: string;
  tono: TonoCliente;
  vigencia: string | null;
  sigue: string;
  /** tiene una fecha límite corriendo */
  atencion: boolean;
};
export type SeccionCliente = { id: "GANADA" | "PROCESO" | "PERDIDA"; titulo: string; filas: FilaCliente[] };
/** Las marcas de un titular (o de los mismos cotitulares), por estatus. */
export type GrupoTitular = { titular: string; total: number; secciones: SeccionCliente[] };
export type ReporteCliente = { total: number; atencion: number; cuenta: Record<SeccionCliente["id"], number>; grupos: GrupoTitular[]; glosario: { termino: string; texto: string }[]; avisos: string[] };

const MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
/** (con espacios que no se parten: la fecha queda siempre en un renglón) */
const corta = (d: string, m: string, a: string) => `${Number(d)}\u00a0${MES[Number(m) - 1]}\u00a0${a}`;
const fechaIso = (iso: string | null) => { const x = iso?.match(/^(\d{4})-(\d\d)-(\d\d)/); return x ? corta(x[3], x[2], x[1]) : null; };
/** Fechas dd/mm/aaaa que trae un texto del Reporte 2, en orden. */
const fechasDe = (t: string) => [...t.matchAll(/(\d\d)\/(\d\d)\/(\d{4})/g)].map((x) => corta(x[1], x[2], x[3]));

type Lectura = Pick<FilaCliente, "estatus" | "tono" | "sigue" | "atencion">;

function registrada(m: MarcaAuditada): Lectura {
  const ddu = m.ddu?.texto ?? "", ren = m.renovacion?.texto ?? "", vence = fechaIso(m.vigencia);
  const urgentes: string[] = [];
  if (/^Vencida el/.test(ren)) urgentes.push(`Renovar a más tardar el ${fechasDe(ren)[1]} (periodo de gracia)`);
  if (/POR PRESENTAR/.test(ddu)) urgentes.push(`Presentar la declaración de uso a más tardar el ${fechasDe(ddu)[0]}`);
  if (/POR PRESENTAR/.test(ren)) urgentes.push(`Renovar a más tardar el ${fechasDe(ren)[0]}`);
  if (urgentes.length) return { estatus: "Registrada", tono: "ambar", sigue: urgentes.join(". "), atencion: true };
  const [ini, fin] = /le toca del/.test(ddu) ? fechasDe(ddu) : [];
  const sigue = ini ? `Declaración de uso: del ${ini} al ${fin}`
    : /^Renovación presentada/.test(ren) ? "Renovación presentada ante el IMPI"
    : vence ? `Renovar antes del ${vence}` : "Vigencia por confirmar en el IMPI";
  return { estatus: "Registrada", tono: "verde", sigue, atencion: false };
}

/** Qué pidió el IMPI, en palabras sencillas. */
function motivoOficio(t: string) {
  if (/PAGO/i.test(t)) return "El IMPI pidió un pago";
  const requisitos = /REQUISITO/i.test(t), impedimento = /IMPEDIMENTO/i.test(t), anterioridad = /ANTERIORIDAD/i.test(t);
  if (requisitos && (impedimento || anterioridad)) return `El IMPI pidió completar requisitos y señaló ${anterioridad ? "una marca parecida" : "un impedimento legal"}`;
  if (anterioridad) return "El IMPI señaló una marca parecida";
  if (impedimento) return "El IMPI señaló un impedimento legal";
  if (requisitos) return "El IMPI pidió completar requisitos";
  return "El IMPI envió un oficio";
}

function enProceso(m: MarcaAuditada): Lectura {
  const e = m.estatus, abierto = [...(m.contestaciones ?? [])].reverse().find((c) => c.tono === "ambar" && /por contestar/.test(c.texto));
  const limite = abierto ? fechasDe(abierto.texto).at(-1) : undefined;
  const l = (estatus: string, tono: TonoCliente, sigue: string): Lectura => ({ estatus, tono, sigue, atencion: false });
  if (m.error || !e || /No se pudo consultar/i.test(e)) return l("Por confirmar", "gris", "El sistema del IMPI no permitió consultarla en esta fecha");
  if (/juicio de nulidad \(presentado/i.test(e)) return l("En juicio de nulidad", "azul", "En espera de la resolución");
  if (/En recurso de revisi/i.test(e)) return l("En recurso de revisión", "azul", "Se impugnó la negativa; en espera de la resolución");
  if (/Recurso de revisi.*perdido|Negativa/i.test(e)) {
    const que = /perdido|confirmada/i.test(e) ? "El IMPI confirmó la negativa" : "El IMPI negó el registro";
    return { ...l("Negativa del IMPI", "rojo", limite ? `${que}; puede impugnarse a más tardar el ${limite}` : que), atencion: !!limite };
  }
  if (/Oficio por contestar|Con oficio/i.test(e))
    return { ...l("Requiere respuesta", "ambar", limite ? `${motivoOficio(abierto!.texto)}; responder a más tardar el ${limite}` : `${motivoOficio(e)}; falta responder`), atencion: true };
  if (/por notificar/i.test(e)) return l("En trámite", "azul", "El IMPI emitió un oficio; falta que lo notifique");
  if (/contestado/i.test(e)) return l("En trámite", "azul", "Ya se respondió al IMPI; en espera de su resolución");
  if (/^En tr[aá]mite/i.test(e)) return l("En trámite", "azul", "En espera de la resolución del IMPI");
  return l(e, m.tono, "—");
}

function perdida(m: MarcaAuditada): Lectura {
  const e = m.estatus, l = (estatus: string, sigue: string): Lectura => ({ estatus, tono: "gris", sigue, atencion: false });
  if (/caducad/i.test(e)) return l("Caducada", /fuera de plazo/i.test(e) ? "La declaración de uso se presentó fuera de plazo" : "No se presentó la declaración de uso en su plazo");
  if (/vencid/i.test(e)) return l("Vencida", "El registro no se renovó");
  if (/negad|negativa/i.test(e)) return l("Negada", "El IMPI no concedió el registro");
  if (/no se contest/i.test(e)) return l("Abandonada", "No se respondió al IMPI dentro del plazo");
  if (/abandonad/i.test(e)) return l("Abandonada", "El IMPI cerró el trámite sin conceder el registro");
  return l(e || "Por confirmar", "—");
}

const claseTxt = (c: string | null | undefined) => {
  const n = [...new Set(c?.match(/\d+/g)?.map(Number) ?? [])];
  if (!n.length) return "Clase por confirmar";
  return n.length === 1 ? `Clase ${n[0]}${CLASES_NIZA[n[0]] ? ` · ${CLASES_NIZA[n[0]]}` : ""}` : `Clases ${n.join(", ")}`;
};

const plano = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9&]/g, " ").replace(/\s+/g, " ").trim();
/** Lo que sigue a una coma y es parte de la razón social («EMPRESA, S.A. DE C.V.»), no otro titular. */
const ES_SOCIEDAD = /^(S\s?A(\s?P\s?I|\s?B)?|S\s?DE\s?R\s?L(\s?MI)?|S\s?C|A\s?C|S\s?P\s?R|S\s?A\s?S|SOCIEDAD|INC|LLC|LTD|CORP|CO|GMBH|S\s?L)\b/;
/** Titulares de una marca, uno por uno: «ANA LÓPEZ , JUAN PÉREZ» → [ANA LÓPEZ, JUAN PÉREZ]. */
export function titularesDe(m: MarcaAuditada): string[] {
  const texto = m.titular || m.encontradaComo.find((x) => x.como === "TITULAR")?.nombre || "";
  return texto.split(",").map((t) => t.replace(/\s+/g, " ").trim()).filter(Boolean)
    .reduce<string[]>((l, t) => (l.length && ES_SOCIEDAD.test(plano(t)) ? [...l.slice(0, -1), `${l[l.length - 1]}, ${t}`] : [...l, t]), []);
}
export const SIN_TITULAR = "Titular por confirmar";
const enLista = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);

/** Arma el reporte para el cliente. `avisos` es solo para el despacho: qué conviene revisar antes de entregarlo (no se imprime). */
export function reporteParaCliente(r: ResultadoAuditoria): ReporteCliente {
  const nombreDe = (m: MarcaAuditada) => (/sin denominaci/i.test(m.denominacion) && /DISE[ÑN]O/i.test(m.tipoMarca ?? "") ? "Logotipo (sin nombre)" : m.denominacion);
  const seccion = (marcas: MarcaAuditada[], id: SeccionCliente["id"], titulo: string, leer: (m: MarcaAuditada) => Lectura): SeccionCliente => ({
    id, titulo,
    filas: marcas.filter((m) => categoriaDe(m) === id)
      .map((m) => ({ marca: nombreDe(m), expediente: m.expediente, registro: m.registro || null, clase: claseTxt(m.clase), vigencia: id === "GANADA" ? fechaIso(m.vigencia) : null, ...leer(m) }))
      // Primero lo que tiene fecha límite; después por nombre
      .sort((a, b) => Number(b.atencion) - Number(a.atencion) || a.marca.localeCompare(b.marca, "es") || a.expediente.localeCompare(b.expediente)),
  });
  // Un grupo por titular; los mismos cotitulares en otro orden o con otros acentos son el mismo grupo
  const porTitular = new Map<string, { titulares: string[]; marcas: MarcaAuditada[] }>();
  for (const m of r.marcas) {
    const titulares = titularesDe(m), k = titulares.map(plano).sort().join("|");
    const g = porTitular.get(k) ?? { titulares, marcas: [] };
    g.marcas.push(m);
    porTitular.set(k, g);
  }
  const grupos: GrupoTitular[] = [...porTitular.values()]
    .sort((a, b) => Number(!a.titulares.length) - Number(!b.titulares.length) || b.marcas.length - a.marcas.length || a.titulares.join().localeCompare(b.titulares.join(), "es"))
    .map(({ titulares, marcas }) => ({
      titular: enLista(titulares) || SIN_TITULAR, total: marcas.length,
      secciones: [seccion(marcas, "GANADA", "Registradas", registrada), seccion(marcas, "PROCESO", "En trámite", enProceso), seccion(marcas, "PERDIDA", "Ya no vigentes", perdida)].filter((s) => s.filas.length),
    }));
  const secciones = grupos.flatMap((g) => g.secciones);
  const cuenta = { GANADA: 0, PROCESO: 0, PERDIDA: 0 };
  for (const s of secciones) cuenta[s.id] += s.filas.length;

  const texto = secciones.flatMap((s) => s.filas.map((f) => `${f.estatus} ${f.sigue}`)).join("\n");
  const glosario = [
    { si: /declaración de uso/i, termino: "Declaración de uso", texto: "trámite obligatorio ante el IMPI para confirmar que la marca se está usando. Si no se presenta en su plazo, el registro caduca." },
    { si: /renovar/i, termino: "Renovación", texto: "trámite que extiende la vigencia de la marca. Si no se realiza, el registro se pierde." },
    { si: /requiere respuesta/i, termino: "Requiere respuesta", texto: "el IMPI pidió algo sobre la solicitud. Si no se responde en el plazo, el trámite se da por abandonado." },
  ].filter((g) => g.si.test(texto)).map(({ termino, texto: t }) => ({ termino, texto: t }));

  const nombres = (ms: MarcaAuditada[]) => ms.slice(0, 6).map((m) => `${m.denominacion} (${m.expediente})`).join(", ") + (ms.length > 6 ? ` y ${ms.length - 6} más` : "");
  const avisar = (ms: MarcaAuditada[], t: string) => (ms.length ? [`${t}: ${nombres(ms)}`] : []);
  const proceso = r.marcas.filter((m) => categoriaDe(m) === "PROCESO");
  const avisos = [
    ...avisar(r.marcas.filter((m) => !titularesDe(m).length), "No se tiene el titular del IMPI y salen en «Titular por confirmar»; haz un Reporte 2 nuevo para completarlo"),
    ...avisar(r.marcas.filter((m) => m.error), "No se pudieron consultar y salen «Por confirmar»"),
    ...avisar(proceso.filter((m) => m.registro), "Salen en trámite o en proceso, pero ya traen número de registro; confírmalas en MARCanet"),
    ...avisar(proceso.filter((m) => /venció el plazo|sin juicio/i.test(m.estatus)), "Negativa con el plazo vencido en MARCanet; confirma si se presentó juicio de nulidad"),
    ...avisar(proceso.filter((m) => m.contestaciones?.some((c) => /FUERA de tiempo/.test(c.texto))), "Se contestaron fuera de tiempo; al cliente solo se le dice en qué va el trámite"),
    ...avisar(r.marcas.filter((m) => m.enApp && /^Caducada/.test(perdida(m).estatus) && categoriaDe(m) === "PERDIDA"), "Marcas que llevas tú y salen como caducadas; confirma antes de entregarlo"),
  ];
  return { total: r.marcas.length, atencion: secciones.reduce((n, s) => n + s.filas.filter((f) => f.atencion).length, 0), cuenta, grupos, glosario, avisos };
}

/** Las cifras de arriba (pantalla y Word). */
export const cifrasCliente = (x: ReporteCliente) => [
  { t: "Registradas", n: x.cuenta.GANADA, tono: "verde" as const },
  { t: "En trámite", n: x.cuenta.PROCESO, tono: "azul" as const },
  { t: "Ya no vigentes", n: x.cuenta.PERDIDA, tono: "gris" as const },
  { t: "Con fecha límite próxima", n: x.atencion, tono: "ambar" as const },
];
export const COLUMNAS_CLIENTE = ["Marca", "Expediente", "Estatus", "Vigente hasta", "Qué sigue o motivo"];
export const vigenciaTxt = (id: SeccionCliente["id"], f: FilaCliente) => f.vigencia ?? (id === "GANADA" ? "Por confirmar" : "—");
