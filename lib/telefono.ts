/** Primer teléfono de un campo ("55 1234 5678 / 55…"), solo dígitos. */
export const digitosTel = (t: string | null | undefined) => t?.split(/[/,;]/)[0].replace(/\D/g, "") ?? "";
/** Enlace de WhatsApp (México si son 10 dígitos). Null si no hay un teléfono utilizable. */
export function enlaceWhats(t: string | null | undefined, mensaje?: string) {
  const d = digitosTel(t);
  if (d.length < 10) return null;
  return `https://wa.me/${d.length === 10 ? `52${d}` : d}${mensaje ? `?text=${encodeURIComponent(mensaje)}` : ""}`;
}
