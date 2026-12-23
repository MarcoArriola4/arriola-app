// Restaura un respaldo en una base VACÍA y comprueba que quedó idéntica (conteos, ids y vínculos).
//   DATABASE_URL=… DATABASE_URL_UNPOOLED=… npx tsx scripts/restaurar.ts respaldos/base-….json
//   RESPALDO_KEY=… … npx tsx scripts/restaurar.ts respaldo.arriola
// Antes hay que crear las tablas en la base nueva con: npx prisma db push
import { readFileSync } from "fs";
import { db } from "../lib/db";
import { abrirRespaldo, contar, huellas, leerBase, restaurarBase, type Respaldo } from "../lib/respaldo";

async function main() {
  const archivo = process.argv[2];
  if (!archivo) throw new Error("Falta la ruta del respaldo");
  const crudo = readFileSync(archivo);
  const datos: Respaldo = archivo.endsWith(".json") ? JSON.parse(crudo.toString()) : abrirRespaldo(crudo, process.env.RESPALDO_KEY ?? "");
  await restaurarBase(db, datos);
  const quedo = await leerBase(db);
  const [a, b] = [huellas(datos), huellas(quedo)];
  const distintas = Object.keys(b).filter((t) => (a[t] ?? huellas({ x: [] }).x) !== b[t]);
  if (distintas.length) throw new Error(`Se restauró, pero no quedó idéntico en: ${distintas.join(", ")}`);
  console.log("Restaurado e idéntico al respaldo", contar(quedo));
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
