import Link from "next/link";
import { FileText, FileDown } from "lucide-react";
import { db } from "@/lib/db";
import { requerirPermisoPagina } from "@/lib/auth";
import { fmtFecha, normalizarNombre } from "@/lib/catalogos";
import { Paginas } from "@/components/filtros";
import { Encabezado, Vacio } from "@/components/ui";

export const metadata = { title: "Reportes completos" };
const POR_PAGINA = 40;
const ESTADO: Record<string, string> = { PENDIENTE: "En proceso", BUSCANDO: "En proceso", DETENIDA: "Detenido", LISTA: "Listo", ERROR: "Con error" };

/** Todos los Reporte 2 (auditorías) hechos, del más nuevo al más viejo. */
export default async function Auditorias({ searchParams }: { searchParams: Promise<{ q?: string; p?: string }> }) {
  const [sp] = await Promise.all([searchParams, requerirPermisoPagina("reporte2")]);
  const pagina = Math.max(1, Number(sp.p) || 1);
  const q = normalizarNombre(sp.q ?? "");
  const [todas, clientes] = await Promise.all([
    db.auditoria.findMany({ select: { id: true, clienteId: true, nombres: true, estado: true, creado: true, autor: true }, orderBy: { creado: "desc" } }),
    db.cliente.findMany({ select: { id: true, nombre: true } }),
  ]);
  const nombre = new Map(clientes.map((c) => [c.id, c.nombre]));
  const lista = todas.map((a) => ({ ...a, cliente: (a.clienteId && nombre.get(a.clienteId)) || null, buscados: (JSON.parse(a.nombres) as string[]).join(" · ") })).filter((a) => !q || normalizarNombre(`${a.cliente ?? ""} ${a.buscados}`).includes(q));
  return (
    <>
      <Encabezado titulo="Reportes completos" subtitulo="Reporte 2: todo lo que un cliente tiene en el IMPI, marcado Contratada o No contratada. Para hacer uno nuevo, abre el perfil del cliente › Auditorías." />
      <form className="mb-4 flex flex-wrap items-end gap-2" role="search">
        <label className="min-w-0 flex-1 basis-60 sm:max-w-md"><span className="label">Buscar</span><input name="q" defaultValue={sp.q} placeholder="Cliente o nombre buscado" className="input min-h-10" /></label>
        <button className="btn min-h-10">Buscar</button>
      </form>
      <ul className="card divide-y divide-black/5">
        {lista.length === 0 && <li><Vacio>No hay reportes con esa búsqueda.</Vacio></li>}
        {lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map((a) => (
          <li key={a.id} className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1 basis-60"><Link href={`/auditorias/${a.id}`} className="font-semibold hover:underline">{a.cliente ?? a.buscados}</Link><p className="truncate text-xs text-neutral-500">{a.buscados}</p></div>
            <span className="text-xs text-neutral-600">{fmtFecha(a.creado)}{a.autor && ` · ${a.autor}`}</span>
            <span className="text-xs font-medium">{ESTADO[a.estado] ?? a.estado}</span>
            {a.estado === "LISTA" && <Link href={`/auditorias/${a.id}/para-cliente`} className="btn min-h-9"><FileText size={13} aria-hidden /> Para cliente</Link>}
            {a.estado === "LISTA" && <a href={`/api/auditorias/${a.id}/word`} className="btn min-h-9"><FileDown size={13} aria-hidden /> Word</a>}
          </li>
        ))}
      </ul>
      <Paginas pagina={pagina} total={lista.length} porPagina={POR_PAGINA} url={(p) => `/auditorias?${new URLSearchParams({ ...(sp.q && { q: sp.q }), p: String(p) })}`} />
    </>
  );
}
