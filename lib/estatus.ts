// ÚNICA fuente del estatus visible de una marca. Pantallas, filtros, conteos, reportes, Word, PDF, Excel y correos lo toman de
// aquí: así una marca nunca dice "Concedida" en un lado y "Caducada" en otro.
import { esSigno, fmtFecha } from "./catalogos";
import { motivoCaducidad } from "./cumplimiento";

export const ESTATUS = {
  POR_PRESENTAR: { txt: "Por presentar", cls: "bg-neutral-100 text-neutral-700 ring-neutral-200", punto: "bg-neutral-400" },
  EN_TRAMITE: { txt: "En trámite", cls: "bg-sky-50 text-sky-800 ring-sky-200", punto: "bg-sky-500" },
  CON_OFICIO: { txt: "Con oficio", cls: "bg-amber-50 text-amber-800 ring-amber-200", punto: "bg-amber-500" },
  REGISTRADA: { txt: "Registrada", cls: "bg-marca-claro text-marca-oscuro ring-marca/30", punto: "bg-marca" },
  NEGATIVA: { txt: "Negativa", cls: "bg-red-50 text-red-700 ring-red-200", punto: "bg-red-500" },
  EN_RECURSO: { txt: "En recurso o juicio", cls: "bg-violet-50 text-violet-800 ring-violet-200", punto: "bg-violet-500" },
  ABANDONADA: { txt: "Abandonada", cls: "bg-neutral-100 text-neutral-500 ring-neutral-200", punto: "bg-neutral-300" },
  CADUCADA: { txt: "Caducada o vencida", cls: "bg-stone-200 text-stone-700 ring-stone-300", punto: "bg-stone-500" },
} as const;
export type IdEstatus = keyof typeof ESTATUS;
export const IDS_ESTATUS = Object.keys(ESTATUS) as IdEstatus[];

/** Etapa guardada → estatus visible (cuando nada más lo matiza). */
const DE_ETAPA: Record<string, IdEstatus> = {
  POR_PRESENTAR: "POR_PRESENTAR", EN_TRAMITE: "EN_TRAMITE", CON_OFICIO: "CON_OFICIO", CONCEDIDA: "REGISTRADA",
  NEGATIVA: "NEGATIVA", CONFIRMA_ACTO: "NEGATIVA", EN_JUICIO: "EN_RECURSO", ABANDONADA: "ABANDONADA",
};
export const estatusDeEtapa = (etapa: string): IdEstatus => DE_ETAPA[etapa] ?? "EN_TRAMITE";

/** Lo que hay que leer de la base para conocer el estatus (para no olvidar nada en ninguna pantalla). */
export const SELECT_ESTATUS = {
  tipo: true, etapa: true, etapaManual: true, desistio: true, juicioNulidad: true, numeroRegistro: true, fechaConcesion: true, fechaVigencia: true,
  ultimoEstatus: true, marcanetSync: true, estatusImpi: true, estatusImpiVisto: true,
  tramitesImpi: { select: { descripcion: true, fechaInicio: true, fechaConclusion: true } },
  servicios: { select: { tipo: true, estadoTrabajo: true } },
} as const;

export type DatosEstatus = {
  tipo: string; etapa: string; etapaManual: boolean; desistio: Date | null; juicioNulidad: Date | null; numeroRegistro: string | null;
  fechaConcesion: Date | null; fechaVigencia: Date | null; ultimoEstatus: string | null; marcanetSync: Date | null;
  estatusImpi?: string | null; estatusImpiVisto?: string | null;
  tramitesImpi: { descripcion: string; fechaInicio: Date | null }[];
  servicios: { tipo: string; estadoTrabajo: string | null }[];
};

export type Estatus = {
  id: IdEstatus;
  txt: string;
  /** precisión que ya se manejaba ("Se confirma el acto", "Ya no quiere continuar", por qué caducó…) */
  matiz: string | null;
  detalle: string | null;
  /** fecha en que caducó o venció, si aplica */
  fecha: Date | null;
  fuente: "Fijado a mano" | "MARCanet y seguimiento de la app";
  /** el estatus está fijado a mano y MARCanet dice otra cosa (hay que elegir) */
  difiere: { id: IdEstatus; txt: string } | null;
  /** registrada sin «Fecha de vigencia» de MARCanet */
  faltaVigencia: boolean;
};

/**
 * El despacho tiene la declaración de uso como hecha aunque MARCanet no la muestre (regla que ya existía: venta de DDU que no
 * está «Por trabajar», o "DDU" en el último estatus del Excel). Se conserva igual; aquí queda en un solo lugar.
 */
export const dduDelDespacho = (m: Pick<DatosEstatus, "servicios" | "ultimoEstatus">) =>
  m.servicios.some((s) => s.tipo === "DDU" && s.estadoTrabajo !== "PENDIENTE") || /ddu/i.test(m.ultimoEstatus ?? "");

export function caducidadDe(m: DatosEstatus, hoy = new Date()) {
  return motivoCaducidad(m.fechaConcesion, m.tramitesImpi, hoy, { vigencia: m.fechaVigencia, dduDespacho: dduDelDespacho(m), consultado: m.marcanetSync });
}

export function estatusDe(m: DatosEstatus, hoy = new Date()): Estatus {
  const fuente = m.etapaManual ? ("Fijado a mano" as const) : ("MARCanet y seguimiento de la app" as const);
  const difiere = m.etapaManual && m.estatusImpi && m.estatusImpi !== m.etapa && m.estatusImpi !== m.estatusImpiVisto
    ? { id: estatusDeEtapa(m.estatusImpi), txt: ESTATUS[estatusDeEtapa(m.estatusImpi)].txt } : null;
  const armar = (id: IdEstatus, matiz: string | null = null, detalle: string | null = null, fecha: Date | null = null): Estatus => ({
    id, txt: ESTATUS[id].txt, matiz, detalle, fecha, fuente, difiere, faltaVigencia: id === "REGISTRADA" && esSigno(m.tipo) && !m.fechaVigencia,
  });
  if (m.desistio) return armar("ABANDONADA", "Ya no quiere continuar", `El cliente decidió no continuar (${fmtFecha(m.desistio)})`, m.desistio);
  let id = estatusDeEtapa(m.etapa);
  // El número de registro solo existe si se concedió (salvo que el estatus esté fijado a mano: ese manda)
  if (!m.etapaManual && m.numeroRegistro && id !== "REGISTRADA") id = "REGISTRADA";
  if (id === "REGISTRADA" && esSigno(m.tipo)) {
    const c = caducidadDe(m, hoy);
    if (c) return armar("CADUCADA", c.motivo, c.detalle, c.fecha);
  }
  if (id === "NEGATIVA" && m.juicioNulidad) return armar("EN_RECURSO", "Juicio de nulidad", `Presentado el ${fmtFecha(m.juicioNulidad)}`);
  if (m.etapa === "CONFIRMA_ACTO" && id === "NEGATIVA") return armar(id, "Se confirma el acto (revisión perdida)");
  return armar(id);
}

/** "Registrada · falta vigencia, revisar", "Abandonada · Ya no quiere continuar"… en una línea. */
export const textoEstatus = (e: Estatus) => [e.txt, e.matiz].filter(Boolean).join(" · ");

export const contarEstatus = (lista: Estatus[]) => {
  const n = Object.fromEntries(IDS_ESTATUS.map((k) => [k, 0])) as Record<IdEstatus, number>;
  for (const e of lista) n[e.id]++;
  return n;
};

/** Estatus único de una marca de la auditoría (Reporte 2) o no contratada, a partir de lo que determinó su análisis de MARCanet. */
export function estatusDeAuditada(m: { estatus: string; categoria?: string | null }): IdEstatus | null {
  const t = m.estatus;
  if (!t || /^(No se pudo|Sin consultar)/i.test(t)) return null;
  for (const id of IDS_ESTATUS) if (t.startsWith(ESTATUS[id].txt)) return id;
  if (/caducad|vencid/i.test(t)) return "CADUCADA";
  if (/^Abandonada/i.test(t)) return "ABANDONADA";
  if (/^En (recurso|juicio)/i.test(t)) return "EN_RECURSO";
  if (/^(Negad|Negativa|Recurso de revisión perdido)/i.test(t)) return "NEGATIVA";
  if (/^Oficio/i.test(t)) return "CON_OFICIO";
  return "EN_TRAMITE";
}

/** "Negada (no se impugnó…)" → "Negativa · Negada (no se impugnó…)": siempre empieza con el estatus único. */
export function textoAuditada(m: { estatus: string; categoria?: string | null }) {
  const id = estatusDeAuditada(m);
  if (!id || m.estatus.startsWith(ESTATUS[id].txt)) return m.estatus;
  return `${ESTATUS[id].txt} · ${m.estatus}`;
}
