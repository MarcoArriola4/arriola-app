"use client";
// Contactos asignados: selección para eliminarlos por bloques, y deshacer una carga completa. Todo va a la papelera.
import { createContext, useContext, useState } from "react";
import { Trash2, Undo2 } from "lucide-react";
import { Aviso, Dialogo, useAccion } from "@/components/accion";
import { contactosDeCarga, deshacerCarga, quitarContactos, resumenDeContactos } from "./actions";

type Resumen = { contactos: number; llamadas: number; ventas: { cliente: string; estado: string }[] };
const ESTADO: Record<string, string> = { PENDIENTE: "en revisión", APROBANDO: "en revisión", APROBADA: "aprobada", RECHAZADA: "rechazada" };
const Ctx = createContext<{ sel: Set<string>; poner: (ids: string[], si: boolean) => void }>({ sel: new Set(), poner: () => {} });

function Advertencia({ r }: { r: Resumen }) {
  return (
    <div className="space-y-2 text-sm text-neutral-700">
      <p>Se van a la papelera <b>{r.contactos} {r.contactos === 1 ? "contacto" : "contactos"}</b> con <b>{r.llamadas}</b> {r.llamadas === 1 ? "llamada registrada" : "llamadas registradas"}. Se pueden restaurar desde Admin.</p>
      {r.ventas.length > 0 && <div role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900"><b>Atención: {r.ventas.length === 1 ? "tiene una venta ligada" : `tienen ${r.ventas.length} ventas ligadas`}.</b> Las ventas no se borran.<ul className="mt-1 text-xs">{r.ventas.slice(0, 8).map((v, i) => <li key={i}>{v.cliente} · {ESTADO[v.estado] ?? v.estado}</li>)}</ul></div>}
    </div>
  );
}

/** Envuelve la tabla: `bloques` son los grupos de «seleccionar todos» (vendedora y día). */
export function SeleccionContactos({ bloques, children }: { bloques: { clave: string; txt: string; ids: string[] }[]; children: React.ReactNode }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [r, setR] = useState<Resumen | null>(null);
  const { pendiente, aviso, setAviso, correr } = useAccion();
  const poner = (ids: string[], si: boolean) => setSel((s) => { const n = new Set(s); ids.forEach((i) => (si ? n.add(i) : n.delete(i))); return n; });
  const pedir = async () => { setAviso(null); try { setR(await resumenDeContactos([...sel])); } catch { setAviso({ ok: false, txt: "No hay conexión. Recarga la página." }); } };
  return (
    <Ctx.Provider value={{ sel, poner }}>
      <div className="flex flex-wrap items-center gap-2 border-b border-linea px-4 py-2.5 text-sm">
        <label className="flex min-w-0 items-center gap-2"><span className="text-xs text-neutral-600">Seleccionar todos de</span>
          <select value="" onChange={(e) => { const b = bloques.find((x) => x.clave === e.target.value); if (b) poner(b.ids, true); }} className="input min-h-9 w-auto py-1 text-xs"><option value="">vendedora y día…</option>{bloques.map((b) => <option key={b.clave} value={b.clave}>{b.txt} ({b.ids.length})</option>)}</select>
        </label>
        {sel.size > 0 && <><button type="button" onClick={pedir} className="btn min-h-9 text-red-700"><Trash2 size={13} aria-hidden /> Eliminar seleccionados ({sel.size})</button><button type="button" onClick={() => setSel(new Set())} className="min-h-9 px-2 text-xs text-neutral-500 hover:underline">Quitar selección</button></>}
        {!r && <Aviso aviso={aviso} />}
      </div>
      {children}
      {r && (
        <Dialogo titulo="Eliminar contactos" cerrar={() => setR(null)}>
          <Advertencia r={r} />
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2"><Aviso aviso={aviso} /><button type="button" onClick={() => setR(null)} className="btn min-h-10">Cancelar</button><button type="button" disabled={pendiente} onClick={() => correr(() => quitarContactos([...sel]), () => { setR(null); setSel(new Set()); })} className="btn-primario min-h-10">{pendiente ? "Moviendo…" : "Mover a la papelera"}</button></div>
        </Dialogo>
      )}
    </Ctx.Provider>
  );
}

export function CasillaContacto({ id, nombre }: { id: string; nombre: string }) {
  const { sel, poner } = useContext(Ctx);
  return <input type="checkbox" checked={sel.has(id)} onChange={(e) => poner([id], e.target.checked)} aria-label={`Seleccionar a ${nombre}`} className="h-4 w-4 accent-marca-oscuro" />;
}

export type CargaVista = { id: string; vendedora: string; dia: string; subida: string; origen: string; autor: string | null; cuantos: number; quedan: number };

/** Cargas recientes: deshacer una completa. */
export function Cargas({ cargas }: { cargas: CargaVista[] }) {
  const [abierta, setAbierta] = useState<{ c: CargaVista; r: Resumen } | null>(null);
  const { pendiente, aviso, setAviso, correr } = useAccion();
  const pedir = async (c: CargaVista) => { setAviso(null); try { setAbierta({ c, r: await contactosDeCarga(c.id) }); } catch { setAviso({ ok: false, txt: "No hay conexión. Recarga la página." }); } };
  return (
    <section className="card">
      <div className="border-b border-linea px-4 py-3"><h2 className="text-sm font-semibold">Cargas recientes</h2><p className="text-xs text-neutral-500">Si subiste un Excel equivocado, deshaz la carga completa. Se identifican las cargas hechas desde esta versión.</p></div>
      {cargas.length === 0 ? <p className="px-4 py-6 text-center text-sm text-neutral-500">Todavía no hay cargas.</p> : (
        <ul className="divide-y divide-black/5">{cargas.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2.5 text-sm">
            <div className="min-w-0 flex-1 basis-52"><p className="font-medium">{c.vendedora} · para el {c.dia}</p><p className="text-xs text-neutral-500">{c.quedan === c.cuantos ? `${c.cuantos} contactos` : `quedan ${c.quedan} de ${c.cuantos}`} · {c.origen === "EXCEL" ? "Excel" : "pegados"} · {c.subida}{c.autor && ` · ${c.autor}`}</p></div>
            {c.quedan > 0 && <button type="button" onClick={() => pedir(c)} className="btn min-h-9"><Undo2 size={13} aria-hidden /> Deshacer carga</button>}
          </li>
        ))}</ul>
      )}
      {!abierta && <div className="px-4 pb-2"><Aviso aviso={aviso} /></div>}
      {abierta && (
        <Dialogo titulo="Deshacer carga" cerrar={() => setAbierta(null)}>
          <Advertencia r={abierta.r} />
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2"><Aviso aviso={aviso} /><button type="button" onClick={() => setAbierta(null)} className="btn min-h-10">Cancelar</button><button type="button" disabled={pendiente} onClick={() => correr(() => deshacerCarga(abierta.c.id), () => setAbierta(null))} className="btn-primario min-h-10">{pendiente ? "Deshaciendo…" : "Deshacer carga"}</button></div>
        </Dialogo>
      )}
    </section>
  );
}
