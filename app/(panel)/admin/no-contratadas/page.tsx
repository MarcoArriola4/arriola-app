import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requerirAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { registrarNoContratadas } from "@/lib/no-contratadas";
import { importarNoContratadas } from "@/app/actions-control";
import { BotonAccion } from "@/components/accion";
import { Encabezado } from "@/components/ui";

export const metadata = { title: "Traer marcas no contratadas" };
export const maxDuration = 60;

export default async function Importar() {
  await requerirAdmin();
  const p = await registrarNoContratadas(db, { aplicar: false });
  const filas = [
    ["Marcas nuevas que se agregarían", p.nuevas], ["Ya estaban y se actualizarían", p.actualizadas], ["Ya estaban, sin cambios", p.sinCambio],
    ["Quedarían «por confirmar» (sin número claro o posible repetida)", p.porRevisar], ["Se omiten: ya las administras", p.administradas], ["Se ligarían a la que ya administras", p.vinculadas], ["Auditorías cuyo cliente ya no existe", p.sinCliente],
  ] as const;
  const aplicar = async () => { "use server"; const r = await importarNoContratadas(true); return { ok: true as const, mensaje: `Listo: ${r.nuevas} nuevas y ${r.actualizadas} actualizadas` }; };
  return (
    <div className="max-w-2xl">
      <Link href="/admin" className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-neutral-500 hover:text-black"><ChevronLeft size={15} aria-hidden /> Admin</Link>
      <Encabezado titulo="Traer marcas no contratadas" subtitulo={`Vista previa de ${p.auditorias} auditorías guardadas. Todavía no se ha cambiado nada.`} />
      <dl className="card divide-y divide-black/5 text-sm">{filas.map(([t, n]) => <div key={t} className="flex justify-between gap-4 px-4 py-2.5"><dt>{t}</dt><dd className="cifra font-semibold">{n}</dd></div>)}</dl>
      {p.ejemplos.length > 0 && <p className="mt-3 text-xs text-neutral-500">Por ejemplo: {p.ejemplos.slice(0, 6).join(" · ")}</p>}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {p.nuevas + p.actualizadas + p.vinculadas > 0 ? <BotonAccion accion={aplicar} className="btn-primario min-h-11">Agregar a «No contratadas»</BotonAccion> : <p className="text-sm text-marca-oscuro">Todo está al día: no hay nada que agregar.</p>}
        <Link href="/comercial/oportunidades?ver=no-contratadas" className="btn min-h-11">Ver la lista</Link>
      </div>
    </div>
  );
}
