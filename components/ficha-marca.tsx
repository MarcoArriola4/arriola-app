import { MessageCircle } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { ESTADOS_TRABAJO as TRABAJO, ETAPAS, TIPOS_EXPEDIENTE, TIPOS_OFICIO, TIPOS_SERVICIO, esSigno, fmtFecha, mxn } from "@/lib/catalogos";
import { estaVencida, type Inhabiles } from "@/lib/plazos";
import { analizarDDU, analizarRenovacion } from "@/lib/cumplimiento";
import { dduDelDespacho, estatusDe } from "@/lib/estatus";
import { dondeAparece, textoPlazo } from "@/lib/estado-oficio";
import { consultaCorrecta, fmtFechaHora } from "@/lib/pendientes";
import { pendientesDe, queSigue } from "@/lib/que-sigue";
import { enlaceWhats } from "@/lib/telefono";
import { tipoDesdeImpi } from "@/lib/marcanet/sincronizar";
import { agregarEvento } from "@/app/actions";
import { NuevaNotificacion } from "@/app/(panel)/notificaciones/nueva";
import { BotonesPendiente } from "./botones-pendiente";
import { ControlOficio, SeguimientoNuevo } from "./control-oficio";
import { ChipEstatus } from "./estatus";
import { AccesoImpi, Abono, BotonMarcanet, EditarExpediente, EditarServicio, EliminarMarca, JuicioNulidad, NuevoCobro, YaNoContinua } from "./ficha";
import { AgregarNota, CambiarEstatus, DiferenciaEstatus } from "./ficha-acciones";
import { NotasMarca } from "./notas-marca";
import { TrabajoEstatus } from "./trabajo-estatus";
import { EstadoPago, Origen, Parcialidades, Plazo, PlazoOficio, Vacio } from "./ui";

const ACTIVAS = ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"];

/** Todo lo que la ficha necesita leer de cada marca. */
export const INCLUIR_FICHA = {
  servicios: { include: { notificacion: true }, orderBy: [{ fechaContratacion: "desc" }, { creado: "desc" }] },
  notificaciones: { orderBy: { fechaNotificacion: "desc" } },
  eventos: { orderBy: [{ fecha: "desc" }, { creado: "desc" }], take: 150 },
  oficiosImpi: { orderBy: { fechaOficio: "desc" } },
  promocionesImpi: { orderBy: { fechaPresentacion: "desc" } },
  tramitesImpi: { orderBy: { fechaInicio: "desc" } },
  notasMarca: { orderBy: { creado: "desc" } },
} satisfies Prisma.ExpedienteInclude;
export type Exp = Prisma.ExpedienteGetPayload<{ include: typeof INCLUIR_FICHA }>;

/** Ficha de la marca: se abre dentro del perfil del cliente. */
export function FichaMarca({ e, permisos, inhabiles, telefono }: { e: Exp; permisos: Set<string>; inhabiles: Inhabiles; telefono: string | null }) {
  const est = estatusDe(e);
  const sigue = queSigue(e, est, inhabiles);
  const abiertos = pendientesDe(e, inhabiles);
  const correcta = consultaCorrecta(e);
  const whats = enlaceWhats(telefono, `Hola, le saluda Arriola Abogados. Le escribimos por su marca ${e.denominacion}.`);
  const puede = (p: string) => permisos.has(p);
  const totalCosto = e.servicios.reduce((a, s) => a + (s.costo ?? 0), 0);
  const totalPagado = e.servicios.reduce((a, s) => a + s.pagado, 0);
  const signo = esSigno(e.tipo);
  const dduHecha = dduDelDespacho(e) || e.tramitesImpi.some((t) => /DECLARACI[OÓ]N DE USO/i.test(t.descripcion));
  // Oficios abiertos primero; luego los contestados o cerrados más recientes
  const oficios = [...e.notificaciones]
    .sort((a, b) => Number(ACTIVAS.includes(b.estado) || b.estado === "NO_PAGO") - Number(ACTIVAS.includes(a.estado) || a.estado === "NO_PAGO") || b.fechaNotificacion.getTime() - a.fechaNotificacion.getTime())
    .slice(0, 8);

  return (
    <div className="min-w-0 space-y-4">
      <section className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-titulo text-[1.7rem] font-semibold leading-tight tracking-tight">{e.denominacion}</h2>
            <p className="mt-0.5 text-sm text-neutral-500">{TIPOS_EXPEDIENTE[e.tipo]}{e.titular && ` · Titular: ${e.titular}`}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {signo && e.numeroExpediente && <BotonMarcanet expedienteId={e.id} />}
            {whats && <a href={whats} target="_blank" rel="noreferrer" className="btn min-h-10"><MessageCircle size={14} aria-hidden /> WhatsApp</a>}
            {puede("marcas") && <AgregarNota expedienteId={e.id} />}
          </div>
        </div>

        {/* Estatus, de dónde sale, última consulta correcta y qué sigue */}
        <div className="mt-4 grid gap-x-8 gap-y-4 border-y border-linea py-4 sm:grid-cols-2">
          <div>
            <p className="text-xs text-neutral-500">Estatus</p>
            <div className="mt-1 flex flex-wrap items-center gap-2"><ChipEstatus id={est.id} />{puede("marcas") && !e.desistio && <CambiarEstatus key={e.etapa} expedienteId={e.id} etapa={e.etapa} etapas={ETAPAS} />}</div>
            {est.matiz && <p className="mt-1 text-sm font-medium">{est.matiz}</p>}
            {est.detalle && <p className="text-xs text-neutral-600">{est.detalle}</p>}
            <p className="mt-1 text-xs text-neutral-500">Fuente: {est.fuente}</p>
            <p className="text-xs text-neutral-500">Última consulta correcta: {correcta ? fmtFechaHora(correcta) : signo ? "ninguna todavía" : "no aplica (no está en MARCanet)"}</p>
            {e.marcanetError && <p className="text-xs font-medium text-amber-700">El último intento falló{e.marcanetIntento ? ` (${fmtFechaHora(e.marcanetIntento)})` : ""}: {e.marcanetError}. No se cambió nada.</p>}
          </div>
          <div>
            <p className="text-xs text-neutral-500">Qué sigue</p>
            <p className={`mt-1 text-[15px] font-semibold leading-snug ${sigue.tono === "rojo" ? "text-red-700" : sigue.tono === "ambar" ? "text-amber-800" : "text-carbon"}`}>{sigue.texto}</p>
            {sigue.fecha && <p className="mt-1 text-sm text-neutral-600">Fecha límite: <b className="font-medium text-carbon">{fmtFecha(sigue.fecha)}</b> <Plazo fecha={sigue.fecha} /></p>}
            {e.ultimaActImpi && e.ultimaActImpiFecha && <p className="mt-2 text-xs text-neutral-500">Último movimiento en el IMPI ({fmtFecha(e.ultimaActImpiFecha)}): {e.ultimaActImpiDe === "IMPI" ? "contestó el IMPI" : "ingresado, en espera de respuesta"} · {e.ultimaActImpi}</p>}
            {!e.ultimaActImpi && e.ultimoEstatus && <p className="mt-2 text-xs text-neutral-500">Último estatus anotado: {e.ultimoEstatus}</p>}
          </div>
        </div>
        {est.difiere && <DiferenciaEstatus expedienteId={e.id} mio={est.txt} impi={est.difiere.txt} editable={puede("marcas")} />}

        {abiertos.length > 0 && (
          <ul className="mt-4 space-y-3">
            {abiertos.map(({ s, e: v }) => (
              <li key={s.id} className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg px-4 py-3 text-sm ${v.color === "rojo" && !v.antiguo ? "bg-red-50" : v.color === "amarillo" && !v.antiguo ? "bg-amber-50" : "bg-neutral-100/70"}`}>
                <div className="min-w-0 flex-1 basis-56"><p className="font-semibold">{TIPOS_SERVICIO[s.tipo] ?? s.tipo}{v.situacion === "SIN_CONFIRMAR" ? " · Sin confirmar en IMPI" : " · por presentar"}{v.antiguo && " · antiguo por revisar"}</p><p className="text-xs text-neutral-700">{[v.texto, v.plazo].filter(Boolean).join(" · ")}</p></div>
                {puede("contrataciones") && <BotonesPendiente id={s.id} marca={e.denominacion} registroSinNumero={s.tipo === "REGISTRO" && !e.numeroExpediente} registroConNumero={s.tipo === "REGISTRO" && !!e.numeroExpediente} presentado={v.situacion === "SIN_CONFIRMAR"} />}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {puede("cobros") && <NuevoCobro expedienteId={e.id} />}
          {puede("oficios") && <NuevaNotificacion expediente={{ id: e.id, denominacion: e.denominacion, numeroExpediente: e.numeroExpediente }} />}
          {puede("marcas") && !e.desistio && (e.juicioNulidad || ["NEGATIVA", "EN_JUICIO"].includes(e.etapa) || e.notificaciones.some((n) => n.tipo === "NEGATIVA" || n.tipo === "CONFIRMA_ACTO") || e.oficiosImpi.some((o) => /NEGATIVA|CONFIRMA EL ACTO/i.test(o.descripcion))) && (
            <JuicioNulidad expedienteId={e.id} denominacion={e.denominacion} fecha={e.juicioNulidad ? e.juicioNulidad.toISOString().slice(0, 10) : null} />
          )}
          {puede("marcas") && <YaNoContinua expedienteId={e.id} denominacion={e.denominacion} activo={!!e.desistio} />}
        </div>

        {e.servicios.length > 0 && (
          <div className="mt-4">
            <TrabajoEstatus
              editable={puede("contrataciones")}
              servicios={e.servicios.slice(0, 4).map((s) => ({ id: s.id, tipo: s.tipo, fecha: (s.fechaContratacion ?? s.creado).toISOString(), estadoTrabajo: s.estadoTrabajo, avance: s.avance }))}
            />
          </div>
        )}

        {oficios.length > 0 && (
          <div className="mt-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">Oficios de esta marca</h3>
            {oficios.map((n) => {
              const vencida = ACTIVAS.includes(n.estado) && estaVencida(n);
              const abierta = ACTIVAS.includes(n.estado) || n.estado === "NO_PAGO";
              const donde = dondeAparece(n);
              return (
                <div key={n.id} className={`rounded-lg border px-3 py-2.5 text-sm ${abierta ? (vencida ? "border-red-200 bg-red-50/50" : "border-amber-200 bg-amber-50/60") : "border-black/[0.07] bg-neutral-50/60"}`}>
                  <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className={`font-medium ${abierta ? "text-amber-900" : "text-neutral-700"}`}>{TIPOS_OFICIO[n.tipo] ?? n.tipo}</span>
                    {n.numeroOficio && <span className="text-[11px] text-marca-oscuro">✓ IMPI · oficio {n.numeroOficio}</span>}
                    <span className="text-xs text-neutral-500">
                      {n.estado === "CONTESTADA" ? `Notificado el ${fmtFecha(n.fechaNotificacion)} · contestado el ${fmtFecha(n.fechaContestacion)}` : textoPlazo(n)}
                    </span>
                    <span className="ml-auto flex items-center gap-2 text-[11px] text-neutral-500">
                      {abierta && !vencida && <PlazoOficio n={n} />}
                      {donde}
                    </span>
                  </div>
                  <ControlOficio
                    conPasos
                    soloLectura={!puede("oficios")}
                    o={{ id: n.id, estado: n.estado, tipo: n.tipo, denominacion: e.denominacion, fechaLimite: n.fechaLimite.toISOString(), fechaLimiteRevision: n.fechaLimiteRevision?.toISOString() ?? null, montoCotizado: n.montoCotizado }}
                  />
                </div>
              );
            })}
          </div>
        )}
        {puede("eliminar") && (
          <div className="mt-4 flex justify-end border-t border-black/5 pt-3">
            <EliminarMarca expedienteId={e.id} denominacion={e.denominacion} cobros={e.servicios.length} />
          </div>
        )}
      </section>

      <NotasMarca
        expedienteId={e.id}
        editable={puede("marcas")}
        notas={e.notasMarca.map((n) => ({ id: n.id, texto: n.texto, autor: n.autor, creado: n.creado.toISOString(), editado: n.editado?.toISOString() ?? null }))}
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="card p-4">
          <h3 className="mb-3 text-sm font-semibold">Datos de la marca</h3>
          <dl className="space-y-2 text-sm">
            <Fila label="Expediente" valor={e.numeroExpediente ?? "Falta dato"} />
            <Fila label="Registro" valor={e.numeroRegistro ?? "—"} />
            <Fila label="Titular" valor={e.titular ?? "Falta dato"} />
            <Fila label="Presentación" valor={fmtFecha(e.fechaPresentacion)} />
            <Fila label="Concesión" valor={fmtFecha(e.fechaConcesion)} />
            {signo && <Fila label="Vigencia (MARCanet)" valor={e.fechaVigencia ? fmtFecha(e.fechaVigencia) : est.faltaVigencia ? <span className="text-amber-700">Falta vigencia, revisar</span> : "—"} />}
            {signo && e.fechaConcesion && (() => {
              // Reglas: DDU solo si se concedió a partir del 10/08/2018 (3 meses tras el 3er aniversario); renovación con la vigencia de MARCanet
              const tono = { verde: "text-marca-oscuro", azul: "text-sky-700", ambar: "text-amber-700", rojo: "text-red-600", gris: "text-neutral-500" };
              const ddu = analizarDDU(e.fechaConcesion, e.tramitesImpi);
              const dduTexto = ddu && dduHecha && ddu.tono !== "verde" && ddu.tono !== "gris" && ddu.tono !== "azul" ? { texto: "Presentada (según el registro del despacho)", tono: "verde" as const } : ddu;
              const renov = analizarRenovacion(e.fechaConcesion, e.fechaVigencia, e.tramitesImpi);
              return (
                <>
                  {dduTexto && <Fila label="Declaración de uso" valor={<span className={`text-xs ${tono[dduTexto.tono]}`}>{dduTexto.texto.replace(/^Declaración de uso:? ?/, "")}</span>} />}
                  {renov && <Fila label="Renovación" valor={<span className={`text-xs ${tono[renov.tono]}`}>{renov.texto}</span>} />}
                </>
              );
            })()}
          </dl>
        </section>
        <AccesoImpi expedienteId={e.id} usuario={e.impiUsuario} tienePassword={!!e.impiPasswordEnc} />
      </div>

      {/* Datos públicos del IMPI (solo marcas, avisos y nombres comerciales están en MARCanet) */}
      {signo && <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/5 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold">IMPI · MARCanet</h3>
            <p className="text-xs text-neutral-500">
              {correcta ? `Consultado el ${fmtFechaHora(correcta)}` : "Aún sin una consulta correcta"}
              {e.marcanetError && <span className="text-red-600"> · {e.marcanetError}</span>}
            </p>
          </div>
        </div>
        {e.oficiosImpi.length === 0 ? <Vacio>{e.marcanetSync ? "El IMPI no tiene oficios registrados para este expediente." : "Se llenará con la próxima consulta automática."}</Vacio> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead><tr className="border-b border-black/5"><th className="th">Oficio del IMPI</th><th className="th">Fecha</th><th className="th">Notificación</th><th className="th">Contestación</th><th className="th">Seguimiento del despacho</th></tr></thead>
              <tbody className="divide-y divide-black/5">
                {e.oficiosImpi.map((o) => {
                  const promo = e.promocionesImpi.find((p) => p.oficioRelacionado === o.numero);
                  const interno = /ARCHIVO FON|EXAMEN FIGURATIVO/i.test(o.descripcion);
                  return (
                    <tr key={o.id} className={interno ? "text-neutral-400" : ""}>
                      <td className="td"><span className={interno ? "" : "font-medium"}>{o.descripcion}</span><span className="block text-xs text-neutral-400">No. {o.numero}{o.tramite ? ` · ${o.tramite}` : ""}</span></td>
                      <td className="td whitespace-nowrap">{fmtFecha(o.fechaOficio)}</td>
                      <td className="td">
                        {o.fechaNotificacion ? <span className="whitespace-nowrap">{fmtFecha(o.fechaNotificacion)}</span> : interno ? "—" : <span className="text-sky-700" title={o.estadoNotificacion ?? ""}>Aún no notificado</span>}
                      </td>
                      <td className="td">{promo ? <span className="text-marca-oscuro">{fmtFecha(promo.fechaPresentacion)}<span className="block text-xs text-neutral-400">{promo.descripcion}</span></span> : interno ? "" : "—"}</td>
                      <td className="td min-w-[300px]">
                        {interno ? null : (() => {
                          // La tarjeta de este oficio en la app (misma marca): su paso se cambia aquí y se refleja en todos lados
                          const n = e.notificaciones.find((x) => x.numeroOficio === o.numero);
                          if (n) {
                            return (
                              <>
                                <ControlOficio conPasos soloLectura={!puede("oficios")} o={{ id: n.id, estado: n.estado, tipo: n.tipo, denominacion: e.denominacion, fechaLimite: n.fechaLimite.toISOString(), fechaLimiteRevision: n.fechaLimiteRevision?.toISOString() ?? null, montoCotizado: n.montoCotizado }} />
                                <span className="mt-1 block text-[11px] text-neutral-400">{TIPOS_OFICIO[n.tipo]} · {dondeAparece(n)}</span>
                              </>
                            );
                          }
                          // Oficio del título / la concesión: ya marcado (la marca está Concedida con la fecha de este oficio)
                          const fOficio = (o.fechaNotificacion ?? o.fechaOficio)?.toISOString().slice(0, 10);
                          if (e.etapa === "CONCEDIDA" && fOficio && e.fechaConcesion?.toISOString().slice(0, 10) === fOficio) {
                            return <span className="inline-flex items-center gap-1.5 rounded-full bg-marca-claro px-2.5 py-0.5 text-xs font-medium text-marca-oscuro">Título (concesión) · en Notificaciones › Marcas concedidas</span>;
                          }
                          const esTitulo = /CONCESI[OÓ]N|T[IÍ]TULO DE REGISTRO|SE OTORGA/i.test(o.descripcion);
                          return puede("oficios") ? <SeguimientoNuevo oficioImpiId={o.id} tipoSugerido={esTitulo ? "TITULO" : tipoDesdeImpi(o.descripcion)} /> : <span className="text-xs text-neutral-400">Sin seguimiento</span>;
                        })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {e.tramitesImpi.length > 0 && (
          <p className="border-t border-black/5 px-4 py-2.5 text-xs text-neutral-500">
            Trámites: {e.tramitesImpi.map((t) => `${t.descripcion} (${fmtFecha(t.fechaInicio)})`).join(" · ")}
          </p>
        )}
      </section>}

      {/* Historial */}
      <section className="card">
        <h3 className="border-b border-black/5 px-4 py-3 text-sm font-semibold">Historial</h3>
        <form action={agregarEvento} className="flex flex-wrap gap-2 border-b border-black/5 px-4 py-3">
          <input type="hidden" name="expedienteId" value={e.id} />
          <input type="date" name="fecha" defaultValue={new Date().toLocaleDateString("en-CA")} className="input w-auto" />
          <input name="titulo" required placeholder="Agregar nota: se llamó al cliente, se envió escrito…" className="input min-w-0 flex-1" />
          <button className="btn">Agregar</button>
        </form>
        {e.eventos.length === 0 ? <Vacio>Sin movimientos.</Vacio> : (
          <ol className="px-4 py-3">
            {[...e.eventos].sort((a, b) => b.fecha.getTime() - a.fecha.getTime()).map((ev) => (
              <li key={ev.id} className="relative border-l border-black/10 pb-4 pl-5 last:pb-1">
                <span className={`absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${ev.importado ? "bg-neutral-300" : "bg-marca"}`} />
                <p className="text-xs text-neutral-400">{fmtFecha(ev.fecha)}{ev.autor && ` · ${ev.autor}`}</p>
                <p className="text-sm">{ev.titulo}</p>
                {ev.detalle && <p className="text-xs text-neutral-500">{ev.detalle}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>

      <EditarExpediente
        e={{
          id: e.id, denominacion: e.denominacion, tipo: e.tipo, numeroExpediente: e.numeroExpediente, numeroRegistro: e.numeroRegistro, etapa: e.etapa,
          fechaPresentacion: e.fechaPresentacion?.toISOString().slice(0, 10) ?? "", fechaConcesion: e.fechaConcesion?.toISOString().slice(0, 10) ?? "", notas: e.notas ?? "",
        }}
        etapas={ETAPAS}
        tipos={TIPOS_EXPEDIENTE}
      />
      {e.notas && (
        <section className="card p-4">
          <h3 className="mb-2 text-sm font-semibold">Notas de la marca</h3>
          <p className="whitespace-pre-line text-sm text-neutral-600">{e.notas}</p>
        </section>
      )}
      {/* Pagos */}
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/5 px-4 py-3">
          <h3 className="text-sm font-semibold">Pagos de esta marca</h3>
          <p className="text-xs text-neutral-500">
            Pagado <b className="text-neutral-800">{mxn.format(totalPagado)}</b> de {mxn.format(totalCosto)}
            {totalCosto - totalPagado > 0 && <span className="ml-2 font-medium text-red-600">Debe {mxn.format(totalCosto - totalPagado)}</span>}
          </p>
        </div>
        {e.servicios.length === 0 ? <Vacio>Sin cobros registrados.</Vacio> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead><tr className="border-b border-black/5"><th className="th">Servicio</th><th className="th">Fecha</th><th className="th text-right">Costo</th><th className="th text-right">Pagado</th><th className="th">Estado</th><th className="th"></th></tr></thead>
              <tbody className="divide-y divide-black/5">
                {e.servicios.map((s) => (
                  <tr key={s.id}>
                    <td className="td">
                      <span className="font-medium">{TIPOS_SERVICIO[s.tipo]}</span> <Origen origen={s.origenVenta} />
                      {s.vendedor && <span className="ml-1 text-[11px] text-neutral-400">· vendió {s.vendedor}</span>}
                      {s.estadoTrabajo && TRABAJO[s.estadoTrabajo] && (
                        <span className={`ml-1.5 rounded px-1.5 py-0.5 text-[11px] font-medium ${TRABAJO[s.estadoTrabajo].cls}`}>{TRABAJO[s.estadoTrabajo].txt}</span>
                      )}
                      {(s.notas || s.avance) && <span className="block max-w-xs truncate text-xs text-neutral-400">{[s.avance, s.notas].filter(Boolean).join(" · ")}</span>}
                    </td>
                    <td className="td whitespace-nowrap text-neutral-600">{fmtFecha(s.fechaContratacion)}</td>
                    <td className="td whitespace-nowrap text-right">{s.costo ? mxn.format(s.costo) : "—"}<Parcialidades s={s} /></td>
                    <td className="td whitespace-nowrap text-right">{mxn.format(s.pagado)}<span className="block text-xs text-neutral-400">{s.banco}</span></td>
                    <td className="td"><EstadoPago estado={s.estadoPago} /></td>
                    <td className="td">
                      <div className="flex items-center justify-end gap-1">
                        {s.estadoPago !== "PAGADO" && puede("cobros") && <Abono servicioId={s.id} restante={(s.costo ?? 0) - s.pagado} />}
                        {puede("cobros") && (
                          <EditarServicio s={{ id: s.id, tipo: s.tipo, fechaContratacion: s.fechaContratacion?.toISOString().slice(0, 10) ?? "", costo: s.costo, pagado: s.pagado, banco: s.banco, origenVenta: s.origenVenta, vendedor: s.vendedor, notas: s.notas }} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

    </div>
  );
}

function Fila({ label, valor }: { label: string; valor: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-neutral-500">{label}</dt>
      <dd className="flex min-w-0 flex-wrap justify-end text-right">{valor}</dd>
    </div>
  );
}
