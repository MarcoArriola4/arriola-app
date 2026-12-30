import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, FileDown } from "lucide-react";
import { requerirPermisoPagina } from "@/lib/auth";
import { COLUMNAS_CLIENTE, cifrasCliente, vigenciaTxt, type TonoCliente } from "@/lib/auditoria-cliente";
import { cargarReporteCliente } from "@/lib/cargar-auditoria-cliente";
import { Imprimir } from "../cliente";

export const metadata = { title: "Reporte de marcas" };

const TEXTO: Record<TonoCliente, string> = { verde: "text-green-800", azul: "text-sky-800", ambar: "text-amber-800", rojo: "text-red-700", gris: "text-neutral-600" };

/** Reporte limpio para entregar al cliente (sale del Reporte 2, que no cambia). */
export default async function ParaCliente({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }] = await Promise.all([params, requerirPermisoPagina("reporte2")]);
  const d = await cargarReporteCliente(id);
  if (!d) notFound();
  const { reporte: x } = d;
  const avisos = [...(d.dias > 30 ? [`Esta información es de hace ${d.dias} días. Conviene hacer un Reporte 2 nuevo antes de entregarlo`] : []), ...x.avisos];
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href={`/auditorias/${id}`} className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-black"><ChevronLeft size={15} /> Reporte 2 completo</Link>
        <div className="flex flex-wrap gap-2">
          <a href={`/api/auditorias/${id}/word-cliente`} className="btn"><FileDown size={14} /> Descargar en Word</a>
          <Imprimir />
        </div>
      </div>

      {avisos.length > 0 && (
        <section className="mx-auto mb-4 max-w-4xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 print:hidden">
          <h2 className="font-semibold">Revisa antes de entregarlo <span className="font-normal">(solo lo ves tú; no se imprime)</span></h2>
          <ul className="mt-1 list-disc space-y-1 pl-5">{avisos.map((a) => <li key={a} className="break-words">{a}.</li>)}</ul>
        </section>
      )}

      <article className="mx-auto max-w-4xl overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-black/5 print:max-w-none print:rounded-none print:shadow-none print:ring-0">
        <header className="flex items-center justify-between gap-4 bg-carbon px-4 py-5 text-white sm:px-8 print:[print-color-adjust:exact]">
          <Image src="/logo.png" alt="Arriola Abogados" width={1040} height={380} className="w-28 sm:w-40" />
          <div className="text-right"><p className="text-base font-semibold sm:text-lg">Reporte de marcas</p><p className="text-sm text-white/70">{d.fecha}</p></div>
        </header>
        <div className="px-4 py-6 sm:px-8">
          <h1 className="break-words text-xl font-semibold tracking-tight sm:text-2xl">{d.cliente}</h1>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-y border-black/10 py-4 sm:grid-cols-4 print:grid-cols-4">
            {cifrasCliente(x).map((c) => <div key={c.t} className="flex flex-col-reverse justify-end"><dt className="text-xs text-neutral-600">{c.t}</dt><dd className={`text-2xl font-semibold ${TEXTO[c.tono]}`}>{c.n}</dd></div>)}
          </dl>

          {x.grupos.map((g) => (
            <section key={g.titular} className="mt-10">
              <div className="mb-2 break-after-avoid">
                <p className="text-xs text-neutral-600">Titular</p>
                <h2 className="break-words text-lg font-semibold leading-snug">{g.titular} <span className="whitespace-nowrap text-sm font-normal text-neutral-500">{g.total} {g.total === 1 ? "marca" : "marcas"}</span></h2>
              </div>
              {/* Teléfono: una marca debajo de otra */}
              <div className="md:hidden print:hidden">
                {g.secciones.map((s) => (
                  <div key={s.id} className="mt-4">
                    <h3 className="border-b border-black/20 pb-1 text-sm font-semibold">{s.titulo} <span className="font-normal text-neutral-500">{s.filas.length}</span></h3>
                    <ul className="divide-y divide-black/10">
                      {s.filas.map((f) => (
                        <li key={f.expediente} className="space-y-1 py-3 text-sm">
                          <div className="flex items-start justify-between gap-3"><p className="min-w-0 break-words font-semibold">{f.marca}</p><p className={`shrink-0 font-medium ${TEXTO[f.tono]}`}>{f.estatus}</p></div>
                          <p className="text-xs text-neutral-600">{f.clase}</p>
                          <p className="text-xs text-neutral-600">Expediente {f.expediente}{f.registro && ` · Registro ${f.registro}`}{s.id === "GANADA" && ` · Vigente hasta: ${f.vigencia ?? "por confirmar"}`}</p>
                          <p className={f.atencion ? `font-medium ${TEXTO[f.tono]}` : "text-neutral-700"}>{f.sigue}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
              <table className="hidden w-full table-fixed text-sm md:table print:table">
                <colgroup>{[30, 16, 16, 14, 24].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
                <thead><tr className="border-b border-black/20 text-left text-xs text-neutral-600">{COLUMNAS_CLIENTE.map((h) => <th key={h} scope="col" className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead>
                {g.secciones.map((s) => (
                  <tbody key={s.id} className="divide-y divide-black/10 align-top">
                    <tr className="break-after-avoid"><th scope="rowgroup" colSpan={5} className="pb-1.5 pt-5 text-left text-sm font-semibold">{s.titulo} <span className="font-normal text-neutral-500">{s.filas.length}</span></th></tr>
                    {s.filas.map((f) => (
                      <tr key={f.expediente} className="break-inside-avoid">
                        <td className="break-words py-2.5 pr-3"><p className="font-semibold">{f.marca}</p><p className="text-xs text-neutral-600">{f.clase}</p></td>
                        <td className="py-2.5 pr-3">{f.expediente}{f.registro && <span className="block text-xs text-neutral-600">Registro {f.registro}</span>}</td>
                        <td className={`py-2.5 pr-3 font-medium ${TEXTO[f.tono]}`}>{f.estatus}</td>
                        <td className="py-2.5 pr-3">{vigenciaTxt(s.id, f)}</td>
                        <td className={`py-2.5 ${f.atencion ? `font-medium ${TEXTO[f.tono]}` : "text-neutral-700"}`}>{f.sigue}</td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </section>
          ))}
          {x.total === 0 && <p className="mt-8 text-sm text-neutral-600">No se encontraron marcas en el IMPI a nombre de los titulares consultados.</p>}

          {x.glosario.length > 0 && <div className="mt-8 break-inside-avoid space-y-1 text-xs text-neutral-600">{x.glosario.map((g) => <p key={g.termino}><b className="font-semibold text-neutral-800">{g.termino}:</b> {g.texto}</p>)}</div>}
          <footer className="mt-6 border-t border-black/10 pt-3 text-xs text-neutral-500">Arriola Abogados · Información del IMPI consultada el {d.fecha}.</footer>
        </div>
      </article>
    </>
  );
}
