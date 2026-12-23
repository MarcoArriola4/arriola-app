import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, ChevronLeft, FileDown, FileText, Mail, MessageCircle, Phone, Plus, SearchCheck } from "lucide-react";
import { db } from "@/lib/db";
import { requerirSesion } from "@/lib/auth";
import { TIPOS_EXPEDIENTE, TIPOS_SERVICIO, esSigno, fmtFecha, mxn, normalizarNombre } from "@/lib/catalogos";
import { ESTATUS, IDS_ESTATUS, contarEstatus, estatusDe, type Estatus } from "@/lib/estatus";
import { cargarInhabiles } from "@/lib/inhabiles";
import { queSigue, type QueSigue } from "@/lib/que-sigue";
import { digitosTel, enlaceWhats } from "@/lib/telefono";
import { INCLUIR_NC, vistaNoContratada } from "@/lib/vista-no-contratada";
import { EstadoPago, Origen, Parcialidades, Plazo, Vacio } from "@/components/ui";
import { ChipEstatus, EstatusMarca } from "@/components/estatus";
import { Abono, EditarCliente, EditarServicio, HerramientasCliente } from "@/components/ficha";
import { FichaMarca, INCLUIR_FICHA, type Exp } from "@/components/ficha-marca";
import { Pestanas } from "@/components/filtros";
import { MenuOpciones } from "@/components/menu-opciones";
import { ActualizarNoContratadas, FilaNoContratada } from "@/components/no-contratada";
import { FilaDeudor } from "@/components/seguimiento-deuda";
import { SeccionAuditoria } from "@/components/seccion-auditoria";

// La consulta a MARCanet de una marca puede tardar ~20 s
export const maxDuration = 60;

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const c = await db.cliente.findUnique({ where: { id: (await params).id }, select: { nombre: true } });
  return { title: c?.nombre ?? "Cliente" };
}

type Vista = { e: Exp; est: Estatus; sigue: QueSigue };
const urgencia = (v: Vista) => (["ABANDONADA", "CADUCADA"].includes(v.est.id) && !v.sigue.fecha ? 90000 : 0) + (v.sigue.tono === "rojo" ? 0 : v.sigue.tono === "ambar" ? 1000 : 5000) + Math.min(4000, Math.max(-900, v.sigue.dias ?? 3999));

export default async function PerfilCliente({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ marca?: string; ver?: string; ok?: string }> }) {
  const [{ id }, sp, sesion, inhabiles] = await Promise.all([params, searchParams, requerirSesion(), cargarInhabiles()]);
  const puede = (p: string) => sesion.permisos.has(p);
  const [c, noContratadas, auditorias] = await Promise.all([
    db.cliente.findUnique({ where: { id }, include: { expedientes: { include: INCLUIR_FICHA, orderBy: [{ actualizado: "desc" }] } } }),
    db.marcaNoContratada.findMany({ where: { clienteId: id }, include: INCLUIR_NC, orderBy: { denominacion: "asc" } }),
    puede("reporte2") ? db.auditoria.findMany({ where: { clienteId: id }, orderBy: { creado: "desc" } }) : [],
  ]);
  if (!c) notFound();

  const ver = sp.marca ? "administradas" : ["no-contratadas", "cobros", "historial", "auditorias"].includes(sp.ver ?? "") ? sp.ver! : "administradas";
  const vistas: Vista[] = c.expedientes.map((e) => { const est = estatusDe(e); return { e, est, sigue: queSigue(e, est, inhabiles) }; }).sort((a, b) => urgencia(a) - urgencia(b) || a.e.denominacion.localeCompare(b.e.denominacion, "es"));
  const sel = vistas.find((v) => v.e.id === sp.marca) ?? null;
  const servicios = c.expedientes.flatMap((e) => e.servicios.map((s) => ({ s, e })));
  const contratado = servicios.reduce((a, { s }) => a + (s.costo ?? 0), 0);
  const pagado = servicios.reduce((a, { s }) => a + s.pagado, 0);
  const debe = servicios.reduce((a, { s }) => a + Math.max(0, (s.costo ?? 0) - s.pagado), 0);
  const conteo = contarEstatus(vistas.map((v) => v.est));
  const proximo = vistas.filter((v) => v.sigue.fecha).sort((a, b) => a.sigue.fecha!.getTime() - b.sigue.fecha!.getTime()).find((v) => v.sigue.dias! >= 0 || v.sigue.tono === "rojo") ?? null;
  const tel = digitosTel(c.telefono);
  const whats = enlaceWhats(c.telefono);
  const abiertasNC = noContratadas.filter((m) => !m.expedienteId);
  const url = (v?: string) => `/clientes/${c.id}${v ? `?ver=${v}` : ""}`;

  return (
    <>
      <Link href="/clientes" className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-neutral-500 hover:text-black"><ChevronLeft size={15} aria-hidden /> Clientes</Link>
      {sp.ok === "alta" && <p role="status" className="mb-4 flex items-center gap-2 rounded-lg bg-marca-claro px-4 py-2.5 text-sm text-marca-oscuro"><CheckCircle2 size={16} aria-hidden /> Servicio dado de alta.</p>}

      <header className="mb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-titulo text-[2.1rem] font-semibold leading-tight tracking-tight">{c.nombre}</h1>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-600">
              {c.telefono ? <a href={`tel:${tel}`} className="inline-flex items-center gap-1.5 hover:text-black"><Phone size={14} aria-hidden /> {c.telefono}</a> : <span className="text-neutral-400">Sin teléfono</span>}
              {c.email ? <a href={`mailto:${c.email}`} className="inline-flex min-w-0 items-center gap-1.5 break-all hover:text-black"><Mail size={14} className="shrink-0" aria-hidden /> {c.email}</a> : <span className="text-neutral-400">Sin correo</span>}
              {c.rfc && <span>RFC {c.rfc}</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {whats && <a href={whats} target="_blank" rel="noreferrer" className="btn min-h-10"><MessageCircle size={14} aria-hidden /> WhatsApp</a>}
            <MenuOpciones>
              <Link href={`/clientes/${c.id}/reporte`} className="btn"><FileText size={14} /> Reporte rápido</Link>
              {puede("reporte2") && <Link href={`/clientes/${c.id}/auditoria`} className="btn"><SearchCheck size={14} /> Reporte 2</Link>}
              {puede("altas") && <EditarCliente c={{ id: c.id, nombre: c.nombre, telefono: c.telefono, email: c.email, rfc: c.rfc, notas: c.notas }} />}
              {sesion.rol === "ADMIN" && <HerramientasCliente c={{ id: c.id, nombre: c.nombre }} marcas={c.expedientes.length} />}
            </MenuOpciones>
            {puede("altas") && <Link href={`/admin/alta?cliente=${c.id}`} className="btn-primario min-h-10"><Plus size={14} aria-hidden /> Agregar servicio</Link>}
          </div>
        </div>
        <dl className="mt-5 grid gap-x-8 gap-y-3 border-y border-linea py-4 text-sm sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1.3fr)]">
          <div><dt className="text-xs text-neutral-500">Saldo</dt><dd className={`cifra text-2xl font-semibold ${debe > 0 ? "text-red-600" : "text-marca-oscuro"}`}>{mxn.format(debe)}</dd></div>
          <div><dt className="text-xs text-neutral-500">Próximo vencimiento</dt><dd>{proximo ? <Link href={`${url()}?marca=${proximo.e.id}`} className="hover:underline"><b className="font-semibold">{proximo.e.denominacion}</b> · {fmtFecha(proximo.sigue.fecha)} <Plazo fecha={proximo.sigue.fecha!} /></Link> : <span className="text-neutral-500">Ninguno</span>}</dd></div>
          <div><dt className="text-xs text-neutral-500">{vistas.length} {vistas.length === 1 ? "marca o trámite" : "marcas y trámites"}</dt><dd className="mt-1 flex flex-wrap gap-1.5">{IDS_ESTATUS.filter((k) => conteo[k]).map((k) => <ChipEstatus key={k} id={k} txt={`${ESTATUS[k].txt}: ${conteo[k]}`} />)}</dd></div>
        </dl>
        {c.notas && <p className="mt-3 whitespace-pre-line text-sm text-neutral-600">{c.notas}</p>}
      </header>

      <Pestanas activa={ver} opciones={[
        { id: "administradas", txt: "Administradas", href: url(), n: vistas.length }, { id: "no-contratadas", txt: "No contratadas", href: url("no-contratadas"), n: abiertasNC.length },
        { id: "cobros", txt: "Cobros", href: url("cobros"), n: servicios.length }, { id: "historial", txt: "Historial", href: url("historial") }, ...(puede("reporte2") ? [{ id: "auditorias", txt: "Auditorías", href: url("auditorias"), n: auditorias.length }] : []),
      ]} />

      <div className="mt-5">
        {ver === "administradas" && (sel ? (
          <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="hidden lg:block"><Lista vistas={vistas} clienteId={c.id} cliente={c.nombre} selId={sel.e.id} /></aside>
            <div className="min-w-0"><Link href={url()} scroll={false} className="mb-3 inline-flex min-h-10 items-center gap-1 text-sm font-medium text-neutral-600 hover:text-black"><ChevronLeft size={15} aria-hidden /> Todas sus marcas</Link><FichaMarca key={sel.e.id} e={sel.e} permisos={sesion.permisos} inhabiles={inhabiles} telefono={c.telefono} /></div>
          </div>
        ) : (
          <>
            {vistas.length === 0 ? <div className="card"><Vacio>Este cliente aún no tiene marcas.</Vacio></div> : <Tabla vistas={vistas} clienteId={c.id} cliente={c.nombre} />}
            {puede("altas") && <div className="mt-4 flex flex-wrap gap-2"><Link href={`/admin/alta?cliente=${c.id}&servicio=MARCA`} className="btn min-h-10"><Plus size={14} aria-hidden /> Agregar marca</Link><Link href={`/admin/alta?cliente=${c.id}&servicio=PATENTE`} className="btn min-h-10"><Plus size={14} aria-hidden /> Agregar patente o diseño</Link></div>}
          </>
        ))}

        {ver === "no-contratadas" && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <ActualizarNoContratadas ids={abiertasNC.filter((m) => m.expediente).map((m) => m.id)} />
              {puede("exportar") && abiertasNC.length > 0 && <a href={`/api/no-contratadas?cliente=${c.id}`} className="btn min-h-10"><FileDown size={14} aria-hidden /> Descargar Excel para asignar</a>}
            </div>
            <ul className="card divide-y divide-black/5">
              {noContratadas.length === 0 && <li><Vacio>Ninguna. Haz un Reporte 2 para buscar qué más tiene este cliente en el IMPI.</Vacio></li>}
              {[...noContratadas].sort((a, b) => Number(!!a.expedienteId) - Number(!!b.expedienteId)).map((m) => <FilaNoContratada key={m.id} permisos={{ marcas: puede("marcas"), altas: puede("altas"), eliminar: puede("eliminar") }} m={vistaNoContratada(m, new Map(c.expedientes.map((e) => [e.id, e])))} />)}
            </ul>
          </>
        )}

        {ver === "cobros" && (
          <>
            <p className="mb-3 text-sm text-neutral-600">Contratado <b className="cifra text-carbon">{mxn.format(contratado)}</b> · pagado <b className="cifra text-marca-oscuro">{mxn.format(pagado)}</b> · saldo <b className={`cifra ${debe ? "text-red-600" : "text-carbon"}`}>{mxn.format(debe)}</b></p>
            {debe > 0 && puede("ver_pagos") && <div className="card mb-4"><FilaDeudor d={{ id: c.id, nombre: "Seguimiento del saldo", debe, seguimiento: c.seguimiento, nota: c.seguimientoNota, fecha: c.seguimientoFecha?.toISOString() ?? null, autor: c.seguimientoAutor }} /></div>}
            <div className="card overflow-x-auto">
              {servicios.length === 0 ? <Vacio>Sin cobros registrados.</Vacio> : (
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="border-b border-linea"><tr><th className="th">Marca</th><th className="th">Servicio</th><th className="th">Fecha</th><th className="th text-right">Costo</th><th className="th text-right">Pagado</th><th className="th">Estado</th><th className="th"></th></tr></thead>
                  <tbody className="divide-y divide-black/5">
                    {servicios.sort((a, b) => (b.s.fechaContratacion ?? b.s.creado).getTime() - (a.s.fechaContratacion ?? a.s.creado).getTime()).map(({ s, e }) => (
                      <tr key={s.id}>
                        <td className="td"><Link href={`${url()}?marca=${e.id}`} className="font-medium hover:underline">{e.denominacion}</Link></td>
                        <td className="td">{TIPOS_SERVICIO[s.tipo] ?? s.tipo} <Origen origen={s.origenVenta} />{s.vendedor && <span className="block text-[11px] text-neutral-500">vendió {s.vendedor}</span>}</td>
                        <td className="td whitespace-nowrap text-neutral-600">{fmtFecha(s.fechaContratacion)}</td>
                        <td className="td cifra whitespace-nowrap text-right">{s.costo ? mxn.format(s.costo) : "—"}<Parcialidades s={s} /></td>
                        <td className="td cifra whitespace-nowrap text-right">{mxn.format(s.pagado)}<span className="block text-xs text-neutral-400">{s.banco}</span></td>
                        <td className="td"><EstadoPago estado={s.estadoPago} /></td>
                        <td className="td"><div className="flex items-center justify-end gap-1">{s.estadoPago !== "PAGADO" && puede("cobros") && <Abono servicioId={s.id} restante={(s.costo ?? 0) - s.pagado} />}{puede("cobros") && <EditarServicio s={{ id: s.id, tipo: s.tipo, fechaContratacion: s.fechaContratacion?.toISOString().slice(0, 10) ?? "", costo: s.costo, pagado: s.pagado, banco: s.banco, origenVenta: s.origenVenta, vendedor: s.vendedor, notas: s.notas }} />}</div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}

        {ver === "historial" && <Historial expedientes={c.expedientes} base={url()} />}

        {ver === "auditorias" && puede("reporte2") && (
          <>
            <SeccionAuditoria clienteId={c.id} a={auditorias[0] ?? null} />
            {auditorias.length > 1 && <ul className="card divide-y divide-black/5">{auditorias.slice(1).map((a) => <li key={a.id}><Link href={`/auditorias/${a.id}`} className="flex justify-between gap-4 px-4 py-3 text-sm hover:bg-neutral-50"><span className="font-medium">Reporte 2 del {fmtFecha(a.creado)}</span><span className="text-neutral-500">{a.autor}</span></Link></li>)}</ul>}
          </>
        )}
      </div>
    </>
  );
}

/** "EMPRESA UNO S.A. DE C.V." y "EMPRESA UNO, S.A. DE C.V." van juntas. El grupo con lo más urgente va primero. */
function porTitular(vistas: Vista[], cliente: string) {
  const g = new Map<string, Vista[]>();
  for (const v of vistas) {
    const k = normalizarNombre(v.e.titular ?? cliente).replace(/[^A-Z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    g.set(k, [...(g.get(k) ?? []), v]);
  }
  return [...g.entries()].map(([clave, items]) => ({ clave, nombre: items[0].e.titular ?? cliente, items }));
}

function Tabla({ vistas, clienteId, cliente }: { vistas: Vista[]; clienteId: string; cliente: string }) {
  const grupos = [...porTitular(vistas.filter((v) => esSigno(v.e.tipo)), cliente), ...[{ clave: "", nombre: "Patentes, diseños y otros", items: vistas.filter((v) => !esSigno(v.e.tipo)) }].filter((g) => g.items.length)];
  return (
    <div className="space-y-6">
      {grupos.map((g) => (
        <section key={g.clave || "otros"}>
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-sm font-semibold">{g.nombre} <span className="font-normal text-neutral-500">· {g.items.length}</span></h2>{g.clave && <Link href={`/clientes/${clienteId}/reporte?titular=${encodeURIComponent(g.clave)}`} className="text-xs font-medium text-neutral-600 hover:text-black hover:underline">Reporte de este titular</Link>}</div>
          <ul className="card divide-y divide-black/5 overflow-hidden">
            {g.items.map(({ e, est, sigue }) => (
              <li key={e.id}>
                <Link href={`/clientes/${clienteId}?marca=${e.id}`} scroll={false} className="grid gap-x-5 gap-y-1.5 px-4 py-3 text-sm transition hover:bg-neutral-50 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.8fr)_minmax(0,1.4fr)] md:items-center">
                  <span className="min-w-0"><span className="block break-words font-semibold">{e.denominacion}</span><span className="block text-xs text-neutral-500">{e.tipo !== "MARCA" && `${TIPOS_EXPEDIENTE[e.tipo]} · `}Exp. {e.numeroExpediente ?? "s/n"}{e.numeroRegistro && ` · Reg. ${e.numeroRegistro}`}</span></span>
                  <EstatusMarca e={est} />
                  <span className={`min-w-0 text-xs ${sigue.tono === "rojo" ? "font-medium text-red-700" : sigue.tono === "ambar" ? "font-medium text-amber-800" : "text-neutral-600"}`}>{sigue.texto}{sigue.fecha && <> · {fmtFecha(sigue.fecha)} <Plazo fecha={sigue.fecha} /></>}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Lista({ vistas, clienteId, cliente, selId }: { vistas: Vista[]; clienteId: string; cliente: string; selId: string }) {
  const grupos = porTitular(vistas, cliente);
  return (
    <nav aria-label="Marcas del cliente" className="space-y-4">
      {grupos.map((g) => (
        <div key={g.clave}>
          {grupos.length > 1 && <p className="mb-1.5 px-1 text-xs font-semibold text-neutral-600">{g.nombre}</p>}
          <ul className="card divide-y divide-black/5 overflow-hidden">
            {g.items.map(({ e, est, sigue }) => (
              <li key={e.id}><Link href={`/clientes/${clienteId}?marca=${e.id}`} scroll={false} aria-current={e.id === selId ? "true" : undefined} className={`block px-3 py-2.5 text-sm ${e.id === selId ? "bg-marca-claro" : "hover:bg-neutral-50"}`}><span className="flex items-start gap-2"><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${ESTATUS[est.id].punto}`} aria-hidden /><span className="min-w-0"><span className="block break-words font-medium">{e.denominacion}</span><span className="block text-xs text-neutral-600">{est.txt}{sigue.tono !== "normal" && sigue.fecha && <span className={sigue.tono === "rojo" ? "text-red-700" : "text-amber-800"}> · {fmtFecha(sigue.fecha)}</span>}</span></span></span></Link></li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Historial({ expedientes, base }: { expedientes: Exp[]; base: string }) {
  const todo = [
    ...expedientes.flatMap((e) => e.eventos.map((v) => ({ id: v.id, fecha: v.fecha, e, txt: v.titulo, detalle: v.detalle, autor: v.autor }))),
    ...expedientes.flatMap((e) => e.notasMarca.map((v) => ({ id: v.id, fecha: v.creado, e, txt: "Nota", detalle: v.texto as string | null, autor: v.autor }))),
  ].sort((a, b) => b.fecha.getTime() - a.fecha.getTime()).slice(0, 300);
  if (!todo.length) return <div className="card"><Vacio>Sin movimientos.</Vacio></div>;
  return (
    <ol className="card divide-y divide-black/5">
      {todo.map((v) => (
        <li key={v.id} className="grid gap-x-5 gap-y-0.5 px-4 py-2.5 text-sm sm:grid-cols-[7rem_minmax(0,0.7fr)_minmax(0,1.6fr)]">
          <span className="cifra text-xs text-neutral-500">{fmtFecha(v.fecha)}</span>
          <Link href={`${base}?marca=${v.e.id}`} className="truncate font-medium hover:underline">{v.e.denominacion}</Link>
          <span className="min-w-0"><span className="block">{v.txt}{v.autor && <span className="text-xs text-neutral-400"> · {v.autor}</span>}</span>{v.detalle && <span className="block whitespace-pre-line text-xs text-neutral-600">{v.detalle}</span>}</span>
        </li>
      ))}
    </ol>
  );
}
