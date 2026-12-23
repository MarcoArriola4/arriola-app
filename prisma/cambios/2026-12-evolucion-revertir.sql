-- Revierte 2026-12-evolucion.sql: quita solo lo que ese cambio agregó. Lo que ya existía no se toca.
-- OJO: lo guardado en las tablas y columnas nuevas (papelera, no contratadas, vigencias…) se pierde al revertir: respaldar antes.
-- Para regresar la app a la versión anterior NO hace falta correr esto: la versión anterior ignora lo agregado.
ALTER TABLE "Lead" DROP CONSTRAINT IF EXISTS "Lead_cargaId_fkey";
DROP INDEX IF EXISTS "Lead_cargaId_idx";
ALTER TABLE "Lead" DROP COLUMN IF EXISTS "cargaId";
DROP TABLE IF EXISTS "HistorialNoContratada", "MarcaNoContratada", "CargaContactos", "RevisionMarca", "Papelera";
ALTER TABLE "Expediente" DROP COLUMN IF EXISTS "estatusImpi", DROP COLUMN IF EXISTS "estatusImpiEl", DROP COLUMN IF EXISTS "estatusImpiVisto", DROP COLUMN IF EXISTS "fechaVigencia", DROP COLUMN IF EXISTS "marcanetIntento";
ALTER TABLE "Servicio" DROP COLUMN IF EXISTS "cierreManual", DROP COLUMN IF EXISTS "cierreMotivo", DROP COLUMN IF EXISTS "cierrePor", DROP COLUMN IF EXISTS "confirmadoImpi", DROP COLUMN IF EXISTS "evidenciaImpi", DROP COLUMN IF EXISTS "presentadoEl", DROP COLUMN IF EXISTS "presentadoPor";
ALTER TABLE "Configuracion" DROP COLUMN IF EXISTS "diasSeguimientoVendedoras", DROP COLUMN IF EXISTS "solicitudPendientes", DROP COLUMN IF EXISTS "ultimaRevisionPendientes";
