// Pruebas con datos inventados sobre una base LOCAL y vacía. Nunca corren contra otra computadora ni contra producción.
//   PRUEBAS_URL=postgresql://…@127.0.0.1:55432/postgres npm test
import { execFileSync } from "child_process";
import { PrismaClient } from "@prisma/client";

const URL_BASE = process.env.PRUEBAS_URL ?? "";
if (!URL_BASE || !["127.0.0.1", "localhost"].includes(new URL(URL_BASE).hostname)) throw new Error("PRUEBAS_URL debe apuntar a una base local");
process.env.TZ = "America/Mexico_City";

/** Crea una base nueva con las tablas de la app y la borra al terminar. */
export async function baseNueva(nombre: string) {
  const u = new URL(URL_BASE);
  const admin = new PrismaClient({ datasourceUrl: u.toString() });
  const bd = `prueba_${nombre}_${process.pid}`;
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${bd}"`);
  await admin.$executeRawUnsafe(`CREATE DATABASE "${bd}"`);
  u.pathname = `/${bd}`;
  const url = u.toString();
  Object.assign(process.env, { DATABASE_URL: url, DATABASE_URL_UNPOOLED: url, RESEND_API_KEY: "" });
  execFileSync("npx", ["prisma", "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
  const db = new PrismaClient({ datasourceUrl: url });
  return { db, url, cerrar: async () => { await db.$disconnect(); await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${bd}" WITH (FORCE)`); await admin.$disconnect(); } };
}

export const dia = (s: string) => new Date(`${s}T00:00:00Z`);
let n = 0;
export async function marca(db: PrismaClient, datos: Record<string, unknown> = {}, cliente?: string) {
  n++;
  const clienteId = cliente ?? (await db.cliente.create({ data: { nombre: `Cliente Prueba ${n}`, nombreNorm: `CLIENTE PRUEBA ${n}` } })).id;
  return db.expediente.create({ data: { clienteId, tipo: "MARCA", denominacion: `MARCA ${n}`, numeroExpediente: String(3000000 + n), etapa: "EN_TRAMITE", ...datos } });
}
/** Respuesta correcta y vacía de MARCanet, para ir cambiándole lo que cada prueba necesite. */
export const respuesta = (numeroExpediente: string, mas: object = {}) => ({
  numeroExpediente, denominacion: null, numeroRegistro: null, fechaPresentacion: null, fechaConcesion: null, fechaVigencia: null, tramites: [], oficios: [], promociones: [], ...mas,
});
