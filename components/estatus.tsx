import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { ESTATUS, type Estatus, type IdEstatus } from "@/lib/estatus";

/** Etiqueta del estatus único (color + punto + texto; nunca depende solo del color). */
export function ChipEstatus({ id, txt, titulo }: { id: IdEstatus; txt?: string; titulo?: string }) {
  const e = ESTATUS[id];
  return (
    <span title={titulo} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${e.cls}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${e.punto}`} aria-hidden />
      {txt ?? e.txt}
    </span>
  );
}

/** Estatus de una marca con su matiz ("Se confirma el acto", "Ya no quiere continuar", por qué caducó…). */
export function EstatusMarca({ e, corto }: { e: Estatus; corto?: boolean }) {
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <ChipEstatus id={e.id} titulo={e.detalle ?? undefined} />
      {e.matiz && <span className="text-[11px] leading-tight text-neutral-500">{e.matiz}</span>}
      {!corto && e.faltaVigencia && <span className="text-[11px] leading-tight text-amber-700">Falta vigencia, revisar</span>}
      {e.difiere && <span className="inline-flex items-center gap-1 text-[11px] font-medium leading-tight text-amber-700"><AlertTriangle size={11} aria-hidden /> MARCanet: {e.difiere.txt}</span>}
    </span>
  );
}

/** Sin la «Fecha de vigencia» de MARCanet no se calcula ninguna renovación: hay que decirlo para que nadie crea que no hay. */
export function AvisoVigencia({ n }: { n: number }) {
  if (!n) return null;
  return <p role="status" className="mb-4 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-900"><b>A {n.toLocaleString("es-MX")} registradas les falta su fecha de vigencia</b>, así que su renovación todavía no aparece aquí. Se están consultando solas en MARCanet, las más antiguas primero. <Link href="/expedientes?revisar=vigencia" className="font-medium underline">Ver cuáles</Link></p>;
}
