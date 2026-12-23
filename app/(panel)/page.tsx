import Link from "next/link";
import { ArrowRight, Bell, CheckCircle2 } from "lucide-react";
import { db } from "@/lib/db";
import { requerirSesion } from "@/lib/auth";
import { TIPOS_OFICIO, fmtFecha } from "@/lib/catalogos";
import { cargarInhabiles } from "@/lib/inhabiles";
import { ESTATUS, IDS_ESTATUS, contarEstatus } from "@/lib/estatus";
import { vencimientos } from "@/lib/consultas";
import { fmtFechaHora, pendientesPorPresentar } from "@/lib/pendientes";
import { DIAS_NOVEDAD, REVISAR, marcasConEstatus, novedades, porRevisar } from "@/lib/panel";
import { FilaPendiente } from "@/components/pendiente";
import { Plazo, PlazoOficio } from "@/components/ui";

export const metadata = { title: "Inicio" };

export default async function Inicio({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const [sesion, { error }, inhabiles] = await Promise.all([requerirSesion(), searchParams, cargarInhabiles()]);
  const ahora = new Date();
  const [recordatorios, pendientes, nov, marcas, vence, noContratadas] = await Promise.all([
    db.recordatorio.findMany({ where: { usuarioId: sesion.id, hecho: false, recordarEn: { lte: ahora } }, orderBy: { recordarEn: "asc" }, take: 3 }),
    pendientesPorPresentar(db, inhabiles),
    novedades(ahora),
    marcasConEstatus(),
    vencimientos({ desdeDias: -30, hastaDias: 90 }),
    db.marcaNoContratada.count({ where: { revisar: { not: null }, expedienteId: null } }),
  ]);
  const abiertos = pendientes.filter((p) => !p.e.antiguo && p.e.situacion === "ABIERTO");
  const urgentes = abiertos.filter((p) => p.e.color === "rojo");
  const sinConfirmar = pendientes.filter((p) => p.e.situacion === "SIN_CONFIRMAR").length;
  const antiguos = pendientes.filter((p) => p.e.antiguo).length;
  const conteo = contarEstatus(marcas.map((x) => x.est));
  const revisar = porRevisar(marcas);
  const ultima = marcas.reduce<Date | null>((a, x) => (x.m.marcanetSync && !x.m.marcanetError && (!a || x.m.marcanetSync > a) ? x.m.marcanetSync : a), null);
  const h = Number(ahora.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "America/Mexico_City" })) % 24;
  const saludo = h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
  const novedadesImpi = [
    { t: "Oficios nuevos", n: nov.nuevos.length, href: "/notificaciones", items: nov.nuevos.map((n) => ({ id: n.id, m: n.expediente, d: TIPOS_OFICIO[n.tipo] ?? n.tipo, extra: <PlazoOficio n={n} /> })) },
    { t: "Sin avisar al cliente", n: nov.sinAvisar.length, href: "/notificaciones", items: nov.sinAvisar.map((n) => ({ id: n.id, m: n.expediente, d: TIPOS_OFICIO[n.tipo] ?? n.tipo, extra: <PlazoOficio n={n} /> })) },
    ...([["Concesiones", nov.concesiones, "/comercial/oportunidades?ver=titulos"], ["Negativas", nov.negativas, "/comercial/oportunidades?ver=negativas"], ["Abandonos", nov.abandonos, "/expedientes?estatus=ABANDONADA"]] as const).map(([t, l, href]) => ({
      t, n: l.length, href, items: l.map((o) => ({ id: o.id, m: o.expediente, d: o.descripcion, extra: <span className="cifra text-xs text-neutral-500">{fmtFecha(o.fechaNotificacion ?? o.fechaOficio)}</span> })),
    })),
  ];
  const porVencer = vence.filter((v) => !v.contratada);

  return (
    <div className="space-y-9">
      {error === "solo-admin" && <p role="alert" className="rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700">Esa sección es solo para administradores.</p>}
      {error === "sin-permiso" && <p role="alert" className="rounded-lg bg-red-50 px-4 py-2.5 text-sm text-red-700">No tienes permiso para esa sección. Pídeselo al administrador.</p>}

      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="font-titulo text-[2rem] font-semibold leading-tight tracking-tight text-carbon">{saludo}, {sesion.nombre.split(" ")[0]}</h1>
        <p className="text-sm text-neutral-500 first-letter:uppercase">{ahora.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Mexico_City" })}</p>
      </header>

      {recordatorios.length > 0 && (
        <Link href="/notas" className="!mt-5 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 transition hover:bg-amber-50">
          <Bell size={16} className="shrink-0 text-amber-600" aria-hidden />
          <span className="min-w-0 flex-1 truncate">{recordatorios.map((r) => r.texto).join(" · ")}</span>
          <ArrowRight size={15} className="shrink-0 opacity-60" aria-hidden />
        </Link>
      )}

      {/* 1. Urgente */}
      <section>
        <Titulo href="/pendientes" enlace={`Ver los ${abiertos.length} por presentar`} nota={[sinConfirmar && `${sinConfirmar} sin confirmar en IMPI`, antiguos && `${antiguos} antiguos por revisar`].filter(Boolean).join(" · ")}>
          Urgente por presentar {urgentes.length > 0 && <span className="cifra ml-1 rounded-full bg-red-600 px-2 py-0.5 text-sm text-white">{urgentes.length}</span>}
        </Titulo>
        {abiertos.length === 0 ? (
          <div className="card flex items-center justify-center gap-2 px-4 py-10 text-sm text-marca-oscuro"><CheckCircle2 size={18} aria-hidden /> Todo lo contratado ya se presentó.</div>
        ) : (
          <ul className="card divide-y divide-black/5 overflow-hidden">
            {(urgentes.length ? urgentes : abiertos).slice(0, 7).map((p) => <FilaPendiente key={p.s.id} p={p} compacta editable={sesion.permisos.has("contrataciones")} />)}
          </ul>
        )}
        {urgentes.length > 7 && <Link href="/pendientes?grupo=urgentes" className="mt-2 inline-block px-1 text-sm font-medium text-neutral-600 hover:text-black">Ver los otros {urgentes.length - 7} urgentes →</Link>}
      </section>

      {/* 2. Novedades del IMPI */}
      <section>
        <Titulo href="/actualizaciones" enlace="Centro de actualizaciones" nota={`Últimos ${DIAS_NOVEDAD} días`}>Novedades del IMPI</Titulo>
        <div className="card divide-y divide-black/5 overflow-hidden">
          {novedadesImpi.map((x) => (
            <details key={x.t} className="group">
              <summary className={`flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2.5 text-sm [&::-webkit-details-marker]:hidden ${x.n ? "hover:bg-neutral-50" : "pointer-events-none"}`} tabIndex={x.n ? 0 : -1}>
                <span className={`cifra w-9 text-right text-xl font-semibold ${x.n ? "text-carbon" : "text-neutral-300"}`}>{x.n}</span>
                <span className={x.n ? "font-medium" : "text-neutral-500"}>{x.t}</span>
                {x.n > 0 && <span className="ml-auto text-xs text-neutral-500"><span className="group-open:hidden">Ver ↓</span><span className="hidden group-open:inline">Ocultar ↑</span></span>}
              </summary>
              <ul className="divide-y divide-black/5 border-t border-black/5 bg-neutral-50/60">
                {x.items.slice(0, 8).map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 pl-16 pr-4 text-sm">
                    <div className="min-w-0 flex-1 basis-52">
                      <Link href={`/clientes/${i.m.clienteId}?marca=${i.m.id}`} className="font-medium hover:underline">{i.m.denominacion}</Link>
                      <span className="block truncate text-xs text-neutral-500">{i.m.cliente.nombre} · {i.d}</span>
                    </div>
                    {i.extra}
                  </li>
                ))}
                <li className="py-2 pl-16 pr-4"><Link href={x.href} className="text-sm font-medium text-neutral-600 hover:text-black">Abrir la lista completa →</Link></li>
              </ul>
            </details>
          ))}
        </div>
      </section>

      {/* 3. Estado general */}
      <section>
        <Titulo href="/expedientes" enlace="Ver todas" nota={`${marcas.length.toLocaleString("es-MX")} marcas administradas`}>Estado general</Titulo>
        <div className="mb-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
          {IDS_ESTATUS.filter((k) => conteo[k]).map((k) => <span key={k} className={ESTATUS[k].punto} style={{ flexGrow: conteo[k] }} />)}
        </div>
        <ul className="grid grid-cols-2 gap-x-6 sm:grid-cols-4">
          {IDS_ESTATUS.map((k) => (
            <li key={k} className="border-b border-linea">
              <Link href={`/expedientes?estatus=${k}`} className="flex min-h-14 items-center gap-2.5 py-2 transition hover:bg-black/[0.03]">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${ESTATUS[k].punto}`} aria-hidden />
                <span className="min-w-0"><span className="cifra block text-xl font-semibold leading-tight">{conteo[k].toLocaleString("es-MX")}</span><span className="block text-xs text-neutral-600">{ESTATUS[k].txt}</span></span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-9 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-7">
        {/* 4. Próximos vencimientos */}
        <section>
          <Titulo href="/vencimientos" enlace="Ver todos" nota={`${porVencer.filter((v) => v.tipo === "DDU").length} declaraciones · ${porVencer.filter((v) => v.tipo === "RENOVACION").length} renovaciones sin contratar en 90 días`}>Próximos vencimientos</Titulo>
          <ul className="card divide-y divide-black/5 overflow-hidden">
            {porVencer.length === 0 && <li className="px-4 py-8 text-center text-sm text-neutral-500">Nada vence en los próximos 90 días.</li>}
            {porVencer.slice(0, 7).map((v) => (
              <li key={v.expedienteId + v.tipo}>
                <Link href={`/clientes/${v.clienteId}?marca=${v.expedienteId}`} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-neutral-50">
                  <span className="min-w-0 flex-1"><span className="block truncate font-medium">{v.denominacion}</span><span className="block truncate text-xs text-neutral-500">{v.cliente} · {v.tipo === "DDU" ? "Declaración de uso" : "Renovación"} · {fmtFecha(v.fecha)}</span></span>
                  <Plazo fecha={v.fecha} />
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {/* 5. Revisar */}
        <section>
          <Titulo nota={ultima ? `Última consulta correcta: ${fmtFechaHora(ultima)}` : undefined}>Revisar</Titulo>
          <ul className="card divide-y divide-black/5 overflow-hidden">
            {Object.entries(REVISAR).map(([k, r]) => <Revisar key={k} n={revisar[k].length} txt={r.txt} ayuda={r.ayuda} href={k === "fallidas" ? "/actualizaciones?ver=fallidas" : `/expedientes?revisar=${k}`} />)}
            <Revisar n={noContratadas} txt="No contratadas por confirmar" ayuda="Podrían ser una marca que ya administras" href="/comercial/oportunidades?ver=no-contratadas&estado=revisar" />
          </ul>
        </section>
      </div>
    </div>
  );
}

function Titulo({ children, nota, href, enlace }: { children: React.ReactNode; nota?: string; href?: string; enlace?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <div><h2 className="text-lg font-semibold tracking-tight">{children}</h2>{nota && <p className="text-xs text-neutral-500">{nota}</p>}</div>
      {href && <Link href={href} className="text-sm font-medium text-neutral-600 hover:text-black">{enlace} →</Link>}
    </div>
  );
}

function Revisar({ n, txt, ayuda, href }: { n: number; txt: string; ayuda: string; href: string }) {
  const c = <><span className={`cifra w-11 shrink-0 text-right text-lg font-semibold ${n ? "text-carbon" : "text-neutral-300"}`}>{n.toLocaleString("es-MX")}</span><span className="min-w-0"><span className="block text-sm font-medium">{txt}</span><span className="block text-xs text-neutral-500">{ayuda}</span></span></>;
  return <li>{n ? <Link href={href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-neutral-50">{c}</Link> : <div className="flex items-center gap-3 px-4 py-2.5 opacity-60">{c}</div>}</li>;
}
