import Link from "next/link";
import { db } from "@/lib/db";
import { requerirAdmin } from "@/lib/auth";
import { Encabezado, Vacio } from "@/components/ui";
import { CERRADOS, CONTACTOS_POR_DIA, RESULTADOS, diaMx, estadoLead, fmtMx, metricas, rangoDia, txtResultado } from "@/lib/vendedoras";
import { ChipCanal, type RegistroVista } from "@/components/registros-contacto";
import { Cargas, CasillaContacto, SeleccionContactos } from "./contactos";
import { Accesos, ActualizarSolo, AsignarContactos, EditarContacto, QuitarContacto, RegistrosAdmin, RegistrosContacto } from "./componentes";

export const metadata = { title: "Panel Vendedoras" };
export const dynamic = "force-dynamic";

const hora = (d: Date) => d.toLocaleTimeString("es-MX", { timeZone: "America/Mexico_City", hour: "2-digit", minute: "2-digit" });

export default async function ReporteLlamadas({ searchParams }: { searchParams: Promise<{ dia?: string; v?: string; q?: string }> }) {
  await requerirAdmin();
  const sp = await searchParams;
  const hoy = diaMx();
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(sp.dia ?? "") ? sp.dia! : hoy;
  const { inicio, fin } = rangoDia(dia);
  const ahora = new Date();

  const vendedoras = await db.vendedora.findMany({ orderBy: [{ activa: "desc" }, { nombre: "asc" }], include: { _count: { select: { leads: true } } } });
  const filtro = vendedoras.find((x) => x.id === sp.v)?.id;
  const deQuien = filtro ? { vendedoraId: filtro } : {};

  const [asignados, llamadas, recordatoriosDia, proximos, sinLlamar] = await Promise.all([
    db.lead.findMany({ where: { ...deQuien, asignadoEl: { gte: inicio, lt: fin } }, select: { id: true, vendedoraId: true, estado: true } }),
    db.llamada.findMany({ where: { ...deQuien, fecha: { gte: inicio, lt: fin } }, include: { lead: { select: { nombre: true, telefono: true, marca: true } } }, orderBy: { fecha: "desc" } }),
    // Recordatorios que vencían ese día (de llamadas anteriores) y si se cumplieron
    db.llamada.findMany({ where: { ...deQuien, volverLlamar: { gte: inicio, lt: fin } }, include: { lead: { select: { nombre: true, llamadas: { select: { fecha: true }, orderBy: { fecha: "desc" }, take: 1 } } } }, orderBy: { volverLlamar: "asc" } }),
    db.lead.findMany({ where: { ...deQuien, volverLlamar: { gte: fin }, estado: { notIn: CERRADOS } }, include: { vendedora: { select: { nombre: true } } }, orderBy: { volverLlamar: "asc" }, take: 60 }),
    db.lead.findMany({ where: { ...deQuien, asignadoEl: { gte: inicio, lt: fin }, estado: "PENDIENTE" }, include: { vendedora: { select: { nombre: true } } }, orderBy: { creado: "asc" } }),
  ]);

  // Control: rendimiento de los últimos 30 días, por qué no compran y los contactos con sus observaciones
  const hace30 = new Date(fin.getTime() - 30 * 864e5);
  const [llamadas30, asignados30, noInteresa, contactos] = await Promise.all([
    db.llamada.findMany({ where: { ...deQuien, fecha: { gte: hace30, lt: fin } }, select: { vendedoraId: true, contesto: true, cotizacion: true, interes: true, resultado: true, leadId: true, canal: true } }),
    db.lead.groupBy({ by: ["vendedoraId"], where: { ...deQuien, asignadoEl: { gte: hace30, lt: fin } }, _count: true }),
    db.llamada.findMany({ where: { ...deQuien, fecha: { gte: hace30, lt: fin }, resultado: "NO_INTERESA" }, include: { lead: { select: { nombre: true, marca: true, observaciones: true } } }, orderBy: { fecha: "desc" }, take: 80 }),
    db.lead.findMany({
      where: {
        ...deQuien,
        ...(sp.q?.trim() && { OR: ["nombre", "telefono", "marca", "expediente", "email", "observaciones", "comentario"].map((k) => ({ [k]: { contains: sp.q!.trim(), mode: "insensitive" as const } })) }),
      },
      include: { vendedora: { select: { nombre: true } }, llamadas: { orderBy: { fecha: "desc" } } }, orderBy: { actualizado: "desc" }, take: filtro || sp.q ? 400 : 150,
    }),
  ]);
  const rendimiento = vendedoras
    .filter((x) => !filtro || x.id === filtro)
    .map((x) => {
      const todos = llamadas30.filter((l) => l.vendedoraId === x.id);
      const ll = todos.filter((l) => l.canal !== "WHATSAPP");
      const wa = todos.filter((l) => l.canal === "WHATSAPP");
      const contesto = todos.filter((l) => l.contesto).length;
      const vendidos = todos.filter((l) => l.resultado === "VENDIDO").length;
      const m = metricas(todos);
      return {
        interesados: m.interesados, contestadas: m.contestadas,
        id: x.id, nombre: x.nombre, asignados: asignados30.find((a) => a.vendedoraId === x.id)?._count ?? 0, llamadas: ll.length,
        pctContesta: ll.length ? Math.round((ll.filter((l) => l.contesto).length / ll.length) * 100) : 0,
        whats: wa.length, pctWhats: wa.length ? Math.round((wa.filter((l) => l.contesto).length / wa.length) * 100) : 0,
        cotizaciones: todos.filter((l) => l.cotizacion).length, vendidos, ventasWhats: wa.filter((l) => l.resultado === "VENDIDO").length,
        pctCierre: contesto ? Math.round((vendidos / contesto) * 100) : 0, noInteresa: todos.filter((l) => l.resultado === "NO_INTERESA").length,
      };
    })
    .filter((r) => r.llamadas || r.whats || r.asignados);

  const nombreDe = new Map(vendedoras.map((x) => [x.id, x.nombre]));
  // Bloques de «seleccionar todos»: todos los contactos de una vendedora en un día (no solo los que caben en la tabla)
  const [paraBloques, cargas] = await Promise.all([
    db.lead.findMany({ where: deQuien, select: { id: true, vendedoraId: true, asignadoEl: true }, orderBy: { asignadoEl: "desc" } }),
    db.cargaContactos.findMany({ where: deQuien, include: { _count: { select: { leads: true } } }, orderBy: { creado: "desc" }, take: 15 }),
  ]);
  const porBloque = new Map<string, { clave: string; txt: string; ids: string[] }>();
  for (const l of paraBloques) {
    const d = diaMx(l.asignadoEl);
    const clave = `${l.vendedoraId}|${d}`;
    const b = porBloque.get(clave) ?? { clave, txt: `${nombreDe.get(l.vendedoraId)} · ${d.split("-").reverse().join("/")}`, ids: [] };
    b.ids.push(l.id);
    porBloque.set(clave, b);
  }
  const bloques = [...porBloque.values()].slice(0, 90);
  const listaVendedoras = vendedoras.map((x) => ({ id: x.id, nombre: x.activa ? x.nombre : `${x.nombre} (sin acceso)` }));
  const datosDe = (c: { nombre: string; telefono: string; marca: string | null; expediente: string | null; email: string | null; estatus: string | null; observaciones: string | null; nota: string | null; vendedoraId: string; asignadoEl: Date }) => ({
    nombre: c.nombre, telefono: c.telefono, marca: c.marca ?? "", expediente: c.expediente ?? "", email: c.email ?? "", estatus: c.estatus ?? "",
    observaciones: c.observaciones ?? "", nota: c.nota ?? "", vendedoraId: c.vendedoraId, dia: diaMx(c.asignadoEl),
  });
  const resumen = vendedoras
    .filter((x) => x.activa || asignados.some((a) => a.vendedoraId === x.id) || llamadas.some((l) => l.vendedoraId === x.id))
    .filter((x) => !filtro || x.id === filtro)
    .map((x) => {
      const todos = llamadas.filter((l) => l.vendedoraId === x.id);
      const ll = todos.filter((l) => l.canal !== "WHATSAPP");
      const wa = todos.filter((l) => l.canal === "WHATSAPP");
      const asig = asignados.filter((a) => a.vendedoraId === x.id);
      const llamados = new Set(todos.map((l) => l.leadId)).size;
      const m = metricas(todos);
      return {
        contestadas: m.contestadas, interesados: m.interesados, noInteresados: m.noInteresados, cotizacionesClientes: m.cotizaciones,
        id: x.id, nombre: x.nombre, activa: x.activa, asignados: asig.length, llamadas: ll.length, llamados,
        contestaron: ll.filter((l) => l.contesto).length, noContesto: ll.filter((l) => !l.contesto).length,
        whats: wa.length, respondieron: wa.filter((l) => l.contesto).length,
        cotizaciones: todos.filter((l) => l.cotizacion).length, volver: todos.filter((l) => l.volverLlamar).length,
        vendidos: todos.filter((l) => l.resultado === "VENDIDO").length, noInteresa: todos.filter((l) => l.resultado === "NO_INTERESA").length,
        ultima: todos[0]?.fecha ?? null,
      };
    });
  const reg = (r: { id: string; fecha: Date; canal: string; resultado: string; comentario: string | null; cotizacion: boolean; interes: string | null; volverLlamar: Date | null; editado: Date | null }, encabezado?: string): RegistroVista => ({
    id: r.id, fecha: r.fecha.toISOString(), canal: r.canal, resultado: r.resultado, comentario: r.comentario, cotizacion: r.cotizacion, interes: r.interes,
    volverLlamar: r.volverLlamar?.toISOString() ?? null, editado: r.editado?.toISOString() ?? null, encabezado,
  });
  const mDia = metricas(llamadas);
  const total = (k: keyof (typeof resumen)[number]) => resumen.reduce((a, r) => a + (typeof r[k] === "number" ? (r[k] as number) : 0), 0);
  const cumplido = (r: (typeof recordatoriosDia)[number]) => (r.lead.llamadas[0]?.fecha ?? new Date(0)) > r.fecha;
  const url = (p: Record<string, string | undefined>) => `/llamadas?${new URLSearchParams(Object.entries({ dia, v: filtro, ...p }).filter(([, v]) => v) as [string, string][])}`;
  const diaTxt = new Date(`${dia}T12:00:00-06:00`).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });

  return (
    <>
      <Encabezado titulo="Panel Vendedoras" subtitulo={`Reporte de llamadas del ${diaTxt}${dia === hoy ? " · se actualiza solo" : ""}. Las vendedoras entran en /vendedoras/login con su nombre y contraseña.`}>
        <form className="flex flex-wrap items-center gap-2">
          <input type="date" name="dia" defaultValue={dia} max={hoy} className="input min-h-10 w-auto" aria-label="Día del reporte" />
          <select name="v" defaultValue={filtro ?? ""} className="input min-h-10 w-auto" aria-label="Vendedora">
            <option value="">Todas</option>
            {vendedoras.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
          </select>
          <button className="btn min-h-10">Ver</button>
        </form>
        <a href="/vendedoras/login" target="_blank" rel="noreferrer" className="btn min-h-10">Abrir Panel Vendedoras ↗</a>
      </Encabezado>
      {dia === hoy && <ActualizarSolo />}

      {/* Lo que importa del día: llamadas hechas, contestadas, cotizaciones, interesados y no interesados */}
      <div className="mb-2 grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          { t: "Llamadas hechas", n: mDia.llamadas },
          { t: "Contestadas", n: mDia.contestadas },
          { t: "Cotizaciones enviadas", n: mDia.cotizaciones },
          { t: "Interesados", n: mDia.interesados },
          { t: "No interesados", n: mDia.noInteresados },
        ].map((x) => (
          <div key={x.t} className="card px-4 py-3">
            <p className="rotulo">{x.t}</p>
            <p className="cifra mt-1 text-2xl font-semibold">{x.n}</p>
          </div>
        ))}
      </div>
      <p className="mb-6 px-1 text-xs text-neutral-500">
        Contestadas: por llamada o WhatsApp. Interesados: contestó interesado, compró o recibió cotización estando interesado (la cotización «solo para dar seguimiento» no cuenta como interesado).
        {" "}También: {total("asignados")} contactos asignados · {mDia.whats} WhatsApp enviados · {total("volver")} por volver a contactar · {total("vendidos")} vendidos.
      </p>

      {/* Por vendedora */}
      <section className="card mb-6 overflow-x-auto">
        <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">Por vendedora</h2>
        {resumen.length === 0 ? <Vacio>Aún no hay vendedoras. Dales acceso abajo.</Vacio> : (
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b border-linea"><tr><th className="th">Vendedora</th><th className="th">Avance</th><th className="th text-right">Llamadas hechas</th><th className="th text-right">Contestadas</th><th className="th text-right">Cotizaciones</th><th className="th text-right">Interesados</th><th className="th text-right">No interesados</th><th className="th text-right">WhatsApp</th><th className="th text-right">Vendidos</th><th className="th">Último registro</th></tr></thead>
            <tbody className="divide-y divide-black/5">
              {resumen.map((r) => {
                const meta = Math.max(r.asignados, CONTACTOS_POR_DIA);
                const pct = Math.min(100, Math.round((r.llamados / meta) * 100));
                return (
                  <tr key={r.id}>
                    <td className="td"><Link href={url({ v: r.id })} className="font-medium hover:underline">{r.nombre}</Link>{!r.activa && <span className="ml-1 text-[11px] text-neutral-400">(sin acceso)</span>}</td>
                    <td className="td min-w-[180px]">
                      <p className="cifra text-xs text-neutral-600">{r.llamados} de {r.asignados || CONTACTOS_POR_DIA} contactos · {pct}%</p>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/[0.06]"><div className={`h-full rounded-full ${pct >= 100 ? "bg-marca" : pct >= 50 ? "bg-amber-400" : "bg-red-400"}`} style={{ width: `${pct}%` }} /></div>
                    </td>
                    <td className="td cifra text-right font-semibold">{r.llamadas}</td>
                    <td className="td cifra text-right">{r.contestadas}</td>
                    <td className="td cifra text-right">{r.cotizacionesClientes}</td>
                    <td className="td cifra text-right text-sky-800">{r.interesados}</td>
                    <td className="td cifra text-right text-red-600">{r.noInteresados}</td>
                    <td className="td cifra text-right text-neutral-500">{r.whats}</td>
                    <td className="td cifra text-right text-marca-oscuro">{r.vendidos}</td>
                    <td className="td whitespace-nowrap text-xs text-neutral-500">{r.ultima ? hora(r.ultima) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        {/* Actividad en tiempo real */}
        <section className="card">
          <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">
            Llamadas y WhatsApp del día ({llamadas.length})
            <span className="ml-2 font-normal text-neutral-500">· puedes corregir o borrar cualquiera</span>
          </h2>
          <div className="max-h-[520px] overflow-y-auto text-sm">
            <RegistrosAdmin
              registros={llamadas.map((l) => reg(l, `${l.lead.nombre}${l.lead.marca ? ` (${l.lead.marca})` : ""} · ${nombreDe.get(l.vendedoraId) ?? ""}`))}
              vacio="Todavía no hay llamadas ni WhatsApp registrados este día."
            />
          </div>
        </section>

        <div className="space-y-6">
          {/* Recordatorios del día: ¿sí los hicieron? */}
          <section className="card">
            <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">
              Recordatorios de este día ({recordatoriosDia.length})
              {recordatoriosDia.length > 0 && <span className="ml-2 font-normal text-neutral-500">· {recordatoriosDia.filter(cumplido).length} hechos</span>}
            </h2>
            {recordatoriosDia.length === 0 ? <Vacio>No había llamadas agendadas para este día.</Vacio> : (
              <ul className="max-h-72 divide-y divide-black/5 overflow-y-auto">
                {recordatoriosDia.map((r) => {
                  const hecho = cumplido(r);
                  const atrasado = !hecho && r.volverLlamar! < ahora;
                  return (
                    <li key={r.id} className="flex flex-wrap items-center gap-x-2 px-4 py-2 text-sm">
                      <span className="cifra text-xs text-neutral-400">{hora(r.volverLlamar!)}</span>
                      <span className="font-medium">{r.lead.nombre}</span>
                      <span className="text-xs text-neutral-500">· {nombreDe.get(r.vendedoraId)}</span>
                      <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium ${hecho ? "bg-marca-claro text-marca-oscuro" : atrasado ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>
                        {hecho ? "Sí lo hizo" : atrasado ? "No lo ha hecho" : "Pendiente"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Próximos recordatorios */}
          <section className="card">
            <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">Próximas llamadas agendadas ({proximos.length})</h2>
            {proximos.length === 0 ? <Vacio>Sin llamadas agendadas a futuro.</Vacio> : (
              <ul className="max-h-72 divide-y divide-black/5 overflow-y-auto">
                {proximos.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center gap-x-2 px-4 py-2 text-sm">
                    <span className="text-xs text-neutral-500">{fmtMx(l.volverLlamar!)}</span>
                    <span className="font-medium">{l.nombre}</span>
                    <span className="text-xs text-neutral-500">· {l.vendedora.nombre}</span>
                    <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-medium ${RESULTADOS[l.estado]?.cls ?? ""}`}>{RESULTADOS[l.estado]?.txt ?? "Por llamar"}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Asignados sin llamar */}
      <section className="card mb-6">
        <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">Asignados este día y todavía sin llamar ({sinLlamar.length})</h2>
        {sinLlamar.length === 0 ? <Vacio>Todos los contactos asignados ya se llamaron.</Vacio> : (
          <ul className="max-h-80 divide-y divide-black/5 overflow-y-auto">
            {sinLlamar.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-2 px-4 py-2 text-sm">
                <span className="font-medium">{l.nombre}</span>
                <span className="text-xs text-neutral-500">{l.telefono} · {l.vendedora.nombre}</span>
                <span className="ml-auto flex items-center">
                  <EditarContacto id={l.id} vendedoras={listaVendedoras} datos={datosDe(l)} />
                  <QuitarContacto id={l.id} nombre={l.nombre} llamadas={l.intentos} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Rendimiento 30 días */}
      <section className="card mb-6 overflow-x-auto">
        <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">Rendimiento · últimos 30 días <span className="font-normal text-neutral-500">(para ver quién vende más y por qué)</span></h2>
        {rendimiento.length === 0 ? <Vacio>Sin actividad en los últimos 30 días.</Vacio> : (
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b border-linea"><tr><th className="th">Vendedora</th><th className="th text-right">Asignados</th><th className="th text-right">Llamadas</th><th className="th text-right">% contestan</th><th className="th text-right">WhatsApp</th><th className="th text-right">% responden WA</th><th className="th text-right">Cotizaciones</th><th className="th text-right">Interesados</th><th className="th text-right">Vendidos</th><th className="th text-right">% cierre</th><th className="th text-right">No les interesa</th></tr></thead>
            <tbody className="divide-y divide-black/5">
              {rendimiento.map((r) => (
                <tr key={r.id}>
                  <td className="td font-medium"><Link href={url({ v: r.id })} className="hover:underline">{r.nombre}</Link></td>
                  <td className="td cifra text-right">{r.asignados}</td>
                  <td className="td cifra text-right font-semibold">{r.llamadas}</td>
                  <td className="td cifra text-right">{r.pctContesta}%</td>
                  <td className="td cifra text-right">{r.whats}</td>
                  <td className="td cifra text-right">{r.pctWhats}%</td>
                  <td className="td cifra text-right">{r.cotizaciones}</td>
                  <td className="td cifra text-right text-sky-800">{r.interesados}</td>
                  <td className="td cifra text-right text-marca-oscuro">{r.vendidos}{r.ventasWhats > 0 && <span className="ml-1 text-[11px] text-emerald-700">({r.ventasWhats} por WA)</span>}</td>
                  <td className={`td cifra text-right font-semibold ${r.pctCierre >= 20 ? "text-marca-oscuro" : r.pctCierre >= 10 ? "text-amber-700" : "text-red-600"}`}>{r.pctCierre}%</td>
                  <td className="td cifra text-right text-neutral-500">{r.noInteresa}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="border-t border-linea px-4 py-2 text-[11px] text-neutral-400">% cierre = vendidos entre los que contestaron (por llamada o WhatsApp).</p>
      </section>

      {/* Por qué no compran */}
      <section className="card mb-6">
        <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">¿Por qué no compran? · últimos 30 días ({noInteresa.length})</h2>
        {noInteresa.length === 0 ? <Vacio>Nadie ha dicho que no le interesa en los últimos 30 días.</Vacio> : (
          <ul className="max-h-80 divide-y divide-black/5 overflow-y-auto">
            {noInteresa.map((l) => (
              <li key={l.id} className="px-4 py-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="font-medium">{l.lead.nombre}</span>
                  {l.lead.marca && <span className="rounded bg-black/[0.05] px-1.5 text-[11px] text-neutral-700">{l.lead.marca}</span>}
                  <span className="text-xs text-neutral-500">· {nombreDe.get(l.vendedoraId)} · {fmtMx(l.fecha)}</span>
                </div>
                <p className="mt-0.5 text-xs text-neutral-700">{l.comentario ? `“${l.comentario}”` : <span className="text-neutral-400">Sin comentario de la vendedora</span>}</p>
                {l.lead.observaciones && <p className="text-[11px] text-neutral-500">Observaciones: {l.lead.observaciones}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Contactos con su seguimiento */}
      <section className="card mb-6 overflow-x-auto">
        <h2 className="border-b border-linea px-4 py-3 text-sm font-semibold">
          {filtro ? `Contactos de ${nombreDe.get(filtro)}` : "Contactos más recientes (todas)"} ({contactos.length})
          {!filtro && !sp.q && <span className="ml-2 font-normal text-neutral-500">· elige una vendedora arriba para ver todos los suyos</span>}
        </h2>
        <form className="flex flex-wrap gap-2 border-b border-linea px-4 py-2.5" role="search">
          <input type="hidden" name="dia" value={dia} />
          {filtro && <input type="hidden" name="v" value={filtro} />}
          <input name="q" defaultValue={sp.q} placeholder="Buscar cliente, teléfono, marca, expediente…" aria-label="Buscar contactos" className="input min-h-9 max-w-sm py-1.5" />
          <button className="btn min-h-9">Buscar</button>
          {sp.q && <Link href={url({ q: undefined })} className="btn min-h-9">Quitar búsqueda</Link>}
        </form>
        {contactos.length === 0 ? <Vacio>Sin contactos.</Vacio> : (
          <SeleccionContactos bloques={bloques}>
          <div className="max-h-[560px] overflow-y-auto">
            <table className="w-full min-w-[1000px] text-xs">
              <thead className="sticky top-0 border-b border-linea bg-white"><tr><th className="th"><span className="sr-only">Seleccionar</span></th><th className="th">Cliente</th><th className="th">Marca / exp.</th><th className="th">Estatus (Excel)</th><th className="th">Resultado</th><th className="th">Lo que dijo</th><th className="th">Observaciones</th><th className="th">Volver a contactar</th>{!filtro && <th className="th">Vendedora</th>}<th className="th"><span className="sr-only">Acciones</span></th></tr></thead>
              <tbody className="divide-y divide-black/5">
                {contactos.map((c) => {
                  const e = estadoLead(c.estado);
                  return (
                    <tr key={c.id}>
                      <td className="td"><CasillaContacto id={c.id} nombre={c.nombre} /></td>
                      <td className="td"><p className="font-medium">{c.nombre}</p><p className="text-neutral-500">{c.telefono}</p></td>
                      <td className="td">{c.marca ?? "—"}{c.expediente && <p className="text-neutral-500">Exp. {c.expediente}</p>}</td>
                      <td className="td text-neutral-600">{c.estatus ?? "—"}</td>
                      <td className="td">
                        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${e.cls}`}>{txtResultado(c.estado, c.canal)}</span>
                        {c.contestoPor && <p className="mt-1"><ChipCanal canal={c.contestoPor} prefijo={c.contestoPor === "WHATSAPP" ? "Respondió por " : "Contestó por "} /></p>}
                        {!c.contestoPor && c.canal === "WHATSAPP" && <p className="mt-0.5 text-emerald-700">WhatsApp sin respuesta</p>}
                        {c.cotizacion && c.estado !== "COTIZACION" && <p className="mt-0.5 text-violet-700">Con cotización</p>}
                        <p className="mt-0.5 text-neutral-400">{c.llamadas.filter((x) => x.canal !== "WHATSAPP").length} llamadas · {c.llamadas.filter((x) => x.canal === "WHATSAPP").length} WhatsApp</p>
                      </td>
                      <td className="td max-w-[220px] text-neutral-700">{c.comentario ?? "—"}</td>
                      <td className="td max-w-[220px] text-neutral-700">{c.observaciones ?? "—"}</td>
                      <td className={`td whitespace-nowrap ${c.volverLlamar && c.volverLlamar < ahora ? "font-medium text-red-600" : "text-neutral-600"}`}>{c.volverLlamar ? fmtMx(c.volverLlamar) : "—"}</td>
                      {!filtro && <td className="td text-neutral-600">{c.vendedora.nombre}</td>}
                      <td className="td whitespace-nowrap text-right">
                        <RegistrosContacto nombre={c.nombre} registros={c.llamadas.map((r) => reg(r))} />
                        <EditarContacto id={c.id} vendedoras={listaVendedoras} datos={datosDe(c)} />
                        <QuitarContacto id={c.id} nombre={c.nombre} llamadas={c.intentos} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </SeleccionContactos>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <AsignarContactos vendedoras={vendedoras.filter((x) => x.activa).map((x) => ({ id: x.id, nombre: x.nombre }))} hoy={hoy} />
        <Cargas cargas={cargas.map((c) => ({ id: c.id, vendedora: nombreDe.get(c.vendedoraId) ?? "", dia: diaMx(c.dia).split("-").reverse().join("/"), subida: fmtMx(c.creado), origen: c.origen, autor: c.autor, cuantos: c.cuantos, quedan: c._count.leads }))} />
        <Accesos vendedoras={vendedoras.map((x) => ({ id: x.id, nombre: x.nombre, activa: x.activa, contactos: x._count.leads, nombreVentas: x.nombreVentas }))} />
      </div>
    </>
  );
}
