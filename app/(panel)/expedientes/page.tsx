import Link from "next/link";
import { requerirSesion } from "@/lib/auth";
import { TIPOS_EXPEDIENTE, fmtFecha, normalizarNombre } from "@/lib/catalogos";
import { ESTATUS, IDS_ESTATUS, contarEstatus } from "@/lib/estatus";
import { REVISAR, marcasConEstatus, porRevisar } from "@/lib/panel";
import { estadoBarrido } from "@/lib/marcanet/estado";
import { Encabezado, Vacio, VistaClientesMarcas } from "@/components/ui";
import { ActualizarTodas } from "@/components/actualizar-todas";
import { EstatusMarca } from "@/components/estatus";
import { Paginas, Pildoras, conFiltros } from "@/components/filtros";

export const metadata = { title: "Marcas" };
// El botón "Actualizar todas" consulta MARCanet marca por marca (~15 s cada una)
export const maxDuration = 60;
const POR_PAGINA = 50;
// Direcciones guardadas con el filtro anterior (?etapa=) siguen abriendo su lista
const DE_ETAPA: Record<string, string> = { CONCEDIDA: "REGISTRADA", CONFIRMA_ACTO: "NEGATIVA", EN_JUICIO: "EN_RECURSO" };

export default async function Expedientes({ searchParams }: { searchParams: Promise<{ q?: string; etapa?: string; estatus?: string; revisar?: string; tipo?: string; orden?: string; p?: string }> }) {
  const sp = await searchParams;
  const sesion = await requerirSesion();
  const estatus = sp.estatus ?? (sp.etapa ? DE_ETAPA[sp.etapa] ?? sp.etapa : "");
  const [todas, barrido] = await Promise.all([marcasConEstatus(), estadoBarrido()]);
  const q = normalizarNombre(sp.q ?? "");
  const base = (sp.revisar && sp.revisar in REVISAR ? porRevisar(todas)[sp.revisar] : todas)
    .filter(({ m }) => (!sp.tipo || m.tipo === sp.tipo) && (!q || normalizarNombre(`${m.denominacion} ${m.cliente.nombre} ${m.titular ?? ""} ${m.numeroExpediente ?? ""} ${m.numeroRegistro ?? ""}`).includes(q)));
  const conteo = contarEstatus(base.map((x) => x.est));
  const lista = base.filter((x) => !estatus || x.est.id === estatus);
  const orden = sp.orden ?? "";
  // (las duplicadas se quedan juntas)
  if (orden || sp.revisar !== "duplicadas") lista.sort((a, b) =>
    orden === "marca" ? a.m.denominacion.localeCompare(b.m.denominacion, "es") : orden === "cliente" ? a.m.cliente.nombre.localeCompare(b.m.cliente.nombre, "es")
    : orden === "vigencia" ? (a.m.fechaVigencia?.getTime() ?? Infinity) - (b.m.fechaVigencia?.getTime() ?? Infinity) : (b.m.ultimaActImpiFecha?.getTime() ?? 0) - (a.m.ultimaActImpiFecha?.getTime() ?? 0));
  const pagina = Math.max(1, Number(sp.p) || 1);
  const url = conFiltros("/expedientes", { q: sp.q, estatus: estatus || undefined, revisar: sp.revisar, tipo: sp.tipo, orden: sp.orden });

  return (
    <>
      <Encabezado titulo="Clientes" subtitulo={`${lista.length.toLocaleString("es-MX")} marcas administradas · al abrir una entras al perfil de su cliente`}>
        <VistaClientesMarcas activa="marcas" />
        <ActualizarTodas barrido={barrido} esAdmin={sesion.rol === "ADMIN"} />
      </Encabezado>
      {sp.revisar && sp.revisar in REVISAR && <p className="mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-4 py-2.5 text-sm text-amber-900"><b>{REVISAR[sp.revisar].txt}.</b> {REVISAR[sp.revisar].ayuda}. <Link href={url({ revisar: undefined, p: undefined })} className="font-medium underline">Ver todas las marcas</Link></p>}
      <Pildoras etiqueta="Estatus" activa={estatus} url={(id) => url({ estatus: id || undefined, p: undefined })} opciones={[{ id: "", txt: "Todas", n: base.length }, ...IDS_ESTATUS.map((k) => ({ id: k, txt: ESTATUS[k].txt, n: conteo[k] }))]} />
      <form className="my-4 flex flex-wrap items-end gap-2" role="search">
        {estatus && <input type="hidden" name="estatus" value={estatus} />}{sp.revisar && <input type="hidden" name="revisar" value={sp.revisar} />}
        <label className="min-w-0 flex-1 basis-60 sm:max-w-md"><span className="label">Buscar</span><input name="q" defaultValue={sp.q} placeholder="Marca, cliente, titular, expediente o registro" className="input min-h-10" /></label>
        <label><span className="label">Tipo</span><select name="tipo" defaultValue={sp.tipo ?? ""} className="input min-h-10 w-auto"><option value="">Todos</option>{Object.entries(TIPOS_EXPEDIENTE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label><span className="label">Orden</span><select name="orden" defaultValue={orden} className="input min-h-10 w-auto"><option value="">Movimiento más reciente</option><option value="marca">Marca</option><option value="cliente">Cliente</option><option value="vigencia">Vigencia más próxima</option></select></label>
        <button className="btn min-h-10">Aplicar</button>
        {(sp.q || sp.tipo || orden) && <Link href={url({ q: undefined, tipo: undefined, orden: undefined })} className="btn min-h-10">Limpiar</Link>}
      </form>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="border-b border-linea"><tr><th className="th">Marca</th><th className="th">Cliente</th><th className="th">Expediente</th><th className="th">Estatus</th><th className="th">Vigencia</th><th className="th">Último movimiento en el IMPI</th></tr></thead>
          <tbody className="divide-y divide-black/5">
            {lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map(({ m, est }) => (
              <tr key={m.id} className="hover:bg-neutral-50">
                <td className="td"><Link href={`/clientes/${m.clienteId}?marca=${m.id}`} className="font-medium hover:underline">{m.denominacion}</Link>{m.tipo !== "MARCA" && <span className="ml-1.5 text-xs text-neutral-400">{TIPOS_EXPEDIENTE[m.tipo]}</span>}</td>
                <td className="td"><Link href={`/clientes/${m.clienteId}`} className="text-neutral-600 hover:underline">{m.cliente.nombre}</Link></td>
                <td className="td whitespace-nowrap text-neutral-600">{m.numeroExpediente ?? <span className="text-neutral-400">s/n</span>}{m.numeroRegistro && <span className="block text-xs text-neutral-400">Reg. {m.numeroRegistro}</span>}</td>
                <td className="td"><EstatusMarca e={est} corto /></td>
                <td className="td whitespace-nowrap text-neutral-600">{m.fechaVigencia ? fmtFecha(m.fechaVigencia) : est.faltaVigencia ? <span className="text-xs text-amber-700">Falta, revisar</span> : "—"}</td>
                <td className="td max-w-[280px] text-xs">{m.ultimaActImpi && m.ultimaActImpiFecha ? <><span className="text-neutral-500">{fmtFecha(m.ultimaActImpiFecha)} · {m.ultimaActImpiDe === "IMPI" ? "contestó el IMPI" : "ingresado"}</span><span className="block truncate text-neutral-600" title={m.ultimaActImpi}>{m.ultimaActImpi}</span></> : <span className="block truncate text-neutral-400">{m.ultimoEstatus ?? "—"}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {lista.length === 0 && <Vacio>No hay marcas con esos filtros.</Vacio>}
      </div>
      <Paginas pagina={pagina} total={lista.length} porPagina={POR_PAGINA} url={(p) => url({ p: String(p) })} />
    </>
  );
}
