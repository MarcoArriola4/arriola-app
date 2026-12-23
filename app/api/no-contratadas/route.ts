import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requerirPermisoPagina } from "@/lib/auth";
import { filtrarNoContratadas } from "@/lib/filtro-no-contratadas";
import { excelParaAsignar } from "@/lib/no-contratadas";

export const maxDuration = 60;

/** Excel para asignar a una vendedora (mismas columnas que lee el importador), con los filtros de la pantalla. */
export async function GET(req: Request) {
  await requerirPermisoPagina("exportar");
  const q = Object.fromEntries(new URL(req.url).searchParams);
  const lista = filtrarNoContratadas(await db.marcaNoContratada.findMany({ where: { expedienteId: null }, include: { cliente: { select: { nombre: true, telefono: true, email: true } } }, orderBy: [{ cliente: { nombre: "asc" } }, { denominacion: "asc" }] }), q);
  const buffer = await excelParaAsignar(lista);
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });
  return new NextResponse(buffer as ArrayBuffer, { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="No contratadas ${hoy}.xlsx"`, "Cache-Control": "no-store" } });
}
