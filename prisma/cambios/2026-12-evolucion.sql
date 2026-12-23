-- AlterTable
ALTER TABLE "public"."Expediente" ADD COLUMN     "estatusImpi" TEXT,
ADD COLUMN     "estatusImpiEl" TIMESTAMP(3),
ADD COLUMN     "estatusImpiVisto" TEXT,
ADD COLUMN     "fechaVigencia" TIMESTAMP(3),
ADD COLUMN     "marcanetIntento" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."Servicio" ADD COLUMN     "cierreManual" TIMESTAMP(3),
ADD COLUMN     "cierreMotivo" TEXT,
ADD COLUMN     "cierrePor" TEXT,
ADD COLUMN     "confirmadoImpi" TIMESTAMP(3),
ADD COLUMN     "evidenciaImpi" TEXT,
ADD COLUMN     "presentadoEl" TIMESTAMP(3),
ADD COLUMN     "presentadoPor" TEXT;

-- AlterTable
ALTER TABLE "public"."Configuracion" ADD COLUMN     "diasSeguimientoVendedoras" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN     "solicitudPendientes" TIMESTAMP(3),
ADD COLUMN     "ultimaRevisionPendientes" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."Lead" ADD COLUMN     "cargaId" TEXT;

-- CreateTable
CREATE TABLE "public"."CargaContactos" (
    "id" TEXT NOT NULL,
    "vendedoraId" TEXT NOT NULL,
    "dia" TIMESTAMP(3) NOT NULL,
    "cuantos" INTEGER NOT NULL,
    "origen" TEXT NOT NULL,
    "autor" TEXT,
    "creado" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CargaContactos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."RevisionMarca" (
    "id" TEXT NOT NULL,
    "syncId" TEXT,
    "expedienteId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL,
    "cambios" TEXT,
    "error" TEXT,

    CONSTRAINT "RevisionMarca_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."MarcaNoContratada" (
    "id" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "clienteId" TEXT NOT NULL,
    "expediente" TEXT,
    "denominacion" TEXT NOT NULL,
    "registro" TEXT,
    "clase" TEXT,
    "tipoSolicitud" TEXT,
    "titular" TEXT,
    "encontradaComo" TEXT,
    "estatus" TEXT NOT NULL,
    "tono" TEXT NOT NULL DEFAULT 'gris',
    "categoria" TEXT NOT NULL DEFAULT 'PROCESO',
    "detalle" TEXT,
    "ultimo" TEXT,
    "ultimoFecha" TIMESTAMP(3),
    "fechaPresentacion" TIMESTAMP(3),
    "fechaConcesion" TIMESTAMP(3),
    "fechaVigencia" TIMESTAMP(3),
    "consultadaEl" TIMESTAMP(3),
    "intentoEl" TIMESTAMP(3),
    "error" TEXT,
    "auditoriaId" TEXT,
    "revisar" TEXT,
    "posibleExpedienteId" TEXT,
    "seguimiento" TEXT NOT NULL DEFAULT 'NUEVA',
    "seguimientoEl" TIMESTAMP(3),
    "seguimientoPor" TEXT,
    "comentario" TEXT,
    "expedienteId" TEXT,
    "creado" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actualizado" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarcaNoContratada_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."HistorialNoContratada" (
    "id" TEXT NOT NULL,
    "marcaId" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "titulo" TEXT NOT NULL,
    "detalle" TEXT,
    "autor" TEXT,

    CONSTRAINT "HistorialNoContratada_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."Papelera" (
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "detalle" TEXT,
    "contenido" TEXT NOT NULL,
    "resumen" TEXT NOT NULL,
    "registros" INTEGER NOT NULL,
    "autor" TEXT,
    "creado" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Papelera_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CargaContactos_creado_idx" ON "public"."CargaContactos"("creado");

-- CreateIndex
CREATE INDEX "RevisionMarca_fecha_idx" ON "public"."RevisionMarca"("fecha");

-- CreateIndex
CREATE INDEX "RevisionMarca_syncId_idx" ON "public"."RevisionMarca"("syncId");

-- CreateIndex
CREATE INDEX "RevisionMarca_expedienteId_idx" ON "public"."RevisionMarca"("expedienteId");

-- CreateIndex
CREATE UNIQUE INDEX "MarcaNoContratada_clave_key" ON "public"."MarcaNoContratada"("clave");

-- CreateIndex
CREATE INDEX "MarcaNoContratada_clienteId_idx" ON "public"."MarcaNoContratada"("clienteId");

-- CreateIndex
CREATE INDEX "MarcaNoContratada_expediente_idx" ON "public"."MarcaNoContratada"("expediente");

-- CreateIndex
CREATE INDEX "MarcaNoContratada_seguimiento_idx" ON "public"."MarcaNoContratada"("seguimiento");

-- CreateIndex
CREATE INDEX "HistorialNoContratada_marcaId_fecha_idx" ON "public"."HistorialNoContratada"("marcaId", "fecha");

-- CreateIndex
CREATE INDEX "Papelera_creado_idx" ON "public"."Papelera"("creado");

-- CreateIndex
CREATE INDEX "Papelera_tipo_idx" ON "public"."Papelera"("tipo");

-- CreateIndex
CREATE INDEX "Lead_cargaId_idx" ON "public"."Lead"("cargaId");

-- AddForeignKey
ALTER TABLE "public"."Lead" ADD CONSTRAINT "Lead_cargaId_fkey" FOREIGN KEY ("cargaId") REFERENCES "public"."CargaContactos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CargaContactos" ADD CONSTRAINT "CargaContactos_vendedoraId_fkey" FOREIGN KEY ("vendedoraId") REFERENCES "public"."Vendedora"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."RevisionMarca" ADD CONSTRAINT "RevisionMarca_expedienteId_fkey" FOREIGN KEY ("expedienteId") REFERENCES "public"."Expediente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."MarcaNoContratada" ADD CONSTRAINT "MarcaNoContratada_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "public"."Cliente"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."HistorialNoContratada" ADD CONSTRAINT "HistorialNoContratada_marcaId_fkey" FOREIGN KEY ("marcaId") REFERENCES "public"."MarcaNoContratada"("id") ON DELETE CASCADE ON UPDATE CASCADE;

