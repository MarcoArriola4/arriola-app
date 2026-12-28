"use server";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requerirAdmin } from "@/lib/auth";
import { solicitarRevisionMarcas } from "@/app/actions";
import { aprobarDiferencia, corregirVendio, registrarComparacion } from "@/lib/comparar-excel";
import { numeroValido } from "@/lib/pendientes";
import { intentar, type Resultado } from "@/lib/vendedoras";

const refrescar = () => revalidatePath("/", "layout");

/** Sube el Excel de pagos y arma la lista de lo que falta. No cambia clientes, marcas ni cobros. */
export async function compararExcel(form: FormData): Promise<Resultado<{ porRevisar: number }>> {
  return intentar(async () => {
    const admin = await requerirAdmin();
    const archivo = form.get("archivo");
    if (!(archivo instanceof File) || !archivo.size) throw new Error("Elige tu archivo de Excel");
    if (!/\.xlsx$/i.test(archivo.name)) throw new Error("El archivo debe ser de Excel (.xlsx). Ábrelo en Excel y guárdalo como «Libro de Excel (.xlsx)».");
    const datos = await archivo.arrayBuffer();
    const r = await registrarComparacion(db, datos, archivo.name, admin.nombre).catch((e) => {
      if (e instanceof Error && /zip|central directory|corrupt/i.test(e.message)) throw new Error("No se pudo abrir el archivo. Revisa que no tenga contraseña y que sea tu Excel de pagos.");
      throw e;
    });
    refrescar();
    return { porRevisar: r.porRevisar };
  }, (r) => (r?.porRevisar ? `Listo: ${r.porRevisar} por revisar` : "Listo: no falta nada en la app"));
}

/** Aprueba en orden (la marca nueva antes que sus demás cobros). Lo que no se puede aprobar se queda en la lista con su motivo. */
export async function aprobarExcel(ids: string[], elegido: Record<string, { servicio?: string; marca?: string; vendio?: string }>): Promise<Resultado<{ fallas: Record<string, string> }>> {
  let hechas = 0;
  return intentar(async () => {
    const admin = await requerirAdmin();
    const lista = await db.revisionExcel.findMany({ where: { id: { in: ids.slice(0, 50) } }, select: { id: true }, orderBy: { fila: "asc" } });
    const fallas: Record<string, string> = {}, marcas = new Set<string>();
    for (const { id } of lista) {
      const r = await intentar(() => aprobarDiferencia(db, id, admin.nombre, elegido[id]));
      if (r.ok) { hechas++; if (r.datos) marcas.add(r.datos.expedienteId); } else fallas[id] = r.error;
    }
    // Las marcas con expediente se consultan en MARCanet en la siguiente revisión automática
    const conNumero = (await db.expediente.findMany({ where: { id: { in: [...marcas] } }, select: { id: true, numeroExpediente: true } })).filter((e) => numeroValido(e.numeroExpediente));
    if (conNumero.length) await solicitarRevisionMarcas(conNumero.map((e) => e.id));
    refrescar();
    return { fallas };
  }, (r) => [hechas && `${hechas} ${hechas === 1 ? "aprobada: ya está" : "aprobadas: ya están"} en la app`, r && Object.keys(r.fallas).length && `${Object.keys(r.fallas).length} no se ${Object.keys(r.fallas).length === 1 ? "pudo" : "pudieron"} aprobar (ve el motivo en la lista)`].filter(Boolean).join(" · "));
}

/** Cambia quién vendió en una o varias filas de la lista. */
export async function cambiarVendioExcel(ids: string[], nombre: string): Promise<Resultado> {
  let n = 0;
  return intentar(async () => {
    await requerirAdmin();
    n = await corregirVendio(db, ids.slice(0, 200), nombre);
    refrescar();
  }, () => `Quién vendió: ${nombre.trim() || "sin registrar"}${n > 1 ? ` en ${n}` : ""}`);
}

/** Cancelar: sale de la lista y no se vuelve a proponer. La app no cambia. */
export async function cancelarExcel(ids: string[]): Promise<Resultado> {
  let n = 0;
  return intentar(async () => {
    const admin = await requerirAdmin();
    n = (await db.revisionExcel.updateMany({ where: { id: { in: ids }, estado: "PENDIENTE" }, data: { estado: "CANCELADA", revisadoEl: new Date(), revisadoPor: admin.nombre } })).count;
    refrescar();
  }, () => `${n} ${n === 1 ? "cancelada" : "canceladas"}`);
}

/** Una cancelada por error: regresa a la lista. */
export async function regresarExcel(ids: string[]): Promise<Resultado> {
  return intentar(async () => {
    await requerirAdmin();
    await db.revisionExcel.updateMany({ where: { id: { in: ids }, estado: "CANCELADA" }, data: { estado: "PENDIENTE", revisadoEl: null, revisadoPor: null } });
    refrescar();
  }, () => "Regresó a la lista por revisar");
}
