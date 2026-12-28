// Apartados del panel de cada vendedora: cuáles dejó abiertos o cerrados (se guarda en su navegador).
export const COOKIE_APARTADOS = "panel_apartados"; // no empieza con el prefijo de las sesiones
export const claveApartado = (titulo: string) => titulo.normalize("NFD").replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
