import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requerirAdmin } from "@/lib/auth";
import { TIPOS_PAPELERA, textoResumen } from "@/lib/papelera";
import { fmtMx } from "@/lib/vendedoras";
import { Encabezado } from "@/components/ui";
import { Paginas, Pildoras, conFiltros } from "@/components/filtros";
import { ListaPapelera } from "./lista";

export const metadata = { title: "Papelera" };
export const maxDuration = 60;
const POR_PAGINA = 100;

export default async function Papelera({ searchParams }: { searchParams: Promise<{ tipo?: string; q?: string; p?: string }> }) {
  await requerirAdmin();
  const sp = await searchParams;
  const pagina = Math.max(1, Number(sp.p) || 1);
  const t = sp.q?.trim();
  const where: Prisma.PapeleraWhereInput = { ...(sp.tipo && { tipo: sp.tipo }), ...(t && { OR: [{ titulo: { contains: t, mode: "insensitive" } }, { detalle: { contains: t, mode: "insensitive" } }] }) };
  // (el contenido completo no se lee aquí: puede traer datos personales y pesa)
  const [items, total, conteo] = await Promise.all([
    db.papelera.findMany({ where, select: { id: true, tipo: true, titulo: true, detalle: true, autor: true, creado: true, registros: true, resumen: true }, orderBy: { creado: "desc" }, skip: (pagina - 1) * POR_PAGINA, take: POR_PAGINA }),
    db.papelera.count({ where }),
    db.papelera.groupBy({ by: ["tipo"], _count: true }),
  ]);
  const enTotal = conteo.reduce((a, c) => a + c._count, 0);
  const url = conFiltros("/admin/papelera", { tipo: sp.tipo, q: sp.q });
  return (
    <>
      <Link href="/admin" className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-neutral-500 hover:text-black"><ChevronLeft size={15} /> Admin</Link>
      <Encabezado titulo="Papelera" subtitulo="Todo lo que se elimina en la app llega aquí con sus datos y vínculos completos. Nada se borra solo." />
      <Pildoras etiqueta="Tipo" activa={sp.tipo ?? ""} url={(id) => url({ tipo: id || undefined, p: undefined })} opciones={[{ id: "", txt: "Todo", n: enTotal }, ...conteo.sort((a, b) => b._count - a._count).map((c) => ({ id: c.tipo, txt: TIPOS_PAPELERA[c.tipo] ?? c.tipo, n: c._count }))]} />
      <form className="my-4 flex flex-wrap gap-2" role="search">
        {sp.tipo && <input type="hidden" name="tipo" value={sp.tipo} />}
        <input name="q" defaultValue={sp.q} placeholder="Buscar por nombre" aria-label="Buscar en la papelera" className="input min-h-10 max-w-sm" /><button className="btn min-h-10">Buscar</button>
      </form>
      <ListaPapelera enTotal={enTotal} items={items.map((p) => ({ id: p.id, tipo: TIPOS_PAPELERA[p.tipo] ?? p.tipo, titulo: p.titulo, detalle: p.detalle, autor: p.autor, cuando: fmtMx(p.creado), incluye: textoResumen(JSON.parse(p.resumen)) }))} />
      <Paginas pagina={pagina} total={total} porPagina={POR_PAGINA} url={(p) => url({ p: String(p) })} />
    </>
  );
}
