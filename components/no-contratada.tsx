"use client";
// Una marca NO CONTRATADA: su estatus en el IMPI, el seguimiento de venta y «Ya la contrató».
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MessageCircle, RefreshCw } from "lucide-react";
import { actualizarNoContratadaAhora, cambiarSeguimiento, contratarMarca, eliminarNoContratada, resolverRevision } from "@/app/actions-control";
import { BANCOS, TIPOS_SERVICIO } from "@/lib/catalogos";
import { Aviso, Dialogo, useAccion } from "./accion";
import type { IdEstatus } from "@/lib/estatus";

export type VistaNoContratada = {
  id: string; clienteId: string; cliente: string; whats: string | null; denominacion: string; expediente: string | null; registro: string | null; clase: string | null; encontradaComo: string | null;
  chip: { id: IdEstatus; txt: string; cls: string } | null; estatus: string; seguimiento: string; seguimientoTxt: string; seguimientoCls: string; seguimientoNota: string | null; comentario: string | null;
  revisar: string | null; posible: { id: string; denominacion: string; numero: string | null } | null; consulta: string; error: string | null; avisos: string[]; expedienteId: string | null; historial: { txt: string; detalle: string | null; cuando: string }[];
};
const SEGUIR = [["NUEVA", "Nueva"], ["OFRECIDA", "Ofrecida"], ["INTERESADO", "Interesado"], ["NO_INTERESA", "No le interesa"]] as const;

export function FilaNoContratada({ m, conCliente, permisos }: { m: VistaNoContratada; conCliente?: boolean; permisos: { marcas: boolean; altas: boolean; eliminar: boolean } }) {
  const router = useRouter();
  const [ventana, setVentana] = useState<"" | "contratar" | "seguimiento">("");
  const [nuevo, setNuevo] = useState(m.seguimiento);
  const [comentario, setComentario] = useState("");
  const { pendiente, aviso, setAviso, correr } = useAccion();
  const consultar = () => correr(async () => { const r = await actualizarNoContratadaAhora(m.id); return r.ok ? { ok: true as const, mensaje: r.mensaje } : { ok: false as const, error: `No se pudo consultar: ${r.mensaje}. Se conserva lo anterior.` }; });
  const contratada = !!m.expedienteId;
  return (
    <li className="px-4 py-3.5 text-sm">
      <div className="grid gap-x-5 gap-y-2 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <p className="break-words font-semibold">{m.denominacion} {contratada ? <span className="ml-1 rounded bg-marca-claro px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-marca-oscuro">YA CONTRATADA</span> : <span className="ml-1 rounded bg-carbon px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">NO CONTRATADA</span>}</p>
          {conCliente && <Link href={`/clientes/${m.clienteId}?ver=no-contratadas`} className="block truncate text-xs text-neutral-600 hover:underline">{m.cliente}</Link>}
          <p className="text-xs text-neutral-500">Exp. {m.expediente ?? "sin número claro"}{m.registro && ` · Reg. ${m.registro}`}{m.clase && ` · Clase ${m.clase}`}</p>
          {m.encontradaComo && <p className="truncate text-[11px] text-neutral-400" title={m.encontradaComo}>{m.encontradaComo}</p>}
        </div>
        <div className="min-w-0">
          {m.chip && <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${m.chip.cls}`}>{m.chip.txt}</span>}
          <p className="mt-0.5 text-xs text-neutral-600">{m.estatus}</p>
          {m.avisos.map((a) => <p key={a} className="text-xs font-medium text-amber-700">{a}</p>)}
          <p className={`text-[11px] ${m.error ? "text-amber-700" : "text-neutral-400"}`}>{m.consulta}</p>
        </div>
        <div className="min-w-0">
          <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium ${m.seguimientoCls}`}>{m.seguimientoTxt}</span>
          {m.seguimientoNota && <p className="mt-0.5 text-[11px] text-neutral-500">{m.seguimientoNota}</p>}
          {m.comentario && <p className="text-xs text-neutral-600">“{m.comentario}”</p>}
        </div>
      </div>

      {m.revisar && !contratada && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span className="min-w-0 flex-1 basis-56"><b>Revisar:</b> {m.revisar}{m.posible && <> · <Link href={`/clientes/${m.clienteId}?marca=${m.posible.id}`} className="underline">{m.posible.denominacion} ({m.posible.numero ?? "sin número"})</Link></>}</span>
          {permisos.marcas && m.posible && <button type="button" disabled={pendiente} onClick={() => correr(() => resolverRevision(m.id, true))} className="btn">Es la misma</button>}
          {permisos.marcas && <button type="button" disabled={pendiente} onClick={() => correr(() => resolverRevision(m.id, false))} className="btn">{m.posible ? "Es otra marca" : "Ya la revisé"}</button>}
        </div>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {contratada ? <Link href={`/clientes/${m.clienteId}?marca=${m.expedienteId}`} className="btn min-h-9">Abrir en Administradas</Link> : (
          <>
            {permisos.altas && <button type="button" onClick={() => { setAviso(null); setVentana("contratar"); }} className="btn-marca min-h-9">Ya la contrató</button>}
            {permisos.marcas && <button type="button" onClick={() => { setAviso(null); setNuevo(m.seguimiento); setComentario(""); setVentana("seguimiento"); }} className="btn min-h-9">Seguimiento</button>}
            {m.whats && <a href={m.whats} target="_blank" rel="noreferrer" className="btn min-h-9"><MessageCircle size={14} aria-hidden /> WhatsApp</a>}
            {m.expediente && <button type="button" disabled={pendiente} onClick={consultar} className="btn min-h-9"><RefreshCw size={14} className={pendiente ? "animate-spin" : ""} aria-hidden /> Actualizar</button>}
            {permisos.eliminar && <button type="button" disabled={pendiente} onClick={() => { if (confirm(`¿Mover «${m.denominacion}» a la papelera?`)) correr(() => eliminarNoContratada(m.id)); }} className="min-h-9 rounded-lg px-2 text-xs text-neutral-500 hover:text-red-700 hover:underline">Eliminar</button>}
          </>
        )}
        {!ventana && <Aviso aviso={aviso} />}
        {m.historial.length > 0 && (
          <details className="basis-full text-xs text-neutral-600">
            <summary className="w-fit cursor-pointer py-1 hover:text-black">Historial ({m.historial.length})</summary>
            <ul className="mt-1 space-y-1 border-l border-black/10 pl-3">{m.historial.map((h, i) => <li key={i}><span className="text-neutral-400">{h.cuando}</span> · {h.txt}{h.detalle && ` · ${h.detalle}`}</li>)}</ul>
          </details>
        )}
      </div>

      {ventana === "seguimiento" && (
        <Dialogo titulo="Seguimiento" cerrar={() => setVentana("")}>
          <form action={() => correr(() => cambiarSeguimiento(m.id, nuevo, comentario), () => setVentana(""))} className="space-y-4">
            <fieldset><legend className="label">{m.denominacion}</legend>
              <div className="grid grid-cols-2 gap-2">
                {SEGUIR.map(([k, t]) => <label key={k} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 ${nuevo === k ? "border-marca-oscuro bg-marca-claro font-medium" : "border-linea"}`}><input type="radio" name="s" checked={nuevo === k} onChange={() => setNuevo(k)} className="accent-marca-oscuro" /> {t}</label>)}
              </div>
            </fieldset>
            <label className="block"><span className="label">Comentario (opcional)</span><textarea value={comentario} onChange={(e) => setComentario(e.target.value)} rows={2} className="input" /></label>
            <Aviso aviso={aviso} />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setVentana("")} className="btn min-h-10">Cancelar</button><button disabled={pendiente} className="btn-primario min-h-10">{pendiente ? "Guardando…" : "Guardar"}</button></div>
          </form>
        </Dialogo>
      )}
      {ventana === "contratar" && (
        <Dialogo titulo="Ya la contrató" cerrar={() => setVentana("")} ancho="max-w-lg">
          <form action={(f) => { f.set("id", m.id); correr(() => contratarMarca(f), (r) => { setVentana(""); if (r.datos) router.push(r.datos.url); }); }} className="space-y-4">
            <p className="text-sm text-neutral-600"><b className="text-carbon">{m.denominacion}</b> pasa a Administradas con todo su historial y el servicio entra a Pendientes por presentar.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2"><span className="label">Servicio que contrató</span><select name="servicio" required defaultValue="" className="input min-h-11"><option value="" disabled>Elige…</option>{Object.entries(TIPOS_SERVICIO).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
              <label className="block"><span className="label">Costo</span><input name="costo" required inputMode="decimal" className="input min-h-11" /></label>
              <label className="block"><span className="label">Pagado</span><input name="pagado" inputMode="decimal" defaultValue="0" className="input min-h-11" /></label>
              <label className="block"><span className="label">Fecha de contratación</span><input name="fecha" type="date" required defaultValue={new Date(Date.now() - 6 * 36e5).toISOString().slice(0, 10)} className="input min-h-11" /></label>
              <label className="block"><span className="label">Banco</span><select name="banco" className="input min-h-11"><option value="">—</option>{BANCOS.map((b) => <option key={b}>{b}</option>)}</select></label>
              <label className="block"><span className="label">Vendió</span><input name="vendedor" className="input min-h-11" /></label>
              <label className="block"><span className="label">Notas</span><input name="notas" className="input min-h-11" /></label>
            </div>
            <Aviso aviso={aviso} />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setVentana("")} className="btn min-h-10">Cancelar</button><button disabled={pendiente} className="btn-primario min-h-10">{pendiente ? "Guardando…" : "Contratar"}</button></div>
          </form>
        </Dialogo>
      )}
    </li>
  );
}

/** Consulta una por una en MARCanet las de un cliente (con pausa entre cada una; se detiene si MARCanet pide esperar). */
export function ActualizarNoContratadas({ ids }: { ids: string[] }) {
  const router = useRouter();
  const [txt, setTxt] = useState("");
  const [va, setVa] = useState(false);
  const correr = async () => {
    setVa(true);
    let bien = 0, mal = 0;
    for (let i = 0; i < ids.length; i++) {
      setTxt(`Consultando ${i + 1} de ${ids.length}… deja abierta esta pantalla`);
      try {
        const r = await actualizarNoContratadaAhora(ids[i]);
        if (r.cuota) { setTxt(`MARCanet pidió esperar unos 10 minutos. ${bien} actualizadas, faltan ${ids.length - i}.`); setVa(false); router.refresh(); return; }
        if (r.ok) bien++; else mal++;
      } catch { mal++; }
      if (i < ids.length - 1) await new Promise((ok) => setTimeout(ok, 4000));
    }
    setTxt(`${bien} actualizadas${mal ? `, ${mal} no se pudieron consultar (conservan lo anterior)` : ""}`);
    setVa(false);
    router.refresh();
  };
  if (!ids.length) return null;
  return <span className="inline-flex flex-wrap items-center gap-2"><button type="button" disabled={va} onClick={correr} className="btn min-h-10"><RefreshCw size={14} className={va ? "animate-spin" : ""} aria-hidden /> Actualizar todas ({ids.length})</button>{txt && <span role="status" className="text-xs text-neutral-600">{txt}</span>}</span>;
}
