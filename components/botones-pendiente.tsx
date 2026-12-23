"use client";
import { useState } from "react";
import { Check } from "lucide-react";
import { cerrarPendiente, reabrirPendiente, yaLoPresente } from "@/app/actions-control";
import { Aviso, Dialogo, useAccion } from "./accion";

/** "Ya lo presenté" y "Cerrar a mano" (con motivo). */
export function BotonesPendiente({ id, marca, registroSinNumero, registroConNumero, presentado }: { id: string; marca: string; registroSinNumero?: boolean; registroConNumero?: boolean; presentado?: boolean }) {
  const [ventana, setVentana] = useState<"" | "presentado" | "cerrar">("");
  const { pendiente, aviso, setAviso, correr } = useAccion();
  const [numero, setNumero] = useState("");
  const [motivo, setMotivo] = useState("");
  const abrir = (v: "presentado" | "cerrar") => { setAviso(null); setVentana(v); };
  const listo = () => setVentana("");
  return (
    <div className="flex flex-wrap items-center gap-2 md:justify-end">
      {(!presentado || registroSinNumero) && <button type="button" onClick={() => abrir("presentado")} className="btn min-h-10"><Check size={15} aria-hidden /> {presentado ? "Capturar expediente" : "Ya lo presenté"}</button>}
      {presentado && <button type="button" disabled={pendiente} onClick={() => correr(() => reabrirPendiente(id))} className="min-h-10 rounded-lg px-2 text-xs font-medium text-neutral-500 hover:text-carbon hover:underline">No se presentó</button>}
      <button type="button" onClick={() => abrir("cerrar")} className="min-h-10 rounded-lg px-2 text-xs font-medium text-neutral-500 hover:text-carbon hover:underline">Cerrar a mano</button>
      {!ventana && aviso && <span className="basis-full md:text-right"><Aviso aviso={aviso} /></span>}
      {ventana === "presentado" && (
        <Dialogo titulo={presentado ? "Capturar expediente" : "Ya lo presenté"} cerrar={listo}>
          <form action={() => correr(() => yaLoPresente(id, numero), listo)} className="space-y-4">
            <p className="text-sm text-neutral-600"><b className="text-carbon">{marca}</b>. {registroSinNumero ? "Sale de la lista cuando captures el número de expediente que te dio el IMPI." : registroConNumero ? "Ya tiene su número de expediente, así que sale de esta lista y sigue la revisión normal." : "Queda como «Sin confirmar en IMPI» y se revisa todos los días hasta que MARCanet lo muestre."}</p>
            {registroSinNumero && (
              <label className="block"><span className="label">Número de expediente (puedes dejarlo para después)</span><input value={numero} onChange={(e) => setNumero(e.target.value)} inputMode="numeric" autoFocus placeholder="Ej. 3456789" className="input min-h-11" /></label>
            )}
            <Aviso aviso={aviso} />
            <div className="flex justify-end gap-2"><button type="button" onClick={listo} className="btn min-h-10">Cancelar</button><button disabled={pendiente} className="btn-primario min-h-10">{pendiente ? "Guardando…" : presentado ? "Guardar" : "Sí, ya lo presenté"}</button></div>
          </form>
        </Dialogo>
      )}
      {ventana === "cerrar" && (
        <Dialogo titulo="Cerrar a mano" cerrar={listo}>
          <form action={() => correr(() => cerrarPendiente(id, motivo), listo)} className="space-y-4">
            <p className="text-sm text-neutral-600"><b className="text-carbon">{marca}</b>. Úsalo cuando MARCanet no muestre este trámite o ya no se vaya a presentar. Queda guardado quién lo cerró, cuándo y por qué, y lo puedes reabrir.</p>
            <label className="block"><span className="label">Motivo</span><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} required rows={3} autoFocus placeholder="Ej. Se presentó en ventanilla, tengo el acuse" className="input" /></label>
            <Aviso aviso={aviso} />
            <div className="flex justify-end gap-2"><button type="button" onClick={listo} className="btn min-h-10">Cancelar</button><button disabled={pendiente} className="btn-primario min-h-10">{pendiente ? "Guardando…" : "Cerrar pendiente"}</button></div>
          </form>
        </Dialogo>
      )}
    </div>
  );
}
