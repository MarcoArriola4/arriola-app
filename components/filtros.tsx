import Link from "next/link";

/** Píldoras de filtro con su conteo. */
export function Pildoras({ opciones, activa, url, etiqueta }: { opciones: { id: string; txt: string; n?: number; tono?: "rojo" }[]; activa: string; url: (id: string) => string; etiqueta: string }) {
  return (
    <nav aria-label={etiqueta} className="flex gap-1.5 overflow-x-auto pb-1">
      {opciones.map((o) => {
        const si = o.id === activa;
        return (
          <Link key={o.id || "todos"} href={url(o.id)} aria-current={si ? "true" : undefined}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium ring-1 transition ${si ? "bg-carbon text-white ring-carbon" : "bg-white text-neutral-600 ring-black/10 hover:bg-neutral-50 hover:text-carbon"}`}>
            {o.txt}{o.n != null && <span className={`cifra ${si ? "opacity-70" : o.tono === "rojo" && o.n ? "font-semibold text-red-600" : "opacity-50"}`}>{o.n.toLocaleString("es-MX")}</span>}
          </Link>
        );
      })}
    </nav>
  );
}

/** Arma una dirección conservando los filtros actuales. */
export const conFiltros = (base: string, actuales: Record<string, string | undefined>) => (cambios: Record<string, string | undefined>) => {
  const q = new URLSearchParams(Object.entries({ ...actuales, ...cambios }).filter(([, v]) => v) as [string, string][]);
  return q.size ? `${base}?${q}` : base;
};

export function Paginas({ pagina, total, porPagina, url }: { pagina: number; total: number; porPagina: number; url: (p: number) => string }) {
  const paginas = Math.ceil(total / porPagina);
  if (paginas <= 1) return null;
  return (
    <div className="mt-4 flex items-center justify-between text-sm">
      <span className="text-neutral-500">Página {pagina} de {paginas}</span>
      <div className="flex gap-2">
        {pagina > 1 && <Link href={url(pagina - 1)} className="btn min-h-10">← Anterior</Link>}
        {pagina < paginas && <Link href={url(pagina + 1)} className="btn min-h-10">Siguiente →</Link>}
      </div>
    </div>
  );
}

/** Pestañas de una sección. */
export function Pestanas({ opciones, activa }: { opciones: { id: string; txt: string; href: string; n?: number }[]; activa: string }) {
  return (
    <div className="flex max-w-full gap-1 overflow-x-auto border-b border-linea" role="tablist">
      {opciones.map((o) => (
        <Link key={o.id} href={o.href} scroll={false} role="tab" aria-selected={o.id === activa}
          className={`-mb-px inline-flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm font-medium transition ${o.id === activa ? "border-marca-oscuro text-carbon" : "border-transparent text-neutral-500 hover:text-carbon"}`}>
          {o.txt}{o.n != null && <span className="cifra rounded-full bg-black/[0.06] px-1.5 text-[11px]">{o.n}</span>}
        </Link>
      ))}
    </div>
  );
}
