import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { db } from "@/lib/db";
import { requerirSesion } from "@/lib/auth";
import { fmtFecha } from "@/lib/catalogos";
import { estadoBarrido } from "@/lib/marcanet/estado";
import { fmtFechaHora, consultaCorrecta, numeroValido } from "@/lib/pendientes";
import { marcasConEstatus, porRevisar } from "@/lib/panel";
import { nombreModo } from "@/lib/reporte-revision";
import { reintentarFallidas } from "@/app/actions-control";
import { ActualizarTodas } from "@/components/actualizar-todas";
import { BotonAccion } from "@/components/accion";
import { Paginas, Pestanas } from "@/components/filtros";
import { Encabezado, Vacio } from "@/components/ui";

export const metadata = { title: "Centro de actualizaciones" };
export const maxDuration = 60;
const POR_PAGINA = 80;
const MARCA = { select: { id: true, clienteId: true, denominacion: true, numeroExpediente: true, cliente: { select: { nombre: true } } } } as const;

export default async function Actualizaciones({ searchParams }: { searchParams: Promise<{ ver?: string; p?: string }> }) {
  const [sp, sesion] = await Promise.all([searchParams, requerirSesion()]);
  const ver = sp.ver ?? "cambios";
  const pagina = Math.max(1, Number(sp.p) || 1);
  const desde = new Date(Date.now() - 30 * 864e5);
  const conCambios = { ok: true, cambios: { not: null }, fecha: { gte: desde } };
  const [todas, barrido, cfg, nCambios, cambios, corridas, hoyBien, hoyMal] = await Promise.all([
    marcasConEstatus(), estadoBarrido(), db.configuracion.findUnique({ where: { id: "main" } }), db.revisionMarca.count({ where: conCambios }),
    ver === "cambios" ? db.revisionMarca.findMany({ where: conCambios, include: { expediente: MARCA }, orderBy: { fecha: "desc" }, skip: (pagina - 1) * POR_PAGINA, take: POR_PAGINA }) : [],
    ver === "corridas" ? db.syncMarcanet.findMany({ where: { modo: { not: "EXPEDIENTE" } }, orderBy: { inicio: "desc" }, take: 60 }) : [],
    db.revisionMarca.count({ where: { ok: true, fecha: { gte: new Date(Date.now() - 864e5) } } }), db.revisionMarca.count({ where: { ok: false, fecha: { gte: new Date(Date.now() - 864e5) } } }),
  ]);
  const fallidas = porRevisar(todas).fallidas;
  // Qué falta: marcas con número que nunca se han consultado bien, y registradas a las que les falta su vigencia
  const faltan = todas.filter((x) => numeroValido(x.m.numeroExpediente) && !x.m.marcanetError && (!consultaCorrecta(x.m) || x.est.faltaVigencia));
  const lista = ver === "fallidas" ? fallidas : faltan;
  const url = (v: string, p?: number) => `/actualizaciones?ver=${v}${p && p > 1 ? `&p=${p}` : ""}`;
  const pendiente = cfg?.solicitudMarcas ? cfg.solicitudMarcas.split(",").filter(Boolean).length : 0;
  return (
    <>
      <Encabezado titulo="Centro de actualizaciones" subtitulo={`Últimas 24 horas: ${hoyBien} marcas revisadas y ${hoyMal} consultas fallidas. Una consulta fallida nunca cambia tus datos.`}>
        <ActualizarTodas barrido={barrido} esAdmin={sesion.rol === "ADMIN"} />
      </Encabezado>
      {cfg?.esperaCuotaHasta && cfg.esperaCuotaHasta > new Date() && <p role="status" className="mb-4 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-900">MARCanet pidió esperar. Se sigue solo a partir de las {cfg.esperaCuotaHasta.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", timeZone: "America/Mexico_City" })}.</p>}
      {pendiente > 0 && <p role="status" className="mb-4 rounded-lg bg-marca-claro px-4 py-2.5 text-sm text-marca-oscuro">{pendiente} {pendiente === 1 ? "marca está" : "marcas están"} en espera de consultarse. Puedes cerrar esta pantalla.</p>}
      <Pestanas activa={ver} opciones={[
        { id: "cambios", txt: "Qué cambió", href: url("cambios"), n: nCambios }, { id: "fallidas", txt: "Qué falló", href: url("fallidas"), n: fallidas.length }, { id: "faltan", txt: "Qué falta", href: url("faltan"), n: faltan.length }, { id: "corridas", txt: "Revisiones hechas", href: url("corridas") },
      ]} />
      <div className="mt-4">
        {ver === "cambios" && (
          <>
            <ul className="card divide-y divide-black/5">
              {cambios.length === 0 && <li><Vacio>Sin cambios registrados en los últimos 30 días.</Vacio></li>}
              {cambios.map((r) => <li key={r.id} className="grid gap-x-5 gap-y-1 px-4 py-3 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto]"><Marca m={r.expediente} /><p className="text-neutral-700">{r.cambios}</p><p className="cifra whitespace-nowrap text-xs text-neutral-500">{fmtFechaHora(r.fecha)}</p></li>)}
            </ul>
            <Paginas pagina={pagina} total={nCambios} porPagina={POR_PAGINA} url={(p) => url("cambios", p)} />
          </>
        )}
        {(ver === "fallidas" || ver === "faltan") && (
          <>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <p className="max-w-2xl text-sm text-neutral-600">{ver === "fallidas" ? "La última consulta de estas marcas no se completó. Conservan los datos de su última consulta correcta." : "Aún sin una consulta correcta, o registradas sin su «Fecha de vigencia». Se completan solas, unas cuantas al día, para respetar el límite de MARCanet."}</p>
              {ver === "fallidas" && fallidas.length > 0 && <BotonAccion accion={reintentarFallidas} className="btn-primario min-h-10"><RefreshCw size={14} aria-hidden /> Reintentar solo las fallidas ({fallidas.length})</BotonAccion>}
            </div>
            <ul className="card divide-y divide-black/5">
              {lista.length === 0 && <li><Vacio>{ver === "fallidas" ? "Ninguna consulta fallida." : "No falta ninguna."}</Vacio></li>}
              {lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map(({ m, est }) => { const ok = consultaCorrecta(m); return (
                <li key={m.id} className="grid gap-x-5 gap-y-1 px-4 py-3 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto]"><Marca m={m} /><p className={ver === "fallidas" ? "text-red-700" : "text-neutral-700"}>{m.marcanetError ?? (ok ? `${est.txt}: falta vigencia` : "Nunca se ha consultado")}</p><p className="whitespace-nowrap text-xs text-neutral-500">{ok ? `Última correcta: ${fmtFecha(ok)}` : "Sin consulta correcta"}</p></li>
              ); })}
            </ul>
            <Paginas pagina={pagina} total={lista.length} porPagina={POR_PAGINA} url={(p) => url(ver, p)} />
          </>
        )}
        {ver === "corridas" && (
          <>
            <p className="mb-3 text-sm text-neutral-600">El detalle de cada revisión está en el <Link href="/reportes/revision" className="font-medium underline">reporte de revisión</Link>.</p>
            <ul className="card divide-y divide-black/5">
              {corridas.map((c) => <li key={c.id} className="flex flex-wrap items-baseline gap-x-5 gap-y-1 px-4 py-3 text-sm"><span className="min-w-0 flex-1 basis-60 font-medium">{nombreModo(c.modo)}</span><span className="text-neutral-600">{c.consultados} de {c.total} · {c.nuevos} oficios nuevos{c.errores > 0 && <span className="text-red-700"> · {c.errores} con error</span>}</span><span className="cifra text-xs text-neutral-500">{fmtFechaHora(c.inicio)}{!c.fin && " · sin cierre"}</span></li>)}
            </ul>
          </>
        )}
      </div>
    </>
  );
}

function Marca({ m }: { m: { id: string; clienteId: string; denominacion: string; numeroExpediente: string | null; cliente: { nombre: string } } }) {
  return <div className="min-w-0"><Link href={`/clientes/${m.clienteId}?marca=${m.id}`} className="font-semibold hover:underline">{m.denominacion}</Link><p className="truncate text-xs text-neutral-500">{m.cliente.nombre} · Exp. {m.numeroExpediente ?? "s/n"}</p></div>;
}
