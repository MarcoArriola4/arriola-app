"use client";
import Link from "next/link";
import { useState } from "react";
import { Check, FileSpreadsheet, RotateCcw, X } from "lucide-react";
import { Aviso, useAccion } from "@/components/accion";
import { TIPOS_SERVICIO } from "@/lib/catalogos";
import type { TipoDiferencia } from "@/lib/comparar-excel";
import { aprobarExcel, cambiarVendioExcel, cancelarExcel, compararExcel, regresarExcel } from "./actions";

export type ItemExcel = {
  id: string; tipo: TipoDiferencia; fila: number; cliente: string; marca: string; sinMarca: boolean; numero: string | null; aviso: string | null; servicio: string; fecha: string | null; vendio: string;
  costo: string; pagado: string; debe: string | null; antes: { costo: string; pagado: string } | null; extra: string; href: string | null;
};
const ETIQUETA: Record<TipoDiferencia, [string, string]> = {
  MARCA: ["Falta la marca", "bg-sky-100 text-sky-800"], SERVICIO: ["Falta el servicio", "bg-violet-100 text-violet-800"], PAGO: ["Pago distinto", "bg-orange-100 text-orange-800"], NUMERO: ["Falta el expediente", "bg-neutral-200 text-neutral-800"],
};
const MAX_MB = 4;
type Elegido = { servicio?: string; marca?: string; vendio?: string };

export function SubirExcel({ pendientes }: { pendientes: number }) {
  const { pendiente, aviso, setAviso, correr } = useAccion();
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
      e.preventDefault();
      const form = e.currentTarget, f = new FormData(form), a = f.get("archivo");
      if (a instanceof File && a.size > MAX_MB * 1024 * 1024) return setAviso({ ok: false, txt: `El archivo pesa más de ${MAX_MB} MB. Quítale imágenes u hojas que no uses y vuelve a intentar.` });
      if (pendientes && !confirm(`Tienes ${pendientes} por revisar. La lista se vuelve a armar con este Excel (lo que siga faltando aparecerá otra vez). ¿Continuar?`)) return;
      correr(() => compararExcel(f), () => form.reset());
    }}>
      <label className="block min-w-0 flex-1 basis-64"><span className="label">Tu Excel de pagos (.xlsx, con la pestaña «Pagos»)</span><input type="file" name="archivo" required accept=".xlsx" className="input min-h-11" /></label>
      <button disabled={pendiente} className="btn-primario min-h-11"><FileSpreadsheet size={16} aria-hidden /> {pendiente ? "Comparando…" : "Comparar con la app"}</button>
      <span className="basis-full empty:hidden"><Aviso aviso={aviso} /></span>
    </form>
  );
}

export function ListaExcel({ items, canceladas, vendedores }: { items: ItemExcel[]; canceladas: boolean; vendedores: string[] }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [elegido, setElegido] = useState<Record<string, Elegido>>({});
  const [paraVarios, setParaVarios] = useState("");
  const elegir = (id: string, x: Elegido) => setElegido((s) => ({ ...s, [id]: { ...s[id], ...x } }));
  const [fallas, setFallas] = useState<Record<string, string>>({});
  const { pendiente, aviso, correr } = useAccion();
  const elegidos = items.filter((i) => sel.has(i.id)).map((i) => i.id);
  const marcar = (id: string) => setSel((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const aprobar = (ids: string[]) => correr(() => aprobarExcel(ids, elegido), (r) => { setFallas(r.datos?.fallas ?? {}); setSel(new Set()); });
  const cancelar = (ids: string[]) => correr(() => (canceladas ? regresarExcel(ids) : cancelarExcel(ids)), () => setSel(new Set()));
  // (se guarda en la lista al salir del campo; si se aprueba enseguida, también va con la aprobación)
  const guardarVendio = (i: ItemExcel) => { const v = elegido[i.id]?.vendio; if (v !== undefined && v.trim() !== i.vendio) void cambiarVendioExcel([i.id], v); };
  const vendioVarios = () => {
    const ids = items.filter((i) => sel.has(i.id) && i.tipo !== "NUMERO").map((i) => i.id);
    correr(() => cambiarVendioExcel(ids, paraVarios), () => { setElegido((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, { ...s[id], vendio: paraVarios.trim() }])) })); setParaVarios(""); });
  };
  const varios = elegidos.length ? ` (${elegidos.length})` : "";
  return (
    <>
      <div className="z-10 mb-3 lg:sticky lg:top-16 flex flex-wrap items-center gap-2 bg-fondo py-2">
        <label className="btn min-h-10 cursor-pointer"><input type="checkbox" checked={elegidos.length === items.length} onChange={(e) => setSel(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())} className="accent-marca-oscuro" /> Seleccionar esta página</label>
        {!canceladas && <button type="button" disabled={!elegidos.length || pendiente} onClick={() => { if (confirm(`¿Aprobar ${elegidos.length}? Se agregan a la app.`)) aprobar(elegidos); }} className="btn-primario min-h-10"><Check size={15} aria-hidden /> Aprobar{varios}</button>}
        <button type="button" disabled={!elegidos.length || pendiente} onClick={() => cancelar(elegidos)} className="btn min-h-10">{canceladas ? <><RotateCcw size={14} aria-hidden /> Regresar a la lista</> : <><X size={15} aria-hidden /> Cancelar</>}{varios}</button>
        {!canceladas && elegidos.length > 0 && (
          <span className="flex items-center gap-2">
            <input list="vendedores-excel" aria-label="Quién vendió los seleccionados" placeholder="¿Quién vendió?" value={paraVarios} onChange={(e) => setParaVarios(e.target.value)} className="input min-h-10 w-40" />
            <button type="button" disabled={!paraVarios.trim() || pendiente} onClick={vendioVarios} className="btn min-h-10">Cambiar vendió{varios}</button>
          </span>
        )}
        {pendiente ? <span role="status" className="text-xs text-neutral-500">Un momento…</span> : <Aviso aviso={aviso} />}
      </div>
      <datalist id="vendedores-excel">{vendedores.map((v) => <option key={v} value={v} />)}</datalist>
      <ul className="card divide-y divide-black/5">
        {items.map((i) => {
          const [txt, cls] = ETIQUETA[i.tipo];
          return (
            <li key={i.id} className="flex flex-wrap items-start gap-3 p-4">
              <input type="checkbox" checked={sel.has(i.id)} onChange={() => marcar(i.id)} aria-label={`Seleccionar ${i.marca}, fila ${i.fila}`} className="mt-1 h-5 w-5 accent-marca-oscuro" />
              <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
                <p className="flex flex-wrap items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{txt}</span>{i.href ? <Link href={i.href} className="font-semibold hover:underline">{i.marca}</Link> : <b>{i.marca}</b>}</p>
                <p className="text-neutral-500">{i.cliente}{i.numero && ` · Exp. ${i.numero}`} · Fila {i.fila} del Excel</p>
                {i.tipo === "NUMERO" ? <p>En la app esta marca no tiene expediente. El Excel dice <b>{i.numero}</b>.</p>
                  : i.antes ? <p>En la app: pagado {i.antes.pagado} de {i.antes.costo} → En el Excel: <b>pagado {i.pagado} de {i.costo}</b>{i.fecha && ` · ${i.fecha}`}</p>
                  : <p>{i.fecha ?? "Sin fecha"} · Costo <b>{i.costo}</b> · Pagado <b>{i.pagado}</b>{i.debe && <span className="text-red-700"> · Debe {i.debe}</span>}</p>}
                {i.extra && i.tipo !== "NUMERO" && <p className="break-words text-xs text-neutral-500">{i.extra}</p>}
                {i.aviso && <p className="rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-900">{i.aviso}</p>}
                {i.tipo !== "NUMERO" && (canceladas ? i.vendio && <p className="text-xs text-neutral-500">Vendió {i.vendio}</p> : (
                  <label className="flex items-center gap-2"><span className="shrink-0 text-xs text-neutral-500">Vendió</span><input list="vendedores-excel" aria-label={`Quién vendió ${i.marca}, fila ${i.fila}`} placeholder="Sin registrar" value={elegido[i.id]?.vendio ?? i.vendio} onChange={(e) => elegir(i.id, { vendio: e.target.value })} onBlur={() => guardarVendio(i)} className="input min-h-10 max-w-52" /></label>
                ))}
                {i.sinMarca && !canceladas && <input aria-label={`Nombre de la marca de ${i.cliente}, fila ${i.fila}`} placeholder="Nombre de la marca (puedes dejarlo vacío)" value={elegido[i.id]?.marca ?? ""} onChange={(e) => elegir(i.id, { marca: e.target.value })} className="input min-h-10 max-w-sm" />}
                {fallas[i.id] && <p role="alert" className="text-xs font-medium text-red-600">{fallas[i.id]}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!canceladas && (i.tipo === "MARCA" || i.tipo === "SERVICIO") && (
                  <select aria-label={`Servicio de ${i.marca}, fila ${i.fila}`} value={elegido[i.id]?.servicio ?? i.servicio} onChange={(e) => elegir(i.id, { servicio: e.target.value })} className="input min-h-10 w-auto">{Object.entries(TIPOS_SERVICIO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                )}
                {canceladas ? <button type="button" disabled={pendiente} onClick={() => cancelar([i.id])} className="btn min-h-10"><RotateCcw size={14} aria-hidden /> Regresar</button> : (
                  <>
                    <button type="button" disabled={pendiente} onClick={() => aprobar([i.id])} className="btn-primario min-h-10"><Check size={15} aria-hidden /> Aprobar</button>
                    <button type="button" disabled={pendiente} onClick={() => cancelar([i.id])} className="btn min-h-10"><X size={15} aria-hidden /> Cancelar</button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
