import { NextResponse, type NextRequest } from "next/server";
import { jwtVerify } from "jose";
import { esSesionPanel } from "./lib/sesion";

export async function middleware(req: NextRequest) {
  const token = req.cookies.get("arriola_sesion")?.value;
  if (token) {
    try {
      const { payload } = await jwtVerify(token, new TextEncoder().encode(process.env.AUTH_SECRET));
      if (esSesionPanel(payload)) return NextResponse.next();
    } catch {}
  }
  return NextResponse.redirect(new URL("/login", req.url));
}

// /vendedoras: Panel Vendedoras, con su propio inicio de sesión (lib/vendedoras.ts)
export const config = {
  matcher: ["/((?!login|vendedoras|api/cron|api/tareas|_next|icon.png|logo.png|apple-icon.png|manifest.webmanifest|icono-).*)"],
};
