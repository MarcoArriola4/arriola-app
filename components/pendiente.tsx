import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { ESTADOS_TRABAJO, TIPOS_SERVICIO, fmtFecha } from "@/lib/catalogos";
import { fmtFechaHora, verificacion, type Pendiente } from "@/lib/pendientes";
import { BotonesPendiente } from "./botones-pendiente";

const PUNTO = { rojo: "bg-red-600", amarillo: "bg-amber-400" };
const TEXTO = { rojo: "text-red-700", amarillo: "text-amber-800" };

/** Un trámite contratado y no presentado: cuenta regresiva, cómo va su verificación en el IMPI y qué se puede hacer. */
export function FilaPendiente({ p, editable, compacta }: { p: Pendiente; editable: boolean; compacta?: boolean }) {
  const { s, e } = p;
  const m = s.expediente;
  const v = verificacion(m);
  const trabajo = s.estadoTrabajo ? ESTADOS_TRABAJO[s.estadoTrabajo] : null;
  return (
    <li className={`grid gap-x-4 gap-y-2 border-l-4 px-4 py-3 text-sm md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_auto] md:items-center ${e.antiguo ? "border-l-neutral-200" : e.color === "rojo" ? "border-l-red-600" : e.color === "amarillo" ? "border-l-amber-400" : "border-l-transparent"}`}>
      <div className="min-w-0">
        <Link href={`/clientes/${m.clienteId}?marca=${m.id}`} title={m.denominacion} className="line-clamp-2 break-words font-semibold hover:underline">{m.denominacion}</Link>
        <p className="truncate text-xs text-neutral-500">{m.cliente.nombre}{m.numeroExpediente && ` · Exp. ${m.numeroExpediente}`}</p>
        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-medium text-neutral-700">{TIPOS_SERVICIO[s.tipo] ?? s.tipo}</span>
          {e.situacion === "SIN_CONFIRMAR"
            ? <span className="rounded-md bg-sky-50 px-1.5 py-0.5 font-semibold text-sky-800">Sin confirmar en IMPI</span>
            : trabajo ? <span className={`rounded-md px-1.5 py-0.5 font-medium ${trabajo.cls}`}>{trabajo.txt}</span> : <span className="rounded-md bg-neutral-100 px-1.5 py-0.5 text-neutral-500">Sin estatus de trabajo</span>}
          {m.desistio && <span className="rounded-md bg-red-50 px-1.5 py-0.5 text-red-700">Ya no quiere continuar</span>}
        </p>
      </div>
      <div className="min-w-0">
        <p className={`flex items-center gap-2 font-semibold ${e.color && !e.antiguo ? TEXTO[e.color] : "text-neutral-700"}`}>
          {e.color && !e.antiguo && <span className={`h-2 w-2 shrink-0 rounded-full ${PUNTO[e.color]}`} aria-hidden />}{e.texto}
        </p>
        <p className="text-xs text-neutral-500">
          {[e.limite && `Límite ${fmtFecha(e.limite)}`, e.plazo, s.fechaContratacion && `contratado el ${fmtFecha(s.fechaContratacion)}`].filter(Boolean).join(" · ")}
        </p>
        {!compacta && <p className={`mt-0.5 flex items-center gap-1 text-[11px] ${v.ok === false ? "font-medium text-amber-700" : "text-neutral-400"}`}>{v.ok && <ShieldCheck size={12} aria-hidden />}{v.texto}</p>}
        {s.presentadoEl && e.situacion === "SIN_CONFIRMAR" && <p className="text-[11px] text-sky-800">Marcado por {s.presentadoPor ?? "—"} el {fmtFechaHora(s.presentadoEl)}</p>}
      </div>
      {editable && <BotonesPendiente id={s.id} marca={m.denominacion} registroSinNumero={s.tipo === "REGISTRO" && !m.numeroExpediente} registroConNumero={s.tipo === "REGISTRO" && !!m.numeroExpediente} presentado={e.situacion === "SIN_CONFIRMAR"} />}
    </li>
  );
}
