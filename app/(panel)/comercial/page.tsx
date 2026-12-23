import Link from "next/link";
import { db } from "@/lib/db";
import { requerirSesion } from "@/lib/auth";
import { SEGUIMIENTOS_DEUDA, mxn } from "@/lib/catalogos";
import { vencimientos } from "@/lib/consultas";
import { concesionesRecientes } from "@/lib/concesiones";
import { negativasImpugnables } from "@/lib/panel";
import { atraso, esCotizacion, esInteres } from "@/lib/seguimiento";
import { CERRADOS } from "@/lib/vendedoras";
import { FilaDeudor, type Deudor } from "@/components/seguimiento-deuda";
import { Encabezado, Vacio } from "@/components/ui";

export const metadata = { title: "Comercial" };

export default async function Comercial() {
  const sesion = await requerirSesion();
  const esAdmin = sesion.rol === "ADMIN";
  const verPagos = sesion.permisos.has("ver_pagos");
  const ahora = new Date();
  const mes = (n: number) => new Date(Date.UTC(ahora.getFullYear(), ahora.getMonth() + n, 1));
  const [delMes, anterior, deudas, porAprobar, leads, cfg, vence, titulos, negativas, nc] = await Promise.all([
    db.servicio.findMany({ where: { fechaContratacion: { gte: mes(0), lt: mes(1) } }, select: { costo: true, pagado: true } }),
    db.servicio.count({ where: { fechaContratacion: { gte: mes(-1), lt: mes(0) } } }),
    verPagos ? db.servicio.findMany({
      where: { costo: { gt: 0 }, estadoPago: { not: "PAGADO" }, fechaContratacion: { gte: mes(-12) } },
      select: { costo: true, pagado: true, expediente: { select: { clienteId: true, cliente: { select: { nombre: true, seguimiento: true, seguimientoNota: true, seguimientoFecha: true, seguimientoAutor: true } } } } },
    }) : [],
    esAdmin ? db.ventaVendedora.findMany({ where: { estado: "PENDIENTE" }, select: { id: true, clienteNombre: true, denominacion: true, pagado: true, debe: true, vendedora: { select: { nombre: true } } }, orderBy: { creado: "asc" } }) : [],
    esAdmin ? db.lead.findMany({ where: { estado: { notIn: CERRADOS } }, select: { estado: true, cotizacion: true, volverLlamar: true, ultimaLlamada: true, asignadoEl: true } }) : [],
    db.configuracion.findUnique({ where: { id: "main" }, select: { diasSeguimientoVendedoras: true } }),
    vencimientos({ desdeDias: -180, hastaDias: 180 }), concesionesRecientes(db), negativasImpugnables(), db.marcaNoContratada.count({ where: { expedienteId: null } }),
  ]);
  const vendido = delMes.reduce((a, s) => a + (s.costo ?? 0), 0);
  const cobrado = delMes.reduce((a, s) => a + s.pagado, 0);

  // Quién debe (últimos 12 meses). Los que dejaron de contestar o ya no quieren se apartan.
  const porCliente = new Map<string, Deudor>();
  for (const s of deudas) {
    const saldo = Math.max(0, (s.costo ?? 0) - s.pagado);
    if (!saldo) continue;
    const cl = s.expediente.cliente;
    const c = porCliente.get(s.expediente.clienteId) ?? { id: s.expediente.clienteId, nombre: cl.nombre, debe: 0, seguimiento: cl.seguimiento, nota: cl.seguimientoNota, fecha: cl.seguimientoFecha?.toISOString() ?? null, autor: cl.seguimientoAutor };
    c.debe += saldo;
    porCliente.set(c.id, c);
  }
  const activo = (d: Deudor) => !d.seguimiento || SEGUIMIENTOS_DEUDA[d.seguimiento]?.activo !== false;
  const todos = [...porCliente.values()];
  const deudores = todos.filter(activo).sort((a, b) => Number(b.seguimiento === "VA_A_PAGAR") - Number(a.seguimiento === "VA_A_PAGAR") || b.debe - a.debe);
  const apartados = todos.filter((d) => !activo(d)).sort((a, b) => b.debe - a.debe);
  const suma = (l: Deudor[]) => l.reduce((a, d) => a + d.debe, 0);
  const dias = cfg?.diasSeguimientoVendedoras ?? 3;
  const oportunidades = [
    { t: "Declaraciones de uso por vencer", n: vence.filter((v) => !v.contratada && v.tipo === "DDU").length, href: "/comercial/oportunidades?tipo=DDU" },
    { t: "Renovaciones por vencer", n: vence.filter((v) => !v.contratada && v.tipo === "RENOVACION").length, href: "/comercial/oportunidades?tipo=RENOVACION" },
    { t: "Títulos por ofrecer", n: titulos.filter((t) => !t.vendido).length, href: "/comercial/oportunidades?ver=titulos" },
    { t: "Negativas impugnables", n: negativas.length, href: "/comercial/oportunidades?ver=negativas" },
    { t: "Marcas no contratadas", n: nc, href: "/comercial/oportunidades?ver=no-contratadas" },
  ];
  const seguimiento = [
    { t: "Atrasados", n: leads.filter((l) => atraso(l, dias, ahora)).length, href: "/comercial/seguimiento", rojo: true },
    { t: "Interesados", n: leads.filter(esInteres).length, href: "/comercial/seguimiento?ver=interesados" },
    { t: "Cotizaciones sin respuesta", n: leads.filter(esCotizacion).length, href: "/comercial/seguimiento?ver=cotizaciones" },
  ];

  return (
    <>
      <Encabezado titulo="Comercial" subtitulo={`Ventas de ${mes(0).toLocaleDateString("es-MX", { month: "long", timeZone: "UTC" })}: ${delMes.length} (${anterior} el mes pasado)${verPagos ? ` · ${mxn.format(vendido)} vendido, ${mxn.format(cobrado)} cobrado` : ""}`}>
        <Link href="/contrataciones" className="btn min-h-10">Contrataciones</Link>
        {verPagos && <Link href="/pagos" className="btn min-h-10">Pagos</Link>}
      </Encabezado>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="space-y-8">
          {esAdmin && (
            <section>
              <Titulo href="/ventas-vendedoras" enlace="Revisar y aprobar">Ventas por aprobar</Titulo>
              <ul className="card divide-y divide-black/5">
                {porAprobar.length === 0 && <li className="px-4 py-6 text-center text-sm text-neutral-500">Ninguna venta espera tu aprobación.</li>}
                {porAprobar.map((v) => <li key={v.id}><Link href="/ventas-vendedoras" className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-neutral-50"><span className="min-w-0"><span className="block truncate font-medium">{v.clienteNombre}</span><span className="block truncate text-xs text-neutral-500">{[v.denominacion, `la reportó ${v.vendedora.nombre}`].filter(Boolean).join(" · ")}</span></span><span className="cifra shrink-0 font-semibold">{mxn.format(v.pagado + v.debe)}</span></Link></li>)}
              </ul>
            </section>
          )}
          {verPagos && (
            <section>
              <Titulo href="/pagos?estado=pendientes" enlace="Ver todos los cobros" nota={`${mxn.format(suma(deudores))} de ${deudores.length} clientes en los últimos 12 meses`}>Quién debe</Titulo>
              <ul className="card divide-y divide-black/5 overflow-hidden">
                {deudores.length === 0 && <li><Vacio>Ningún cliente activo debe.</Vacio></li>}
                {deudores.slice(0, 10).map((d) => <li key={d.id}><FilaDeudor d={d} /></li>)}
              </ul>
              {deudores.length > 10 && <Mas txt={`${deudores.length - 10} clientes más`}>{deudores.slice(10).map((d) => <li key={d.id}><FilaDeudor d={d} /></li>)}</Mas>}
              {apartados.length > 0 && <Mas txt={`Dejaron de contestar o ya no quieren: ${apartados.length} · ${mxn.format(suma(apartados))}`}>{apartados.map((d) => <li key={d.id}><FilaDeudor d={d} /></li>)}</Mas>}
            </section>
          )}
        </div>
        <div className="space-y-8">
          <section><Titulo href="/comercial/oportunidades" enlace="Abrir">Oportunidades</Titulo><Lista filas={oportunidades} /></section>
          {esAdmin && <section><Titulo href="/comercial/seguimiento" enlace="Abrir">Seguimiento de vendedoras</Titulo><Lista filas={seguimiento} /></section>}
        </div>
      </div>
    </>
  );
}

function Titulo({ children, nota, href, enlace }: { children: React.ReactNode; nota?: string; href: string; enlace: string }) {
  return <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4"><div><h2 className="text-lg font-semibold tracking-tight">{children}</h2>{nota && <p className="text-xs text-neutral-500">{nota}</p>}</div><Link href={href} className="text-sm font-medium text-neutral-600 hover:text-black">{enlace} →</Link></div>;
}
function Lista({ filas }: { filas: { t: string; n: number; href: string; rojo?: boolean }[] }) {
  return <ul className="card divide-y divide-black/5">{filas.map((f) => <li key={f.t}><Link href={f.href} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2.5 text-sm hover:bg-neutral-50"><span>{f.t}</span><span className={`cifra text-lg font-semibold ${!f.n ? "text-neutral-300" : f.rojo ? "text-red-600" : ""}`}>{f.n.toLocaleString("es-MX")}</span></Link></li>)}</ul>;
}
function Mas({ txt, children }: { txt: string; children: React.ReactNode }) {
  return <details className="group mt-2"><summary className="cursor-pointer list-none px-1 py-1 text-sm font-medium text-neutral-600 hover:text-black">{txt} <span className="group-open:hidden">↓</span><span className="hidden group-open:inline">↑</span></summary><ul className="card mt-2 divide-y divide-black/5 overflow-hidden">{children}</ul></details>;
}
