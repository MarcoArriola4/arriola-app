import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requerirAdmin } from "@/lib/auth";
import { ESTADOS_TRABAJO, claveVendedor, fmtFecha, mxn, nombrePropio } from "@/lib/catalogos";
import { SIN_NOMBRE, type DatosFila, type ResumenComparacion, type TipoDiferencia } from "@/lib/comparar-excel";
import { fmtMx } from "@/lib/vendedoras";
import { Encabezado, Vacio } from "@/components/ui";
import { Paginas, Pildoras, conFiltros } from "@/components/filtros";
import { ListaExcel, SubirExcel, type ItemExcel } from "./lista";

export const metadata = { title: "Comparar Excel de pagos" };
export const maxDuration = 60;
const POR_PAGINA = 50;
const n = (x: number) => x.toLocaleString("es-MX");
const VISTAS: [TipoDiferencia, string][] = [["MARCA", "Marcas que faltan"], ["SERVICIO", "Servicios que faltan"], ["PAGO", "Pagos distintos"], ["NUMERO", "Falta expediente"]];

export default async function CompararExcel({ searchParams }: { searchParams: Promise<{ ver?: string; q?: string; p?: string }> }) {
  await requerirAdmin();
  const sp = await searchParams;
  const ver = sp.ver ?? "", canceladas = ver === "CANCELADAS", pagina = Math.max(1, Number(sp.p) || 1), t = sp.q?.trim();
  const where: Prisma.RevisionExcelWhereInput = {
    estado: canceladas ? "CANCELADA" : "PENDIENTE", ...(ver && !canceladas && { tipo: ver }),
    ...(t && { OR: [{ cliente: { contains: t, mode: "insensitive" } }, { denominacion: { contains: t, mode: "insensitive" } }] }),
  };
  const [filas, total, conteo, carga, usados] = await Promise.all([
    db.revisionExcel.findMany({ where, orderBy: { fila: "desc" }, skip: (pagina - 1) * POR_PAGINA, take: POR_PAGINA }),
    db.revisionExcel.count({ where }),
    db.revisionExcel.groupBy({ by: ["estado", "tipo"], _count: true }),
    db.cargaExcel.findFirst({ orderBy: { creado: "desc" } }),
    db.servicio.groupBy({ by: ["vendedor"], where: { vendedor: { not: null } }, _count: true, orderBy: { _count: { vendedor: "desc" } } }),
  ]);
  const exps = new Map((await db.expediente.findMany({ where: { id: { in: filas.map((f) => f.expedienteId).filter((x): x is string => !!x) } }, select: { id: true, clienteId: true } })).map((e) => [e.id, e.clienteId]));
  // En «Pagos distintos» el cobro ya está en la app: se muestra quién lo vendió ahí
  const enApp = new Map((await db.servicio.findMany({ where: { id: { in: filas.map((f) => f.servicioId).filter((x): x is string => !!x) } }, select: { id: true, vendedor: true } })).map((s) => [s.id, s.vendedor]));
  const vendedores = [...new Map(usados.map((u) => [claveVendedor(u.vendedor!), nombrePropio(claveVendedor(u.vendedor!))])).values()];
  const cuantas = (estado: string, tipo?: string) => conteo.filter((c) => c.estado === estado && (!tipo || c.tipo === tipo)).reduce((a, c) => a + c._count, 0);
  const pendientes = cuantas("PENDIENTE");
  const url = conFiltros("/admin/excel", { ver: sp.ver, q: sp.q });
  const r = carga && (JSON.parse(carga.resumen) as ResumenComparacion);
  // (al navegador solo va lo que se muestra: ni accesos ni contraseñas)
  const items: ItemExcel[] = filas.map((f) => {
    const d = JSON.parse(f.datos) as DatosFila, c = f.expedienteId ? exps.get(f.expedienteId) : null;
    return {
      id: f.id, tipo: f.tipo as TipoDiferencia, fila: f.fila, cliente: f.cliente, marca: f.denominacion, sinMarca: f.denominacion === SIN_NOMBRE, numero: d.numero, servicio: d.servicio,
      fecha: d.fecha ? fmtFecha(new Date(`${d.fecha}T00:00:00Z`)) : null, costo: mxn.format(d.pagos.costo ?? 0), pagado: mxn.format(d.pagos.pagado), debe: (d.pagos.costo ?? 0) > d.pagos.pagado ? mxn.format((d.pagos.costo ?? 0) - d.pagos.pagado) : null,
      antes: d.antes ? { costo: mxn.format(d.antes.costo ?? 0), pagado: mxn.format(d.antes.pagado) } : null,
      vendio: (f.tipo === "PAGO" && !d.vendioEditado ? enApp.get(f.servicioId ?? "") : d.vendedor) ?? "",
      aviso: [f.aviso, f.tipo !== "PAGO" && !d.vendioEditado && d.columnasVenta?.includes(",") && "Tu Excel marca a más de una persona en esta venta: confirma quién vendió"].filter(Boolean).join(" · ") || null,
      extra: [d.banco, d.estadoTrabajo && (ESTADOS_TRABAJO[d.estadoTrabajo]?.txt ?? d.estadoTrabajo), d.avance].filter(Boolean).join(" · "),
      href: c ? `/clientes/${c}?marca=${f.expedienteId}` : null,
    };
  });
  return (
    <>
      <Link href="/admin" className="mb-3 inline-flex min-h-9 items-center gap-1 text-sm text-neutral-500 hover:text-black"><ChevronLeft size={15} /> Admin</Link>
      <Encabezado titulo="Comparar Excel de pagos" subtitulo="Sube tu Excel: aquí aparece lo que falta en la app. Nada cambia hasta que tú lo apruebas." />
      <section className="card mb-6 p-5">
        <SubirExcel pendientes={pendientes} />
        {carga && r && (
          <div className="mt-4 space-y-1 border-t border-black/5 pt-3 text-sm text-neutral-600">
            <p><b className="text-carbon">Última comparación:</b> {fmtMx(carga.creado)} · {carga.archivo}{carga.autor && ` · ${carga.autor}`}</p>
            <p>{n(r.filas)} filas leídas · {n(r.iguales)} ya están en la app · {n(r.porRevisar)} por revisar{r.canceladas > 0 && ` · ${n(r.canceladas)} que ya habías cancelado`}{r.eliminadas > 0 && ` · ${n(r.eliminadas)} de marcas que eliminaste en la app`}</p>
            {r.appConMas > 0 && <p className="text-xs">En {n(r.appConMas)} cobros la app tiene más pagado que el Excel: se dejaron como están en la app.</p>}
            {r.sinLeer.length > 0 && <p className="text-xs text-amber-800">No se pudieron comparar estas filas del Excel (les falta el cliente, o no traen fecha ni costo): {r.sinLeer.slice(0, 40).join(", ")}{r.sinLeer.length > 40 && ` y ${r.sinLeer.length - 40} más`}.</p>}
          </div>
        )}
      </section>
      {conteo.length > 0 && (
        <>
          <Pildoras etiqueta="Qué falta" activa={ver} url={(id) => url({ ver: id || undefined, p: undefined })} opciones={[{ id: "", txt: "Por revisar", n: pendientes }, ...VISTAS.map(([id, txt]) => ({ id, txt, n: cuantas("PENDIENTE", id) })), { id: "CANCELADAS", txt: "Canceladas", n: cuantas("CANCELADA") }]} />
          <form className="my-4 flex flex-wrap gap-2" role="search">
            {ver && <input type="hidden" name="ver" value={ver} />}
            <input name="q" defaultValue={sp.q} placeholder="Buscar cliente o marca" aria-label="Buscar cliente o marca" className="input min-h-10 max-w-sm" /><button className="btn min-h-10">Buscar</button>
          </form>
        </>
      )}
      {items.length ? <ListaExcel key={`${ver}|${pagina}|${t ?? ""}`} items={items} canceladas={canceladas} vendedores={vendedores} /> : carga && <div className="card"><Vacio>{canceladas ? "No has cancelado nada." : t ? "Nada coincide con tu búsqueda." : "No hay nada por revisar aquí."}</Vacio></div>}
      <Paginas pagina={pagina} total={total} porPagina={POR_PAGINA} url={(p) => url({ p: String(p) })} />
    </>
  );
}
