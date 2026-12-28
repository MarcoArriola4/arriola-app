-- Solo agrega: cuándo ocultó la vendedora un contacto de su lista (null = visible).
-- Revertir: ALTER TABLE "Lead" DROP COLUMN "ocultoEl";  (no hace falta para regresar a la versión anterior)
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "ocultoEl" TIMESTAMP(3);
