"use client";
import { useState } from "react";
import { AlertTriangle, StickyNote } from "lucide-react";
import { cambiarEtapa, crearNotaMarca } from "@/app/actions";
import { elegirEstatus } from "@/app/actions-control";
import { Aviso, Dialogo, useAccion } from "./accion";

/** Cambiar el estatus a mano: siempre queda quién, cuándo y por qué. */
export function CambiarEstatus({ expedienteId, etapa, etapas }: { expedienteId: string; etapa: string; etapas: Record<string, string> }) {
  const [abierto, setAbierto] = useState(false);
  const [nuevo, setNuevo] = useState(etapa);
  const [motivo, setMotivo] = useState("");
  const { pendiente, aviso, correr } = useAccion();
  return (
    <>
      <button type="button" onClick={() => { setNuevo(etapa); setMotivo(""); setAbierto(true); }} className="min-h-8 rounded-md px-2 text-xs font-medium text-neutral-600 underline-offset-2 hover:text-black hover:underline">Cambiar estatus</button>
      {abierto && (
        <Dialogo titulo="Cambiar estatus" cerrar={() => setAbierto(false)}>
          <form action={() => correr(async () => { await cambiarEtapa(expedienteId, nuevo, motivo); return { ok: true, mensaje: "Estatus guardado" }; }, () => setAbierto(false))} className="space-y-4">
            <label className="block"><span className="label">Estatus</span><select value={nuevo} onChange={(e) => setNuevo(e.target.value)} className="input min-h-11">{Object.entries(etapas).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="block"><span className="label">¿Por qué lo cambias?</span><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} required rows={2} className="input" placeholder="Ej. El cliente trajo el título original" /></label>
            <p className="text-xs text-neutral-500">Queda fijado a mano. Si MARCanet dice otra cosa, se te avisa aquí y tú eliges.</p>
            <Aviso aviso={aviso} />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setAbierto(false)} className="btn min-h-10">Cancelar</button><button disabled={pendiente || nuevo === etapa} className="btn-primario min-h-10">{pendiente ? "Guardando…" : "Guardar"}</button></div>
          </form>
        </Dialogo>
      )}
    </>
  );
}

/** MARCanet dice otra cosa que el estatus fijado a mano. */
export function DiferenciaEstatus({ expedienteId, mio, impi, editable }: { expedienteId: string; mio: string; impi: string; editable: boolean }) {
  const { pendiente, aviso, correr } = useAccion();
  return (
    <div role="alert" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <AlertTriangle size={18} className="shrink-0 text-amber-600" aria-hidden />
      <p className="min-w-0 flex-1 basis-60">Tú fijaste <b>{mio}</b> y MARCanet indica <b>{impi}</b>. ¿Cuál vale?</p>
      {editable && <span className="flex flex-wrap gap-2"><button type="button" disabled={pendiente} onClick={() => correr(() => elegirEstatus(expedienteId, "IMPI"))} className="btn min-h-10">Usar el de MARCanet</button><button type="button" disabled={pendiente} onClick={() => correr(() => elegirEstatus(expedienteId, "MIO"))} className="btn min-h-10">Conservar el mío</button></span>}
      <Aviso aviso={aviso} />
    </div>
  );
}

export function AgregarNota({ expedienteId }: { expedienteId: string }) {
  const [abierto, setAbierto] = useState(false);
  const { pendiente, aviso, correr } = useAccion();
  return (
    <>
      <button type="button" onClick={() => setAbierto(true)} className="btn min-h-10"><StickyNote size={14} aria-hidden /> Agregar nota</button>
      {abierto && (
        <Dialogo titulo="Agregar nota" cerrar={() => setAbierto(false)}>
          <form action={(f) => correr(async () => { await crearNotaMarca(f); return { ok: true }; }, () => setAbierto(false))} className="space-y-4">
            <input type="hidden" name="expedienteId" value={expedienteId} />
            <textarea name="texto" required rows={4} autoFocus aria-label="Nota" placeholder="Lo que hay que saber de esta marca…" className="input" />
            <Aviso aviso={aviso} />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setAbierto(false)} className="btn min-h-10">Cancelar</button><button disabled={pendiente} className="btn-primario min-h-10">{pendiente ? "Guardando…" : "Guardar nota"}</button></div>
          </form>
        </Dialogo>
      )}
    </>
  );
}
