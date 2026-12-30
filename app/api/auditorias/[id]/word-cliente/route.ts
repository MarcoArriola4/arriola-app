import { requerirSesion } from "@/lib/auth";
import { cargarReporteCliente } from "@/lib/cargar-auditoria-cliente";
import { auditoriaClienteEnWord } from "@/lib/word-auditoria-cliente";

export const maxDuration = 60;

/** Descarga el reporte para el cliente en Word (.docx). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requerirSesion();
  if (!s.permisos.has("reporte2")) return new Response("No tienes permiso para el Reporte 2", { status: 403 });
  const d = await cargarReporteCliente((await params).id);
  if (!d) return new Response("El Reporte 2 aún no está listo", { status: 404 });
  const nombre = `Reporte de marcas - ${d.cliente}.docx`.replace(/[\\/:*?"<>|]/g, "");
  return new Response(new Uint8Array(await auditoriaClienteEnWord(d)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${encodeURIComponent(nombre)}"; filename*=UTF-8''${encodeURIComponent(nombre)}`,
      "Cache-Control": "no-store",
    },
  });
}
