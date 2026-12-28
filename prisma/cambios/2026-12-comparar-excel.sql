-- Solo agrega dos tablas nuevas: lo que falta según el Excel de pagos (por aprobar o cancelar) y las veces que se subió.
-- Revertir: DROP TABLE "RevisionExcel"; DROP TABLE "CargaExcel";  (no hace falta para regresar a la versión anterior)
CREATE TABLE IF NOT EXISTS "RevisionExcel" (
    "id" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "fila" INTEGER NOT NULL,
    "cliente" TEXT NOT NULL,
    "denominacion" TEXT NOT NULL,
    "datos" TEXT NOT NULL,
    "aviso" TEXT,
    "expedienteId" TEXT,
    "servicioId" TEXT,
    "creado" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revisadoEl" TIMESTAMP(3),
    "revisadoPor" TEXT,
    CONSTRAINT "RevisionExcel_pkey" PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS "CargaExcel" (
    "id" TEXT NOT NULL,
    "archivo" TEXT NOT NULL,
    "autor" TEXT,
    "resumen" TEXT NOT NULL,
    "creado" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CargaExcel_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "RevisionExcel_clave_key" ON "RevisionExcel"("clave");
CREATE INDEX IF NOT EXISTS "RevisionExcel_estado_tipo_idx" ON "RevisionExcel"("estado", "tipo");
