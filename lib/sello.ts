/** Campos que acompañan a un cambio de estatus de trabajo: quién y cuándo lo dio por presentado (o se limpia si se regresa). */
export const sello = (estadoTrabajo: string | null, autor: string, previo?: { estadoTrabajo: string | null }) =>
  estadoTrabajo === "HECHO" ? (previo?.estadoTrabajo === "HECHO" ? {} : { presentadoEl: new Date(), presentadoPor: autor }) : { presentadoEl: null, presentadoPor: null, confirmadoImpi: null, evidenciaImpi: null, cierreManual: null, cierreMotivo: null, cierrePor: null };
