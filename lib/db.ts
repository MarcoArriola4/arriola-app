import { PrismaClient } from "@prisma/client";

// Toda la app trabaja con la hora de la Ciudad de México (el servidor de Vercel y GitHub están en UTC).
// Las fechas sin hora (plazos, notificaciones) se guardan a medianoche UTC y se muestran con timeZone UTC.
process.env.TZ = "America/Mexico_City";


const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// Las vistas previas de Vercel reciben las mismas variables que producción (también la base real). Aquí se les cierra el paso:
// solo abren la base de pruebas que se ponga en PRUEBAS_DATABASE_URL; sin ella no se conectan a ninguna.
const deVistaPrevia = process.env.VERCEL_ENV === "preview";
const opciones = deVistaPrevia ? { datasourceUrl: process.env.PRUEBAS_DATABASE_URL || "postgresql://sin-base@127.0.0.1:1/vista-previa" } : undefined;

export const db = globalForPrisma.prisma ?? new PrismaClient(opciones);

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
