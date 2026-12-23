"use client";
import { useEffect, useState } from "react";

/**
 * Tras un clic o un envío, provoca un cambio de estado cada segundo durante 10 s. No dibuja nada.
 * En pantallas grandes, React puede dejar detenido el refresco que llega al guardar hasta que haya otro cambio de estado:
 * esto lo retoma solo, también en las pantallas que no usan `useAccion`.
 */
export function Impulso() {
  const [, setN] = useState(0);
  useEffect(() => {
    let quedan = 0;
    let reloj: ReturnType<typeof setInterval> | null = null;
    const parar = () => { if (reloj) clearInterval(reloj); reloj = null; };
    const empezar = () => {
      quedan = 10;
      reloj ??= setInterval(() => { setN((n) => n + 1); if (--quedan <= 0) parar(); }, 1000);
    };
    const eventos = ["click", "submit", "change"] as const;
    eventos.forEach((e) => document.addEventListener(e, empezar, true));
    return () => { parar(); eventos.forEach((e) => document.removeEventListener(e, empezar, true)); };
  }, []);
  return null;
}
