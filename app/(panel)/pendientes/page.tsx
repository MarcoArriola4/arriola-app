import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { db } from "@/lib/db";
import { requerirSesion } from "@/lib/auth";
import { cargarInhabiles } from "@/lib/inhabiles";
import { TIPOS_SERVICIO, fmtFecha, normalizarNombre } from "@/lib/catalogos";
import { fmtFechaHora, pendientesPorPresentar, verificacion } from "@/lib/pendientes";
import { reabrirPendiente, revisarPendientesAhora } from "@/app/actions-control";
import { BotonAccion } from "@/components/accion";
import { Encabezado, Vacio } from "@/components/ui";
import { FilaPendiente } from "@/components/pendiente";
import { Paginas, Pildoras, conFiltros } from "@/components/filtros";

export const metadata = { title: "Pendientes por presentar" };
export const maxDuration = 60;
const POR_PAGINA = 60;

type Params = { grupo?: string; tipo?: string; q?: string; orden?: string; p?: string };

export default async function Pendientes({ searchParams }: { searchParams: Promise<Params> }) {
  const [sp, sesion, inhabiles] = await Promise.all([searchParams, requerirSesion(), cargarInhabiles()]);
  const grupo = sp.grupo ?? "";
  const [todos, cfg, cerrados] = await Promise.all([
    pendientesPorPresentar(db, inhabiles),
    db.configuracion.findUnique({ where: { id: "main" }, select: { solicitudPendientes: true, ultimaRevisionPendientes: true } }),
    db.servicio.findMany({
      where: { OR: [{ cierreManual: { not: null } }, { confirmadoImpi: { gte: new Date(Date.now() - 90 * 864e5) }, presentadoEl: { not: null } }] },
      include: { expediente: { select: { id: true, clienteId: true, denominacion: true, numeroExpediente: true, cliente: { select: { nombre: true } } } } }, orderBy: { creado: "desc" }, take: 1000,
    }),
  ]);
  cerrados.sort((a, b) => ((b.cierreManual ?? b.confirmadoImpi)?.getTime() ?? 0) - ((a.cierreManual ?? a.confirmadoImpi)?.getTime() ?? 0));
  const EN: Record<string, (p: (typeof todos)[number]) => boolean> = {
    "": (p) => !p.e.antiguo && p.e.situacion === "ABIERTO",
    urgentes: (p) => !p.e.antiguo && p.e.situacion === "ABIERTO" && p.e.color === "rojo",
    "sin-confirmar": (p) => p.e.situacion === "SIN_CONFIRMAR",
    "falta-fecha": (p) => !p.e.antiguo && p.e.faltaFecha,
    "sin-verificar": (p) => !p.e.antiguo && verificacion(p.s.expediente).ok === false,
    antiguos: (p) => p.e.antiguo,
  };
  const url = conFiltros("/pendientes", { grupo: sp.grupo, tipo: sp.tipo, q: sp.q, orden: sp.orden });
  const enGrupo = todos.filter(EN[grupo] ?? EN[""]);
  const q = normalizarNombre(sp.q ?? "");
  const lista = enGrupo.filter((p) => (!sp.tipo || p.s.tipo === sp.tipo) && (!q || normalizarNombre(`${p.s.expediente.denominacion} ${p.s.expediente.cliente.nombre} ${p.s.expediente.numeroExpediente ?? ""}`).includes(q)));
  if (sp.orden === "contratacion") lista.sort((a, b) => (a.s.fechaContratacion?.getTime() ?? 0) - (b.s.fechaContratacion?.getTime() ?? 0));
  if (sp.orden === "cliente") lista.sort((a, b) => a.s.expediente.cliente.nombre.localeCompare(b.s.expediente.cliente.nombre, "es"));
  const pagina = Math.max(1, Number(sp.p) || 1);
  const n = (k: string) => todos.filter(EN[k]).length;
  const editable = sesion.permisos.has("contrataciones");

  return (
    <>
      <Encabezado titulo="Pendientes por presentar" subtitulo="Todo lo contratado que aún no aparece presentado en el IMPI. Nada sale de aquí por antiguo ni por vencido.">
        <div className="text-right text-xs text-neutral-500">
          {cfg?.solicitudPendientes ? <span className="font-medium text-marca-oscuro">Revisando en MARCanet…</span> : cfg?.ultimaRevisionPendientes ? `Última revisión: ${fmtFechaHora(cfg.ultimaRevisionPendientes)}` : "Se revisa sola todos los días"}
        </div>
        <BotonAccion accion={revisarPendientesAhora} className="btn-primario min-h-10"><RefreshCw size={14} aria-hidden /> Revisar ahora</BotonAccion>
      </Encabezado>

      <Pildoras etiqueta="Grupo" activa={grupo} url={(id) => url({ grupo: id || undefined, p: undefined })} opciones={[
        { id: "", txt: "Por presentar", n: n("") }, { id: "urgentes", txt: "Urgentes", n: n("urgentes"), tono: "rojo" }, { id: "sin-confirmar", txt: "Sin confirmar en IMPI", n: n("sin-confirmar") },
        { id: "falta-fecha", txt: "Falta fecha", n: n("falta-fecha") }, { id: "sin-verificar", txt: "No se pudo verificar", n: n("sin-verificar") }, { id: "antiguos", txt: "Antiguos por revisar", n: n("antiguos") }, { id: "cerrados", txt: "Cerrados", n: cerrados.length },
      ]} />

      {grupo === "cerrados" ? (
        <section className="card mt-4">
          {cerrados.length === 0 ? <Vacio>Todavía no hay pendientes cerrados. Aquí quedan los que MARCanet confirme y los que cierres a mano.</Vacio> : (
            <ul className="divide-y divide-black/5">
              {cerrados.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1 basis-64">
                    <Link href={`/clientes/${s.expediente.clienteId}?marca=${s.expediente.id}`} className="font-semibold hover:underline">{s.expediente.denominacion}</Link>
                    <p className="text-xs text-neutral-500">{s.expediente.cliente.nombre} · {TIPOS_SERVICIO[s.tipo] ?? s.tipo}{s.expediente.numeroExpediente && ` · Exp. ${s.expediente.numeroExpediente}`}</p>
                  </div>
                  <p className="min-w-0 flex-1 basis-64 text-xs text-neutral-600">
                    {s.cierreManual ? <>Cerrado a mano por {s.cierrePor} el {fmtFecha(s.cierreManual)} · «{s.cierreMotivo}»</> : <>Confirmado en MARCanet el {fmtFecha(s.confirmadoImpi)} · {s.evidenciaImpi}</>}
                  </p>
                  {editable && s.cierreManual && <BotonAccion accion={reabrirPendiente.bind(null, s.id)} className="btn">Reabrir</BotonAccion>}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <>
          <form className="my-4 flex flex-wrap items-end gap-2" role="search">
            {sp.grupo && <input type="hidden" name="grupo" value={sp.grupo} />}
            <label className="min-w-0 flex-1 basis-60 sm:max-w-sm"><span className="label">Buscar</span><input name="q" defaultValue={sp.q} placeholder="Marca, cliente o expediente" className="input min-h-10" /></label>
            <label><span className="label">Trámite</span>
              <select name="tipo" defaultValue={sp.tipo ?? ""} className="input min-h-10 w-auto">
                <option value="">Todos ({enGrupo.length})</option>
                {Object.entries(TIPOS_SERVICIO).map(([k, v]) => { const c = enGrupo.filter((x) => x.s.tipo === k).length; return c ? <option key={k} value={k}>{v} ({c})</option> : null; })}
              </select>
            </label>
            <label><span className="label">Orden</span>
              <select name="orden" defaultValue={sp.orden ?? ""} className="input min-h-10 w-auto"><option value="">Más urgente</option><option value="contratacion">Contratado hace más</option><option value="cliente">Cliente</option></select>
            </label>
            <button className="btn min-h-10">Aplicar</button>
            {(sp.q || sp.tipo || sp.orden) && <Link href={url({ q: undefined, tipo: undefined, orden: undefined })} className="btn min-h-10">Limpiar</Link>}
          </form>
          {grupo === "antiguos" && <p className="mb-3 max-w-3xl text-sm text-neutral-600">Servicios que ya venían sin actualizar cuando empezó este control. Revísalos con calma: marca los que ya se presentaron o ciérralos con su motivo.</p>}
          <section className="card overflow-hidden">
            {lista.length === 0 ? <Vacio>{q || sp.tipo ? "Nada con esos filtros." : "Nada en este grupo."}</Vacio> : (
              <ul className="divide-y divide-black/5">{lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map((p) => <FilaPendiente key={p.s.id} p={p} editable={editable} />)}</ul>
            )}
          </section>
          <Paginas pagina={pagina} total={lista.length} porPagina={POR_PAGINA} url={(p) => url({ p: String(p) })} />
        </>
      )}
    </>
  );
}
