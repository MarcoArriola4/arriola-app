"use client";
import { useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { eliminarDefinitivo, restaurarDePapelera, resumenPapelera } from "@/app/actions-control";
import { Aviso, Dialogo, useAccion } from "@/components/accion";
import { Vacio } from "@/components/ui";

type Item = { id: string; tipo: string; titulo: string; detalle: string | null; autor: string | null; cuando: string; incluye: string };
type Resumen = { elementos: number; registros: number; incluye: string };

export function ListaPapelera({ items, enTotal }: { items: Item[]; enTotal: number }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [borrar, setBorrar] = useState<{ ids: string[] | "TODO"; r: Resumen } | null>(null);
  const [texto, setTexto] = useState("");
  const [avisos, setAvisos] = useState<string[]>([]);
  const { pendiente, aviso, setAviso, correr } = useAccion();
  const elegidos = items.filter((i) => sel.has(i.id)).map((i) => i.id);
  const marcar = (id: string) => setSel((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const restaurar = (ids: string[] | "TODO") => { setAvisos([]); correr(() => restaurarDePapelera(ids), (r) => { setAvisos(r.datos?.avisos ?? []); setSel(new Set()); }); };
  const pedirBorrar = async (ids: string[] | "TODO") => { setAviso(null); setTexto(""); setBorrar({ ids, r: await resumenPapelera(ids) }); };

  if (!enTotal) return <><div className="card"><Vacio>La papelera está vacía.</Vacio></div><div className="mt-2"><Aviso aviso={aviso} /></div></>;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="btn min-h-10 cursor-pointer"><input type="checkbox" checked={items.length > 0 && elegidos.length === items.length} onChange={(e) => setSel(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())} className="accent-marca-oscuro" /> Seleccionar los de esta página</label>
        <button type="button" disabled={!elegidos.length || pendiente} onClick={() => restaurar(elegidos)} className="btn-primario min-h-10"><RotateCcw size={14} aria-hidden /> Restaurar{elegidos.length ? ` (${elegidos.length})` : ""}</button>
        <button type="button" disabled={!elegidos.length || pendiente} onClick={() => pedirBorrar(elegidos)} className="btn min-h-10 text-red-700"><Trash2 size={14} aria-hidden /> Eliminar definitivamente</button>
        <span className="flex gap-2 sm:ml-auto">
          <button type="button" disabled={pendiente} onClick={() => { if (confirm(`¿Restaurar todo lo que hay en la papelera (${enTotal})? Lo que reemplazó una importación de Excel no se incluye; se restaura uno por uno.`)) restaurar("TODO"); }} className="btn min-h-10">Restaurar todo</button>
          <button type="button" disabled={pendiente} onClick={() => pedirBorrar("TODO")} className="btn min-h-10 text-red-700">Vaciar papelera</button>
        </span>
      </div>
      <p className="mb-2 min-h-4">{pendiente ? <span className="text-xs text-neutral-500">Trabajando…</span> : !borrar && <Aviso aviso={aviso} />}</p>
      {avisos.length > 0 && <ul role="alert" className="mb-4 space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">{avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>}
      <ul className="card divide-y divide-black/5">
        {items.length === 0 && <li><Vacio>Nada con esos filtros.</Vacio></li>}
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-3 px-4 py-3 text-sm">
            <input type="checkbox" checked={sel.has(i.id)} onChange={() => marcar(i.id)} aria-label={`Seleccionar ${i.titulo}`} className="mt-1 h-4 w-4 accent-marca-oscuro" />
            <div className="min-w-0 flex-1">
              <p className="break-words font-medium">{i.titulo} <span className="ml-1 rounded bg-black/[0.05] px-1.5 py-0.5 text-[11px] font-medium text-neutral-600">{i.tipo}</span></p>
              {i.detalle && <p className="text-xs text-neutral-500">{i.detalle}</p>}
              <p className="text-xs text-neutral-500">Incluye {i.incluye}</p>
              <p className="text-[11px] text-neutral-400">Eliminado {i.cuando}{i.autor && ` por ${i.autor}`}</p>
            </div>
            <button type="button" disabled={pendiente} onClick={() => restaurar([i.id])} className="btn min-h-10 shrink-0">Restaurar</button>
          </li>
        ))}
      </ul>
      {borrar && (
        <Dialogo titulo={borrar.ids === "TODO" ? "Vaciar papelera" : "Eliminar definitivamente"} cerrar={() => setBorrar(null)}>
          <form action={() => correr(() => eliminarDefinitivo(borrar.ids, texto, borrar.r.elementos), () => { setBorrar(null); setSel(new Set()); })} className="space-y-4">
            <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-900">
              <p className="font-semibold">Se eliminan {borrar.r.elementos} elementos con {borrar.r.registros} registros. No se puede deshacer.</p>
              <p className="mt-1 text-xs">Incluye {borrar.r.incluye}.</p>
            </div>
            <label className="block"><span className="label">Para confirmar escribe ELIMINAR</span><input value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus autoComplete="off" className="input min-h-11" /></label>
            <Aviso aviso={aviso} />
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setBorrar(null)} className="btn min-h-10">Cancelar</button><button disabled={pendiente || texto.trim() !== "ELIMINAR"} className="inline-flex min-h-10 items-center rounded-lg bg-red-600 px-3.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-40">{pendiente ? "Eliminando…" : "Eliminar definitivamente"}</button></div>
          </form>
        </Dialogo>
      )}
    </>
  );
}
