// Respaldo completo de la base (todas las tablas, con sus mismos ids y vínculos), cifrado, y su restauración.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from "crypto";
import { gunzipSync, gzipSync } from "zlib";
import { Prisma, type PrismaClient } from "@prisma/client";

export type Respaldo = Record<string, Record<string, unknown>[]>;
type Modelo = (typeof Prisma.dmmf.datamodel.models)[number];

const modelos = () => Prisma.dmmf.datamodel.models;
const delegado = (m: string) => m[0].toLowerCase() + m.slice(1);

/** Tablas en orden: primero las que no dependen de otras (para restaurar sin romper vínculos). */
export function tablasEnOrden(): Modelo[] {
  const faltan = [...modelos()];
  const listas: Modelo[] = [];
  while (faltan.length) {
    const i = faltan.findIndex((m) => m.fields.every((f) => !f.relationFromFields?.length || f.type === m.name || listas.some((l) => l.name === f.type)));
    if (i < 0) throw new Error(`Tablas con dependencias en círculo: ${faltan.map((m) => m.name).join(", ")}`);
    listas.push(...faltan.splice(i, 1));
  }
  return listas;
}

/** Lee todas las tablas en una sola foto de la base (nada cambia a la mitad). Solo lectura. */
export async function leerBase(db: PrismaClient): Promise<Respaldo> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      const salida: Respaldo = {};
      for (const m of modelos()) {
        // SQL directo: funciona aunque el esquema del código sea más nuevo que el de la base
        const existe = await tx.$queryRaw<{ n: bigint }[]>`select count(*) as n from information_schema.tables where table_schema = current_schema() and table_name = ${m.name}`;
        if (Number(existe[0].n) === 0) continue;
        salida[m.name] = await tx.$queryRawUnsafe(`select * from "${m.name}"`);
      }
      return salida;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 240_000, maxWait: 20_000 }
  );
}

export const contar = (r: Respaldo) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.length]));

/** Restaura en una base VACÍA (si ya tiene algo, se niega: nunca sobrescribe). Todo o nada. */
export async function restaurarBase(db: PrismaClient, datos: Respaldo) {
  const orden = tablasEnOrden();
  const conocidas = new Set(orden.map((m) => m.name));
  const ajenas = Object.keys(datos).filter((t) => !conocidas.has(t));
  if (ajenas.length) throw new Error(`El respaldo trae tablas que esta versión no conoce: ${ajenas.join(", ")}`);
  const contarTabla = (tx: unknown, m: Modelo) => (tx as Record<string, { count: () => Promise<number> }>)[delegado(m.name)].count();
  for (const m of orden) if (await contarTabla(db, m)) throw new Error(`La base de destino no está vacía (tabla ${m.name}). No se restauró nada.`);
  await db.$transaction(
    async (tx) => {
      for (const m of orden) {
        const filas = datos[m.name] ?? [];
        const campos = m.fields.filter((f) => f.kind !== "object");
        const nombres = new Set(campos.map((f) => f.dbName ?? f.name));
        const extra = Object.keys(filas[0] ?? {}).filter((k) => !nombres.has(k));
        if (extra.length) throw new Error(`El respaldo trae columnas que esta versión no conoce: ${m.name}.${extra.join(", ")}`);
        const fechas = campos.filter((f) => f.type === "DateTime").map((f) => f.name);
        for (let i = 0; i < filas.length; i += 500) {
          const lote = filas.slice(i, i + 500).map((f) => {
            const x = { ...f };
            for (const k of fechas) if (x[k] != null) x[k] = new Date(x[k] as string);
            return x;
          });
          await (tx as unknown as Record<string, { createMany: (a: { data: unknown[] }) => Promise<unknown> }>)[delegado(m.name)].createMany({ data: lote });
        }
      }
    },
    { timeout: 900_000, maxWait: 20_000 }
  );
}

/** Huella de cada tabla (todas sus filas y columnas): dos bases con la misma huella son idénticas, incluidos ids y vínculos. */
export function huellas(r: Respaldo) {
  const normal = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
  return Object.fromEntries(
    Object.entries(r).map(([t, filas]) => {
      const lineas = filas.map((f) => JSON.stringify(Object.keys(f).sort().filter((k) => f[k] != null).map((k) => [k, normal(f[k])]))).sort();
      return [t, createHash("sha256").update(lineas.join("\n")).digest("hex").slice(0, 16)];
    })
  );
}

const MARCA = Buffer.from("ARRIOLA1");

/** Comprime y cifra (AES-256-GCM). Sin la clave no se puede leer, y si se altera un byte no abre. */
export function cifrarRespaldo(r: Respaldo, clave: string) {
  if (clave.length < 24) throw new Error("La clave de respaldos debe tener al menos 24 caracteres");
  const sal = randomBytes(16);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", scryptSync(clave, sal, 32), iv);
  const cuerpo = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(r)), { level: 9 })), c.final()]);
  return Buffer.concat([MARCA, sal, iv, c.getAuthTag(), cuerpo]);
}

export function abrirRespaldo(archivo: Buffer, clave: string): Respaldo {
  if (!archivo.subarray(0, 8).equals(MARCA)) throw new Error("Este archivo no es un respaldo cifrado de ArriolApp");
  const d = createDecipheriv("aes-256-gcm", scryptSync(clave, archivo.subarray(8, 24), 32), archivo.subarray(24, 36));
  d.setAuthTag(archivo.subarray(36, 52));
  try {
    return JSON.parse(gunzipSync(Buffer.concat([d.update(archivo.subarray(52)), d.final()])).toString());
  } catch {
    throw new Error("No se pudo abrir el respaldo: la clave no es la correcta o el archivo está dañado");
  }
}

/** Qué respaldos diarios conservar: los últimos `dias` y el primero de cada mes durante `meses`. Devuelve los que sobran. */
export function porBorrar(fechas: string[], hoy: string, dias = 30, meses = 12) {
  const orden = [...new Set(fechas)].sort();
  const t = (f: string) => Date.parse(`${f}T00:00:00Z`);
  const limiteDias = t(hoy) - dias * 864e5;
  const h = new Date(t(hoy));
  const limiteMes = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth() - meses, 1)).toISOString().slice(0, 7);
  const primeros = new Set<string>();
  for (const f of orden) if (![...primeros].some((p) => p.slice(0, 7) === f.slice(0, 7))) primeros.add(f);
  return orden.filter((f) => t(f) < limiteDias && !(primeros.has(f) && f.slice(0, 7) >= limiteMes));
}
