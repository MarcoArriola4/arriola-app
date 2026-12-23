/** La sesión del panel del administrador lleva `id` de usuario. La de una vendedora (firmada con la misma llave) lleva `vid`: nunca vale aquí. */
export const esSesionPanel = (p: Record<string, unknown>) => typeof p.id === "string" && !!p.id && p.vid === undefined && p.tipo !== "vendedora";
