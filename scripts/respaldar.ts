// Respaldo completo de la base (todas las tablas). Solo lectura.
//   npx tsx scripts/respaldar.ts                → respaldos/base-AAAAMMDDHHMM.json (sin cifrar, solo en esta computadora)
//   npx tsx scripts/respaldar.ts --cifrado=ruta → archivo cifrado con RESPALDO_KEY (el que se guarda fuera)
import { mkdirSync, writeFileSync } from "fs";
import { db } from "../lib/db";
import { abrirRespaldo, cifrarRespaldo, contar, huellas, leerBase } from "../lib/respaldo";

async function main() {
  const datos = await leerBase(db);
  const destino = process.argv.find((a) => a.startsWith("--cifrado="))?.slice(10);
  if (destino) {
    const clave = process.env.RESPALDO_KEY ?? "";
    const archivo = cifrarRespaldo(datos, clave);
    // Se comprueba que abre y trae lo mismo antes de darlo por bueno
    if (JSON.stringify(huellas(abrirRespaldo(archivo, clave))) !== JSON.stringify(huellas(datos))) throw new Error("El respaldo no pasó la comprobación");
    writeFileSync(destino, archivo, { mode: 0o600 });
    // (la bitácora de GitHub es pública: aquí no se escriben datos ni conteos)
    console.log("Respaldo cifrado y comprobado");
    return;
  }
  mkdirSync("respaldos", { recursive: true, mode: 0o700 });
  const f = `respaldos/base-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.json`;
  writeFileSync(f, JSON.stringify(datos), { mode: 0o600 });
  console.log(f, contar(datos));
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => db.$disconnect());
