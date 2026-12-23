// Quita los oficios de MARCanet que vienen de trámites distintos a "Solicitud de registro" y "Recurso de revisión".
import { db } from "../lib/db";
import { moverAPapelera } from "../lib/papelera";

async function main() {
  const fuera = await db.oficioImpi.findMany({
    where: { NOT: [{ tramite: { contains: "SOLICITUD DE REGISTRO", mode: "insensitive" } }, { tramite: { contains: "RECURSO DE REVISI", mode: "insensitive" } }] },
    select: { numero: true, descripcion: true, tramite: true },
  });
  const numeros = fuera.map((o) => o.numero);
  // Tarjetas creadas por MARCanet a partir de esos oficios (si nadie las movió en la app) se quitan; las del Excel solo se desligan
  const autor = "Limpieza de oficios de otros trámites";
  const r = await db.$transaction(async (tx) => {
    const tarjetas = await tx.notificacion.findMany({ where: { numeroOficio: { in: numeros }, fuente: "MARCANET", editadoEnApp: false }, select: { id: true } });
    const promos = await tx.promocionImpi.findMany({
      where: { tramite: { not: null }, NOT: [{ tramite: { contains: "SOLICITUD DE REGISTRO", mode: "insensitive" } }, { tramite: { contains: "RECURSO DE REVISI", mode: "insensitive" } }] },
      select: { id: true },
    });
    const oficios = await tx.oficioImpi.findMany({ where: { numero: { in: numeros } }, select: { id: true } });
    const raices = [{ modelo: "Notificacion" as const, ids: tarjetas.map((x) => x.id) }, { modelo: "PromocionImpi" as const, ids: promos.map((x) => x.id) }, { modelo: "OficioImpi" as const, ids: oficios.map((x) => x.id) }].filter((x) => x.ids.length);
    // Todo lo que se quita queda en la papelera
    if (raices.length) await moverAPapelera(tx, raices, { tipo: "OFICIO", titulo: "Oficios de otros trámites", autor });
    const desligadas = await tx.notificacion.updateMany({ where: { numeroOficio: { in: numeros } }, data: { numeroOficio: null, pendienteNotificar: false } });
    return { oficios: oficios.length, borradas: tarjetas.length, desligadas: desligadas.count, promos: promos.length };
  }, { timeout: 60000 });
  console.log({ oficiosQuitados: r.oficios, tarjetasBorradas: r.borradas, tarjetasDesligadas: r.desligadas, promocionesQuitadas: r.promos });
}

main().finally(() => db.$disconnect());
