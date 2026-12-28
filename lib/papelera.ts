// Papelera: antes de borrar algo se guarda una copia completa (con sus mismos ids y vínculos) en la misma transacción.
// Si algo falla, ni se guarda ni se borra. Restaurar vuelve a crear esas filas tal cual; nunca sobrescribe.
import { Prisma, PrismaClient } from "@prisma/client";
import { tablasEnOrden } from "./respaldo";

type Modelo = (typeof Prisma.dmmf.datamodel.models)[number];
type Fila = Record<string, unknown>;
/** Fila que se conserva pero pierde su vínculo con lo borrado (p. ej. una venta ligada a un contacto). */
type Vinculo = { modelo: string; id: unknown; campo: string; valor: unknown };
type Contenido = { filas: Record<string, Fila[]>; vinculos: Vinculo[]; omitidos: string[] };
export type Raiz = { modelo: Prisma.ModelName; ids: (string | Date)[] };

export const TIPOS_PAPELERA: Record<string, string> = {
  CLIENTE: "Cliente", MARCA: "Marca", CONTACTO: "Contacto", CARGA: "Carga de contactos", LLAMADA: "Registro de llamada", OFICIO: "Notificación",
  EXPEDIENTE_ANTERIOR: "Expediente anterior", COBRO: "Cobro", NOTA: "Nota", AUDITORIA: "Auditoría", NO_CONTRATADA: "Marca no contratada", UNION: "Registro unido a otro", IMPORTACION: "Reemplazado al importar Excel",
  USUARIO: "Usuario", VENDEDORA: "Vendedora", INHABIL: "Día inhábil", PERSONAL: "Nota personal",
};

/** Nombres claros de cada tabla, para decir qué incluye. */
export const NOMBRE_TABLA: Record<string, [string, string]> = {
  Cliente: ["cliente", "clientes"], Expediente: ["marca", "marcas"], Servicio: ["cobro", "cobros"], Notificacion: ["notificación", "notificaciones"], Evento: ["movimiento del historial", "movimientos del historial"],
  TramiteImpi: ["trámite del IMPI", "trámites del IMPI"], OficioImpi: ["oficio del IMPI", "oficios del IMPI"], PromocionImpi: ["escrito presentado", "escritos presentados"], NotaMarca: ["nota", "notas"],
  Auditoria: ["auditoría", "auditorías"], Lead: ["contacto", "contactos"], Llamada: ["llamada", "llamadas"], NotaVendedora: ["nota de vendedora", "notas de vendedoras"], Recordatorio: ["nota personal", "notas personales"],
  MarcaNoContratada: ["marca no contratada", "marcas no contratadas"], HistorialNoContratada: ["movimiento de no contratada", "movimientos de no contratadas"], RevisionMarca: ["revisión", "revisiones"],
  CargaContactos: ["carga de contactos", "cargas de contactos"], Vendedora: ["vendedora", "vendedoras"], VentaVendedora: ["venta reportada", "ventas reportadas"], Usuario: ["usuario", "usuarios"], DiaInhabil: ["día inhábil", "días inhábiles"],
};
export const textoResumen = (r: Record<string, number>) => Object.entries(r).map(([k, n]) => `${n} ${NOMBRE_TABLA[k]?.[n === 1 ? 0 : 1] ?? k}`).join(" · ");

const modelos = () => Prisma.dmmf.datamodel.models;
const modelo = (n: string) => modelos().find((m) => m.name === n)!;
const pk = (m: Modelo) => m.fields.find((f) => f.isId)!.name;
const tabla = (tx: unknown, m: string) => (tx as Record<string, {
  findMany: (a: unknown) => Promise<Fila[]>; findFirst: (a: unknown) => Promise<Fila | null>; deleteMany: (a: unknown) => Promise<{ count: number }>;
  updateMany: (a: unknown) => Promise<{ count: number }>; createMany: (a: unknown) => Promise<{ count: number }>;
}>)[m[0].toLowerCase() + m.slice(1)];

/** Tablas que apuntan a `padre`: las que se borran con él y las que solo pierden el vínculo. */
function dependientes(padre: string) {
  return modelos().flatMap((m) =>
    m.fields.filter((f) => f.type === padre && f.relationFromFields?.length).map((f) => {
      const campo = f.relationFromFields![0];
      const opcional = !m.fields.find((x) => x.name === campo)!.isRequired;
      return { modelo: m.name, campo, seSuelta: opcional };
    })
  );
}

const trozos = <T,>(xs: T[], n = 1000) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** Todas las filas que se irían al borrar las raíces. */
async function reunir(tx: unknown, raices: Raiz[]): Promise<{ filas: Record<string, Fila[]>; vinculos: Vinculo[] }> {
  const filas = new Map<string, Map<string, Fila>>();
  const vinculos: Vinculo[] = [];
  const cola: { modelo: string; ids: unknown[]; campo?: string }[] = raices.map((r) => ({ modelo: r.modelo, ids: r.ids }));
  while (cola.length) {
    const { modelo: nombre, ids, campo } = cola.shift()!;
    const m = modelo(nombre);
    const nuevas: unknown[] = [];
    for (const parte of trozos(ids)) {
      for (const f of await tabla(tx, nombre).findMany({ where: { [campo ?? pk(m)]: { in: parte } } })) {
        const k = String(f[pk(m)] instanceof Date ? (f[pk(m)] as Date).toISOString() : f[pk(m)]);
        if (!filas.has(nombre)) filas.set(nombre, new Map());
        if (filas.get(nombre)!.has(k)) continue;
        filas.get(nombre)!.set(k, f);
        nuevas.push(f[pk(m)]);
      }
    }
    if (!nuevas.length) continue;
    for (const d of dependientes(nombre)) {
      if (!d.seSuelta) cola.push({ modelo: d.modelo, ids: nuevas, campo: d.campo });
      else
        for (const parte of trozos(nuevas))
          for (const f of await tabla(tx, d.modelo).findMany({ where: { [d.campo]: { in: parte } } })) vinculos.push({ modelo: d.modelo, id: f[pk(modelo(d.modelo))], campo: d.campo, valor: f[d.campo] });
    }
  }
  return {
    filas: Object.fromEntries([...filas].map(([k, v]) => [k, [...v.values()]])),
    // Si la fila también se borra, su vínculo ya va en su copia
    vinculos: vinculos.filter((v) => !filas.get(v.modelo)?.has(String(v.id))),
  };
}

export type DatosPapelera = { tipo: string; titulo: string; detalle?: string | null; autor?: string | null; omitidos?: string[] };

/** Copia a la papelera y borra, dentro de la transacción `tx`. Devuelve cuántas filas se movieron. */
export async function moverAPapelera(tx: Prisma.TransactionClient, raices: Raiz[], d: DatosPapelera) {
  const { filas, vinculos } = await reunir(tx, raices);
  const total = Object.values(filas).reduce((a, f) => a + f.length, 0);
  if (!total) return 0;
  const contenido: Contenido = { filas, vinculos, omitidos: d.omitidos ?? [] };
  await tx.papelera.create({
    data: {
      tipo: d.tipo, titulo: d.titulo.slice(0, 200), detalle: d.detalle ?? null, autor: d.autor ?? null, contenido: JSON.stringify(contenido),
      resumen: JSON.stringify(Object.fromEntries(Object.entries(filas).map(([k, v]) => [k, v.length]))), registros: total,
    },
  });
  // Primero lo que depende de otros
  for (const m of tablasEnOrden().reverse()) {
    const f = filas[m.name];
    if (!f) continue;
    for (const parte of trozos(f)) await tabla(tx, m.name).deleteMany({ where: { [pk(m)]: { in: parte.map((x) => x[pk(m)]) } } });
  }
  return total;
}

/** Guarda en la papelera filas que ya se quitaron en esta misma transacción (p. ej. lo que reemplaza el Excel al importar). */
export async function guardarCopia(tx: Prisma.TransactionClient, filas: Record<string, Fila[]>, d: DatosPapelera) {
  const conAlgo = Object.fromEntries(Object.entries(filas).filter(([, f]) => f.length));
  const registros = Object.values(conAlgo).reduce((a, f) => a + f.length, 0);
  if (!registros) return;
  await tx.papelera.create({
    data: {
      tipo: d.tipo, titulo: d.titulo.slice(0, 200), detalle: d.detalle ?? null, autor: d.autor ?? null, registros, contenido: JSON.stringify({ filas: conAlgo, vinculos: [], omitidos: [] } satisfies Contenido),
      resumen: JSON.stringify(Object.fromEntries(Object.entries(conAlgo).map(([k, v]) => [k, v.length]))),
    },
  });
}

/** Igual que moverAPapelera, abriendo su propia transacción (con lo que haya que hacer además). */
export async function eliminar(db: PrismaClient, raices: Raiz[], d: DatosPapelera, ademas?: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  return db.$transaction(async (tx) => {
    const n = await moverAPapelera(tx, raices, d);
    await ademas?.(tx);
    return n;
  }, { timeout: 60_000, maxWait: 15_000 });
}

const revivir = (m: Modelo, f: Fila) => {
  const x = { ...f };
  for (const c of m.fields) if (c.type === "DateTime" && x[c.name] != null) x[c.name] = new Date(x[c.name] as string);
  return x;
};
const LLAVE_CLARA: Record<string, string> = { numeroExpediente: "expediente", nombreNorm: "nombre de cliente", numeroOficio: "número de oficio", numero: "número de oficio", clave: "marca", email: "correo", nombre: "nombre", notificacionId: "cobro de ese oficio", servicioId: "venta aprobada" };

/** Restaura un elemento. Si algo ya existe de nuevo (o falta de quien depende), avisa y no cambia nada. */
export async function restaurar(db: PrismaClient, id: string, autor?: string) {
  return db.$transaction(async (tx) => {
    const p = await tx.papelera.findUnique({ where: { id } });
    if (!p) throw new Error("Ese elemento ya no está en la papelera");
    const c = JSON.parse(p.contenido) as Contenido;
    const orden = tablasEnOrden();
    for (const m of orden) {
      const filas = (c.filas[m.name] ?? []).map((f) => revivir(m, f));
      if (!filas.length) continue;
      const unicos = [pk(m), ...m.fields.filter((f) => f.isUnique).map((f) => f.name)];
      for (const u of unicos) {
        const valores = filas.map((f) => f[u]).filter((v) => v != null);
        for (const parte of trozos(valores)) {
          const choca = await tabla(tx, m.name).findFirst({ where: { [u]: { in: parte } } });
          if (choca) {
            const v = choca[u] instanceof Date ? (choca[u] as Date).toLocaleDateString("es-MX", { timeZone: "UTC" }) : choca[u];
            throw new Error(u === pk(m) && u === "id" ? `«${p.titulo}» ya existe en la app: no se restauró para no encimar nada.` : `No se restauró «${p.titulo}»: ya existe otro registro con el mismo ${LLAVE_CLARA[u] ?? u} (${v}). Revisa ese primero.`);
          }
        }
      }
      for (const f of m.fields.filter((x) => x.relationFromFields?.length)) {
        const campo = f.relationFromFields![0];
        const propios = new Set((c.filas[f.type] ?? []).map((x) => x[pk(modelo(f.type))]));
        const faltan = [...new Set(filas.map((x) => x[campo]).filter((v) => v != null && !propios.has(v)))];
        if (!faltan.length) continue;
        const hay = new Set<unknown>();
        for (const parte of trozos(faltan)) for (const x of await tabla(tx, f.type).findMany({ where: { [pk(modelo(f.type))]: { in: parte } } })) hay.add(x[pk(modelo(f.type))]);
        if (faltan.every((v) => hay.has(v))) continue;
        if (m.fields.find((x) => x.name === campo)!.isRequired) throw new Error(`No se restauró «${p.titulo}»: ${NOMBRE_TABLA[f.type]?.[0] ?? f.type} de la que depende no está en la app. Restaura eso primero.`);
        for (const x of filas) if (x[campo] != null && !hay.has(x[campo]) && !propios.has(x[campo])) x[campo] = null; // vínculo opcional que ya no existe
      }
      for (const parte of trozos(filas, 500)) await tabla(tx, m.name).createMany({ data: parte });
    }
    // Se vuelve a ligar lo que solo había perdido el vínculo (si nadie lo ligó a otra cosa mientras tanto)
    for (const v of c.vinculos) await tabla(tx, v.modelo).updateMany({ where: { [pk(modelo(v.modelo))]: v.id, [v.campo]: null }, data: { [v.campo]: v.valor } });
    if (c.omitidos.length) await tx.omitido.deleteMany({ where: { clave: { in: c.omitidos } } });
    for (const e of c.filas.Expediente ?? []) await tx.evento.create({ data: { expedienteId: String(e.id), fecha: new Date(), titulo: "Marca restaurada de la papelera", autor: autor ?? null } });
    await tx.papelera.delete({ where: { id } });
    return p.titulo;
  }, { timeout: 120_000, maxWait: 15_000 });
}
