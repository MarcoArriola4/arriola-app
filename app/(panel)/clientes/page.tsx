import Link from "next/link";
import { db } from "@/lib/db";
import { requerirSesion } from "@/lib/auth";
import { normalizarNombre } from "@/lib/catalogos";
import { SELECT_ESTATUS, estatusDe } from "@/lib/estatus";
import { Encabezado, Vacio, VistaClientesMarcas } from "@/components/ui";
import { ActualizarTodas } from "@/components/actualizar-todas";
import { estadoBarrido } from "@/lib/marcanet/estado";

export const metadata = { title: "Clientes" };
export const maxDuration = 60;
const POR_PAGINA = 50;

export default async function Clientes({ searchParams }: { searchParams: Promise<{ q?: string; p?: string }> }) {
  const { q = "", p = "1" } = await searchParams;
  const sesion = await requerirSesion();
  const pagina = Math.max(1, Number(p) || 1);
  const t = q.trim();
  const where = t
    ? { OR: [{ nombreNorm: { contains: normalizarNombre(t), mode: "insensitive" as const } }, { telefono: { contains: t, mode: "insensitive" as const } }, { email: { contains: t.toLowerCase(), mode: "insensitive" as const } }, { expedientes: { some: { denominacion: { contains: t, mode: "insensitive" as const } } } }] }
    : {};
  const [total, clientes] = await Promise.all([
    db.cliente.count({ where }),
    db.cliente.findMany({
      where,
      include: { expedientes: { select: SELECT_ESTATUS }, _count: { select: { noContratadas: { where: { expedienteId: null } } } } },
      orderBy: { nombre: "asc" },
      skip: (pagina - 1) * POR_PAGINA,
      take: POR_PAGINA,
    }),
  ]);
  const paginas = Math.ceil(total / POR_PAGINA);
  const url = (n: number) => `/clientes?${new URLSearchParams({ ...(q && { q }), p: String(n) })}`;

  return (
    <>
      <Encabezado titulo="Clientes" subtitulo={`${total.toLocaleString("es-MX")} clientes · también puedes usar el buscador de arriba`}>
        <VistaClientesMarcas activa="clientes" />
        <ActualizarTodas barrido={await estadoBarrido()} esAdmin={sesion.rol === "ADMIN"} />
      </Encabezado>
      <form className="mb-4 flex gap-2" role="search">
        <label className="sr-only" htmlFor="q-clientes">Buscar clientes</label>
        <input id="q-clientes" name="q" defaultValue={q} placeholder="Buscar por nombre, teléfono, correo o marca" className="input min-h-10 max-w-md" />
        <button className="btn min-h-10">Buscar</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="border-b border-linea"><tr><th className="th">Cliente</th><th className="th">Teléfono</th><th className="th">Correo</th><th className="th text-right">Marcas</th><th className="th text-right">Registradas</th><th className="th text-right">No contratadas</th></tr></thead>
          <tbody className="divide-y divide-black/5">
            {clientes.map((c) => (
              <tr key={c.id}>
                <td className="td">
                  <Link href={`/clientes/${c.id}`} className="group flex items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-carbon font-titulo text-sm font-semibold text-marca" aria-hidden>{c.nombre.trim().charAt(0)}</span>
                    <span className="font-medium group-hover:underline">{c.nombre}</span>
                  </Link>
                </td>
                <td className="td whitespace-nowrap text-neutral-600">{c.telefono ?? "—"}</td>
                <td className="td max-w-[220px] truncate text-neutral-600">{c.email ?? "—"}</td>
                <td className="td cifra text-right font-medium">{c.expedientes.length}</td>
                <td className="td cifra text-right font-medium text-marca-oscuro">{c.expedientes.filter((e) => estatusDe(e).id === "REGISTRADA").length}</td>
                <td className="td cifra text-right text-neutral-600">{c._count.noContratadas || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {clientes.length === 0 && <Vacio>No se encontraron clientes.</Vacio>}
      </div>
      {paginas > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <span className="text-neutral-500">Página {pagina} de {paginas}</span>
          <div className="flex gap-2">
            {pagina > 1 && <Link href={url(pagina - 1)} className="btn">← Anterior</Link>}
            {pagina < paginas && <Link href={url(pagina + 1)} className="btn">Siguiente →</Link>}
          </div>
        </div>
      )}
    </>
  );
}
