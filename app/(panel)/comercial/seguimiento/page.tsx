import Link from "next/link";
import { MessageCircle, Phone } from "lucide-react";
import { db } from "@/lib/db";
import { requerirAdmin } from "@/lib/auth";
import { fmtFecha, normalizarNombre } from "@/lib/catalogos";
import { diasRestantes } from "@/lib/plazos";
import { SEGUIMIENTOS, normalizarExpediente } from "@/lib/no-contratadas";
import { atraso, esCotizacion, esInteres } from "@/lib/seguimiento";
import { digitosTel, enlaceWhats } from "@/lib/telefono";
import { CERRADOS, estadoLead, fmtMx, txtResultado } from "@/lib/vendedoras";
import { Paginas, Pestanas, conFiltros } from "@/components/filtros";
import { Encabezado, Vacio } from "@/components/ui";

export const metadata = { title: "Seguimiento de vendedoras" };
export const dynamic = "force-dynamic";
const POR_PAGINA = 60;

export default async function Seguimiento({ searchParams }: { searchParams: Promise<{ ver?: string; v?: string; q?: string; p?: string }> }) {
  await requerirAdmin();
  const sp = await searchParams;
  const ver = sp.ver ?? "atrasados";
  const ahora = new Date();
  const [vendedoras, leads, cfg, nc] = await Promise.all([
    db.vendedora.findMany({ orderBy: [{ activa: "desc" }, { nombre: "asc" }], select: { id: true, nombre: true } }),
    db.lead.findMany({ where: { estado: { notIn: CERRADOS }, ...(sp.v && { vendedoraId: sp.v }) }, include: { vendedora: { select: { nombre: true } } } }),
    db.configuracion.findUnique({ where: { id: "main" }, select: { diasSeguimientoVendedoras: true } }),
    db.marcaNoContratada.findMany({ where: { expediente: { not: null } }, select: { expediente: true, clienteId: true, seguimiento: true } }),
  ]);
  const dias = cfg?.diasSeguimientoVendedoras ?? 3;
  const q = normalizarNombre(sp.q ?? "");
  const todos = leads.map((l) => ({ l, at: atraso(l, dias, ahora) })).filter(({ l }) => !q || normalizarNombre(`${l.nombre} ${l.marca ?? ""} ${l.expediente ?? ""} ${l.telefono}`).includes(q));
  const grupos: Record<string, typeof todos> = {
    atrasados: todos.filter((x) => x.at).sort((a, b) => a.at!.desde.getTime() - b.at!.desde.getTime()),
    interesados: todos.filter((x) => esInteres(x.l)).sort((a, b) => (b.l.ultimaLlamada?.getTime() ?? 0) - (a.l.ultimaLlamada?.getTime() ?? 0)),
    cotizaciones: todos.filter((x) => esCotizacion(x.l)).sort((a, b) => (a.l.ultimaLlamada?.getTime() ?? 0) - (b.l.ultimaLlamada?.getTime() ?? 0)),
  };
  const lista = grupos[ver] ?? grupos.atrasados;
  const pagina = Math.max(1, Number(sp.p) || 1);
  const url = conFiltros("/comercial/seguimiento", { ver: sp.ver, v: sp.v, q: sp.q });
  const porExp = new Map(nc.map((m) => [m.expediente!, m]));
  return (
    <>
      <Encabezado titulo="Seguimiento de vendedoras" subtitulo={`Un interesado o una cotización sin próxima fecha se marca atrasado a los ${dias} días.`}>
        <Link href="/llamadas" className="btn min-h-10">Panel Vendedoras y asignación</Link>
      </Encabezado>
      <Pestanas activa={ver} opciones={[
        { id: "atrasados", txt: "Atrasados", href: url({ ver: undefined, p: undefined }), n: grupos.atrasados.length }, { id: "interesados", txt: "Interesados", href: url({ ver: "interesados", p: undefined }), n: grupos.interesados.length }, { id: "cotizaciones", txt: "Cotizaciones sin respuesta", href: url({ ver: "cotizaciones", p: undefined }), n: grupos.cotizaciones.length },
      ]} />
      <form className="my-4 flex flex-wrap items-end gap-2" role="search">
        {sp.ver && <input type="hidden" name="ver" value={sp.ver} />}
        <label className="min-w-0 flex-1 basis-56 sm:max-w-sm"><span className="label">Buscar</span><input name="q" defaultValue={sp.q} placeholder="Nombre, marca, expediente o teléfono" className="input min-h-10" /></label>
        <label><span className="label">Vendedora</span><select name="v" defaultValue={sp.v ?? ""} className="input min-h-10 w-auto"><option value="">Todas</option>{vendedoras.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}</select></label>
        <button className="btn min-h-10">Aplicar</button>
      </form>
      <ul className="card divide-y divide-black/5">
        {lista.length === 0 && <li><Vacio>Nada en este grupo.</Vacio></li>}
        {lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map(({ l, at }) => {
          const e = estadoLead(l.estado);
          const m = porExp.get(normalizarExpediente(l.expediente) ?? "");
          const w = enlaceWhats(l.telefono);
          const t = digitosTel(l.telefono);
          return (
            <li key={l.id} className={`grid gap-x-5 gap-y-1.5 border-l-4 px-4 py-3 text-sm md:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_auto] md:items-center ${at ? "border-l-red-600" : "border-l-transparent"}`}>
              <div className="min-w-0"><p className="font-semibold">{l.nombre}</p><p className="truncate text-xs text-neutral-500">{[l.marca, l.expediente && `Exp. ${l.expediente}`].filter(Boolean).join(" · ") || "Sin marca"}</p>{m && <Link href={`/clientes/${m.clienteId}?ver=no-contratadas`} className="text-[11px] font-medium text-marca-oscuro hover:underline">No contratada · {SEGUIMIENTOS[m.seguimiento]?.txt}</Link>}</div>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-1.5 text-xs"><span className={`rounded-full px-2 py-0.5 font-medium ${e.cls}`}>{txtResultado(l.estado, l.canal)}</span>{at && <span className="font-semibold text-red-700">{at.porFecha ? `Tocaba el ${fmtMx(at.desde)}` : `Sin próxima fecha · ${-diasRestantes(l.ultimaLlamada ?? l.asignadoEl)} días`}</span>}{!at && l.volverLlamar && <span className="text-neutral-600">Próximo: {fmtMx(l.volverLlamar)}</span>}</p>
                {l.comentario && <p className="mt-0.5 line-clamp-2 text-xs text-neutral-700">“{l.comentario}”</p>}
                <p className="text-[11px] text-neutral-400">{l.vendedora.nombre}{l.ocultoEl && <b className="font-semibold text-neutral-600"> (lo ocultó de su lista)</b>} · {l.ultimaLlamada ? `último contacto ${fmtFecha(l.ultimaLlamada)}` : "sin contacto"}</p>
              </div>
              <div className="flex gap-2">{t.length >= 8 && <a href={`tel:${t}`} className="btn min-h-10" aria-label={`Llamar a ${l.nombre}`}><Phone size={14} aria-hidden /></a>}{w && <a href={w} target="_blank" rel="noreferrer" className="btn min-h-10" aria-label={`WhatsApp a ${l.nombre}`}><MessageCircle size={14} aria-hidden /></a>}</div>
            </li>
          );
        })}
      </ul>
      <Paginas pagina={pagina} total={lista.length} porPagina={POR_PAGINA} url={(p) => url({ p: String(p) })} />
    </>
  );
}
