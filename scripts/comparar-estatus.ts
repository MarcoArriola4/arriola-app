// Compara el estatus que hoy se ve en la lista de marcas con el estatus único nuevo. Solo lee.
// Uso: DATABASE_URL=… npx tsx scripts/comparar-estatus.ts [salida.csv]
import { writeFileSync } from "fs";
import { PrismaClient } from "@prisma/client";
import { ETAPAS, TIPOS_SIGNO } from "../lib/catalogos";
import { ESTATUS, SELECT_ESTATUS, estatusDe, estatusDeEtapa, textoEstatus } from "../lib/estatus";

const db = new PrismaClient();
(async () => {
  const hoy = new Date();
  const marcas = await db.expediente.findMany({ select: { ...SELECT_ESTATUS, denominacion: true, numeroExpediente: true, cliente: { select: { nombre: true } } } });
  const cambios: Record<string, number> = {};
  const total: Record<string, number> = {};
  const filas: string[][] = [["Marca", "Cliente", "Expediente", "Hoy en la lista", "Estatus nuevo", "Por qué", "Depende del texto DDU"]];
  let soloTexto = 0;
  for (const m of marcas) {
    const e = estatusDe(m, hoy);
    total[e.txt] = (total[e.txt] ?? 0) + 1;
    // ¿Sigue registrada solo porque el último estatus dice "DDU"? (regla existente que usa texto libre)
    const sinTexto = estatusDe({ ...m, ultimoEstatus: null }, hoy);
    const depende = sinTexto.id !== e.id;
    if (depende) soloTexto++;
    const antes = m.desistio ? "ABANDONADA" : estatusDeEtapa(m.etapa);
    if (antes === e.id && !depende) continue;
    if (antes !== e.id) {
      const k = `${m.desistio ? "Abandonada (ya no es nuestro cliente)" : ETAPAS[m.etapa] ?? m.etapa} → ${textoEstatus(e)}`;
      cambios[k] = (cambios[k] ?? 0) + 1;
    }
    filas.push([m.denominacion, m.cliente.nombre, m.numeroExpediente ?? "s/n", ETAPAS[m.etapa] ?? m.etapa, antes === e.id ? "(sin cambio)" : ESTATUS[e.id].txt, [e.matiz, e.detalle].filter(Boolean).join(" · "), depende ? "Sí" : ""]);
  }
  console.log("Marcas:", marcas.length, "· signos:", marcas.filter((m) => TIPOS_SIGNO.includes(m.tipo)).length);
  console.log("Estatus nuevo:", total);
  console.log("Cambian respecto a la lista de hoy:", cambios);
  console.log("Siguen registradas solo por el texto «DDU» del Excel:", soloTexto);
  if (process.argv[2]) {
    writeFileSync(process.argv[2], "﻿" + filas.map((f) => f.map((x) => `"${x.replace(/"/g, '""')}"`).join(",")).join("\r\n"));
    console.log("Lista:", process.argv[2]);
  }
})().finally(() => db.$disconnect());
