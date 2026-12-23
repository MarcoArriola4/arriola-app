import Link from "next/link";
import { FileDown, MessageCircle } from "lucide-react";
import { db } from "@/lib/db";
import { requerirSesion } from "@/lib/auth";
import { claveVendedor, fmtFecha, nombrePropio, TIPOS_OFICIO } from "@/lib/catalogos";
import { vencimientos } from "@/lib/consultas";
import { concesionesRecientes } from "@/lib/concesiones";
import { ESTATUS, IDS_ESTATUS, estatusDeAuditada } from "@/lib/estatus";
import { filtrarNoContratadas } from "@/lib/filtro-no-contratadas";
import { SEGUIMIENTOS } from "@/lib/no-contratadas";
import { negativasImpugnables } from "@/lib/panel";
import { enlaceWhats } from "@/lib/telefono";
import { INCLUIR_NC, vistaNoContratada } from "@/lib/vista-no-contratada";
import { ConcesionesRecientes } from "@/components/concesiones-recientes";
import { Paginas, Pestanas, Pildoras, conFiltros } from "@/components/filtros";
import { FilaNoContratada } from "@/components/no-contratada";
import { AvisoVigencia } from "@/components/estatus";
import { marcasConEstatus } from "@/lib/panel";
import { Encabezado, Plazo, PlazoOficio, Vacio } from "@/components/ui";

export const metadata = { title: "Oportunidades" };
export const maxDuration = 60;
const POR_PAGINA = 40;

type Params = { ver?: string; q?: string; estado?: string; estatus?: string; p?: string; tipo?: string };

export default async function Oportunidades({ searchParams }: { searchParams: Promise<Params> }) {
  const [sp, sesion] = await Promise.all([searchParams, requerirSesion()]);
  const ver = sp.ver ?? "tramites";
  const [vence, titulos, negativas, nc] = await Promise.all([
    vencimientos({ desdeDias: -180, hastaDias: 180 }), concesionesRecientes(db), negativasImpugnables(), db.marcaNoContratada.count({ where: { expedienteId: null } }),
  ]);
  const tramites = vence.filter((v) => !v.contratada);
  const porOfrecer = titulos.filter((t) => !t.vendido);
  const sinVigencia = (await marcasConEstatus()).filter((x) => x.est.faltaVigencia).length;
  return (
    <>
      <Encabezado titulo="Oportunidades" subtitulo="Lo que tus clientes necesitan y todavía no te han contratado." />
      <Pestanas activa={ver} opciones={[
        { id: "tramites", txt: "Declaraciones y renovaciones", href: "/comercial/oportunidades", n: tramites.length },
        { id: "titulos", txt: "Títulos por ofrecer", href: "/comercial/oportunidades?ver=titulos", n: porOfrecer.length },
        { id: "negativas", txt: "Negativas impugnables", href: "/comercial/oportunidades?ver=negativas", n: negativas.length },
        { id: "no-contratadas", txt: "Marcas no contratadas", href: "/comercial/oportunidades?ver=no-contratadas", n: nc },
      ]} />
      <div className="mt-5">
        {ver === "titulos" ? <Titulos titulos={titulos} cobros={sesion.permisos.has("cobros")} />
          : ver === "negativas" ? <Negativas lista={negativas} />
          : ver === "no-contratadas" ? <NoContratadas sp={sp} sesion={sesion} />
          : <Tramites lista={tramites} tipo={sp.tipo} sinVigencia={sinVigencia} />}
      </div>
    </>
  );
}

function Ofrecer({ telefono, mensaje }: { telefono: string | null; mensaje: string }) {
  const w = enlaceWhats(telefono, mensaje);
  return w ? <a href={w} target="_blank" rel="noreferrer" className="btn min-h-10"><MessageCircle size={14} aria-hidden /> Ofrecer</a> : <span className="text-xs text-neutral-400">Sin teléfono</span>;
}

function Tramites({ lista, tipo, sinVigencia }: { lista: Awaited<ReturnType<typeof vencimientos>>; tipo?: string; sinVigencia: number }) {
  const n = (t: string) => lista.filter((v) => v.tipo === t).length;
  const visibles = lista.filter((v) => !tipo || v.tipo === tipo);
  return (
    <>
      <AvisoVigencia n={sinVigencia} />
      <Pildoras etiqueta="Trámite" activa={tipo ?? ""} url={(id) => `/comercial/oportunidades${id ? `?tipo=${id}` : ""}`} opciones={[{ id: "", txt: "Todas", n: lista.length }, { id: "DDU", txt: "Declaración de uso", n: n("DDU") }, { id: "RENOVACION", txt: "Renovación", n: n("RENOVACION") }]} />
      <ul className="card mt-3 divide-y divide-black/5">
        {visibles.length === 0 && <li><Vacio>Nada por ofrecer en los próximos 6 meses.</Vacio></li>}
        {visibles.map((v) => (
          <li key={v.expedienteId + v.tipo} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1 basis-60"><Link href={`/clientes/${v.clienteId}?marca=${v.expedienteId}`} className="font-semibold hover:underline">{v.denominacion}</Link><p className="truncate text-xs text-neutral-500">{v.cliente}{v.numeroRegistro && ` · Reg. ${v.numeroRegistro}`}</p></div>
            <div className="basis-52"><p>{v.tipo === "DDU" ? "Declaración de uso" : "Renovación"}</p><p className="text-xs text-neutral-500">{fmtFecha(v.fecha)} <Plazo fecha={v.fecha} /></p></div>
            <Ofrecer telefono={v.telefono} mensaje={`Hola, le saluda Arriola Abogados. Su marca ${v.denominacion}${v.numeroRegistro ? ` (registro ${v.numeroRegistro})` : ""} requiere ${v.tipo === "DDU" ? "presentar la declaración de uso" : "renovarse"}; la fecha es el ${fmtFecha(v.fecha)}. ¿Desea que le apoyemos con el trámite?`} />
          </li>
        ))}
      </ul>
    </>
  );
}

async function Titulos({ titulos, cobros }: { titulos: Awaited<ReturnType<typeof concesionesRecientes>>; cobros: boolean }) {
  if (!titulos.length) return <div className="card"><Vacio>Ninguna marca concedida en los últimos 90 días.</Vacio></div>;
  const usados = await db.servicio.groupBy({ by: ["vendedor"], where: { vendedor: { not: null } }, _count: true, orderBy: { _count: { vendedor: "desc" } }, take: 40 });
  return (
    <ConcesionesRecientes cobros={cobros} vendedores={[...new Set(usados.map((u) => nombrePropio(claveVendedor(u.vendedor!))))]} filas={titulos.map((c) => ({
      id: c.id, clienteId: c.clienteId, denominacion: c.denominacion, numeroExpediente: c.numeroExpediente, numeroRegistro: c.numeroRegistro, fechaConcesion: c.fechaConcesion!.toISOString(),
      notificado: c.tituloNotificado?.toISOString() ?? null, vendido: c.vendido?.toISOString() ?? null, nota: c.tituloNota, cliente: c.cliente.nombre, telefono: c.cliente.telefono,
    }))} />
  );
}

function Negativas({ lista }: { lista: Awaited<ReturnType<typeof negativasImpugnables>> }) {
  return (
    <ul className="card divide-y divide-black/5">
      {lista.length === 0 && <li><Vacio>Ninguna negativa en plazo sin contratar.</Vacio></li>}
      {lista.map((n) => (
        <li key={n.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
          <div className="min-w-0 flex-1 basis-60"><Link href={`/clientes/${n.expediente.clienteId}?marca=${n.expediente.id}`} className="font-semibold hover:underline">{n.expediente.denominacion}</Link><p className="truncate text-xs text-neutral-500">{n.expediente.cliente.nombre}{n.expediente.numeroExpediente && ` · Exp. ${n.expediente.numeroExpediente}`}</p></div>
          <div className="basis-56"><p>{TIPOS_OFICIO[n.tipo] ?? n.tipo}</p><PlazoOficio n={n} /></div>
          <Ofrecer telefono={n.expediente.cliente.telefono} mensaje={`Hola, le saluda Arriola Abogados. El IMPI resolvió en contra el registro de su marca ${n.expediente.denominacion}. Todavía se puede impugnar dentro del plazo. ¿Desea que le expliquemos sus opciones?`} />
        </li>
      ))}
    </ul>
  );
}

async function NoContratadas({ sp, sesion }: { sp: Params; sesion: Awaited<ReturnType<typeof requerirSesion>> }) {
  const todas = await db.marcaNoContratada.findMany({ include: INCLUIR_NC, orderBy: [{ cliente: { nombre: "asc" } }, { denominacion: "asc" }] });
  const abiertas = todas.filter((m) => !m.expedienteId);
  const base = sp.estado === "CONTRATADA" ? todas : abiertas;
  const lista = filtrarNoContratadas(base, sp);
  const pagina = Math.max(1, Number(sp.p) || 1);
  const visibles = lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  const posibles = new Map((await db.expediente.findMany({ where: { id: { in: visibles.map((m) => m.posibleExpedienteId).filter(Boolean) as string[] } }, select: { id: true, denominacion: true, numeroExpediente: true } })).map((e) => [e.id, e]));
  const url = conFiltros("/comercial/oportunidades", { ver: "no-contratadas", q: sp.q, estado: sp.estado, estatus: sp.estatus });
  const excel = `/api/no-contratadas?${new URLSearchParams(Object.entries({ q: sp.q, estado: sp.estado, estatus: sp.estatus }).filter(([, v]) => v) as [string, string][])}`;
  const permisos = { marcas: sesion.permisos.has("marcas"), altas: sesion.permisos.has("altas"), eliminar: sesion.permisos.has("eliminar") };
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-2xl text-sm text-neutral-600">Marcas que tus clientes tienen en el IMPI y no llevas tú. Salen del Reporte 2 y no cuentan en cobros, vencimientos ni avisos.</p>
        <div className="flex flex-wrap gap-2">
          {sesion.rol === "ADMIN" && <Link href="/admin/no-contratadas" className="btn min-h-10">Traer de auditorías</Link>}
          {sesion.permisos.has("exportar") && lista.length > 0 && sp.estado !== "CONTRATADA" && <a href={excel} className="btn-primario min-h-10"><FileDown size={14} aria-hidden /> Descargar Excel para asignar ({lista.length})</a>}
        </div>
      </div>
      <Pildoras etiqueta="Seguimiento" activa={sp.estado ?? ""} url={(id) => url({ estado: id || undefined, p: undefined })} opciones={[
        { id: "", txt: "Todas", n: abiertas.length }, ...Object.entries(SEGUIMIENTOS).map(([id, s]) => ({ id, txt: s.txt, n: todas.filter((m) => m.seguimiento === id).length })), { id: "revisar", txt: "Por confirmar", n: abiertas.filter((m) => m.revisar).length, tono: "rojo" as const },
      ]} />
      <form className="my-3 flex flex-wrap items-end gap-2" role="search">
        <input type="hidden" name="ver" value="no-contratadas" />{sp.estado && <input type="hidden" name="estado" value={sp.estado} />}
        <label className="min-w-0 flex-1 basis-60 sm:max-w-sm"><span className="label">Buscar</span><input name="q" defaultValue={sp.q} placeholder="Marca, cliente, expediente o registro" className="input min-h-10" /></label>
        <label><span className="label">Estatus en el IMPI</span><select name="estatus" defaultValue={sp.estatus ?? ""} className="input min-h-10 w-auto"><option value="">Todos</option>{IDS_ESTATUS.map((k) => { const c = base.filter((m) => estatusDeAuditada(m) === k).length; return c ? <option key={k} value={k}>{ESTATUS[k].txt} ({c})</option> : null; })}</select></label>
        <button className="btn min-h-10">Aplicar</button>
        {(sp.q || sp.estatus) && <Link href={url({ q: undefined, estatus: undefined })} className="btn min-h-10">Limpiar</Link>}
      </form>
      <ul className="card divide-y divide-black/5">
        {visibles.length === 0 && <li><Vacio>{todas.length ? "Nada con esos filtros." : "Todavía no hay marcas. Se llenan solas con cada Reporte 2; las de auditorías anteriores se traen desde Admin."}</Vacio></li>}
        {visibles.map((m) => <FilaNoContratada key={m.id} conCliente permisos={permisos} m={vistaNoContratada(m, posibles)} />)}
      </ul>
      <Paginas pagina={pagina} total={lista.length} porPagina={POR_PAGINA} url={(p) => url({ p: String(p) })} />
    </>
  );
}
