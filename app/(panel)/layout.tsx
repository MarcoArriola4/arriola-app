import Link from "next/link";
import { BadgeDollarSign, UserPlus } from "lucide-react";
import { requerirSesion } from "@/lib/auth";
import { db } from "@/lib/db";
import { salir } from "../login/actions";
import { Nav } from "@/components/nav";
import { Buscador } from "@/components/buscador";
import { Impulso } from "@/components/impulso";
import { AvisoRecordatorios } from "@/components/aviso-recordatorios";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const sesion = await requerirSesion();
  const esAdmin = sesion.rol === "ADMIN";
  const permisos = [...sesion.permisos];
  // Recordatorios del bloc de notas de este usuario que ya tocan
  const recordatorios = await db.recordatorio.count({ where: { usuarioId: sesion.id, hecho: false, recordarEn: { lte: new Date() } } });
  // Numerito de Notificaciones: oficios en curso que llegaron después de la última vez que este usuario abrió Notificaciones
  const vistas = (await db.usuario.findUnique({ where: { id: sesion.id }, select: { notifVistasHasta: true } }))?.notifVistasHasta;
  const urgentes = await db.notificacion.count({
    // Los de contestaciones ya vendidas no cuentan: ya se sabe de ellos
    where: { estado: { in: ["RECIBIDA", "AVISADO", "EN_TRABAJO", "PAGAR_SISTEMA"] }, servicio: { is: null }, creado: { gt: vistas ?? new Date(Date.now() - 30 * 864e5) } },
  });

  // Ventas que reportaron las vendedoras y esperan aprobación (solo el administrador las ve)
  const ventasPorAprobar = esAdmin
    ? await db.ventaVendedora.findMany({ where: { estado: "PENDIENTE" }, select: { clienteNombre: true, vendedora: { select: { nombre: true } } }, orderBy: { creado: "asc" } })
    : [];

  return (
    <div className="min-h-screen md:flex">
      <Nav ventasPorAprobar={ventasPorAprobar.length} urgentes={urgentes} esAdmin={esAdmin} permisos={permisos} recordatorios={recordatorios} nombre={sesion.nombre} salir={salir} />
      <div className="min-w-0 flex-1">
        <header className="sticky top-16 z-30 flex items-center gap-3 border-b border-linea bg-fondo/85 px-4 py-3 backdrop-blur-md print:hidden md:top-0 md:px-8">
          <Buscador />
          {sesion.permisos.has("altas") && (
            <Link href="/admin/alta" className="btn-primario ml-auto min-h-10 shrink-0" aria-label="Nuevo cliente o servicio"><UserPlus size={16} aria-hidden /> <span className="hidden sm:inline">Nuevo cliente / servicio</span></Link>
          )}
        </header>
        {ventasPorAprobar.length > 0 && (
          <Link href="/ventas-vendedoras" className="flex flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 print:hidden md:px-8">
            <BadgeDollarSign size={17} className="shrink-0 text-amber-600" aria-hidden />
            <span>
              {ventasPorAprobar.length === 1
                ? <><b>{ventasPorAprobar[0].vendedora.nombre}</b> reportó una venta a <b>{ventasPorAprobar[0].clienteNombre}</b>.</>
                : <><b>{ventasPorAprobar.length} ventas</b> de las vendedoras esperan tu aprobación.</>}
            </span>
            <span className="ml-auto font-semibold underline">Revisar y aprobar</span>
          </Link>
        )}
        <main className="animate-aparecer mx-auto w-full max-w-[1500px] px-4 py-6 md:px-8 md:py-8 print:p-0">{children}</main>
        <AvisoRecordatorios />
        <Impulso />
      </div>
    </div>
  );
}
