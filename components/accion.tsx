"use client";
// Piezas comunes: botón que ejecuta una acción (con su aviso de "listo" o de error) y ventana emergente.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { Resultado } from "@/lib/vendedoras";

const SIN_CONEXION = "No hay conexión o tu sesión se cerró. Recarga la página.";

/** Pequeños cambios de estado tras una acción, para que React retome un refresco que se haya quedado detenido. */
export function useImpulso() {
  const [, setN] = useState(0);
  const relojes = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => relojes.current.forEach(clearTimeout), []);
  return () => { relojes.current = [60, 300, 1200].map((ms) => setTimeout(() => setN((n) => n + 1), ms)); };
}

/**
 * Ejecuta una acción del servidor y guarda su mensaje. La acción debe llamar a revalidatePath: su respuesta ya trae la pantalla al día.
 * En pantallas grandes esa respuesta llega en varios trozos y React puede dejar el refresco detenido hasta el siguiente cambio de estado
 * (la pantalla se quedaba vieja hasta el siguiente clic). `impulsar` provoca ese cambio poco después de guardar.
 */
export function useAccion() {
  const [pendiente, setPendiente] = useState(false);
  const [aviso, setAviso] = useState<{ ok: boolean; txt: string } | null>(null);
  const impulsar = useImpulso();
  const correr = <T,>(fn: () => Promise<Resultado<T>>, alListo?: (r: { datos?: T }) => void) => {
    void (async () => {
      setPendiente(true);
      setAviso(null);
      try {
        const r = await fn();
        if (!r.ok) return setAviso({ ok: false, txt: r.error });
        if (r.mensaje) setAviso({ ok: true, txt: r.mensaje });
        alListo?.(r);
      } catch { setAviso({ ok: false, txt: SIN_CONEXION }); } finally { setPendiente(false); impulsar(); }
    })();
  };
  return { pendiente, aviso, setAviso, correr };
}

export function Aviso({ aviso }: { aviso: { ok: boolean; txt: string } | null }) {
  if (!aviso) return null;
  return <span role={aviso.ok ? "status" : "alert"} className={`text-xs font-medium ${aviso.ok ? "text-marca-oscuro" : "text-red-600"}`}>{aviso.txt}</span>;
}

export function BotonAccion({ accion, confirmar, className = "btn", espera = "Un momento…", children }: { accion: () => Promise<Resultado<unknown>>; confirmar?: string; className?: string; espera?: string; children: React.ReactNode }) {
  const { pendiente, aviso, correr } = useAccion();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={pendiente} className={className} onClick={() => { if (!confirmar || confirm(confirmar)) correr(accion); }}>{pendiente ? espera : children}</button>
      <Aviso aviso={aviso} />
    </span>
  );
}

/** Ventana emergente: se cierra con Esc o tocando fuera, y deja el foco dentro. */
export function Dialogo({ titulo, cerrar, ancho = "max-w-md", children }: { titulo: string; cerrar: () => void; ancho?: string; children: React.ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  const alCerrar = useRef(cerrar);
  alCerrar.current = cerrar;
  useEffect(() => {
    const previo = document.activeElement as HTMLElement | null;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") alCerrar.current(); };
    document.addEventListener("keydown", esc);
    document.body.style.overflow = "hidden";
    if (!caja.current?.contains(document.activeElement)) caja.current?.focus();
    return () => { document.removeEventListener("keydown", esc); document.body.style.overflow = ""; previo?.focus?.(); };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/40 sm:items-start sm:px-4 sm:py-16" onClick={cerrar}>
      <div ref={caja} tabIndex={-1} role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()} className={`animate-aparecer max-h-[92dvh] w-full ${ancho} overflow-y-auto rounded-t-2xl bg-white p-5 text-left shadow-flotante outline-none sm:max-h-none sm:rounded-2xl`}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="font-titulo text-xl font-semibold">{titulo}</h2>
          <button type="button" onClick={cerrar} aria-label="Cerrar" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-neutral-400 hover:bg-neutral-100 hover:text-carbon"><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}
