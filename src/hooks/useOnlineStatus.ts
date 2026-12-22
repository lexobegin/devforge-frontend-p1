// src/hooks/useOnlineStatus.ts
/**
 * Hook que expone el estado real de disponibilidad del backend y la
 * cantidad de cambios pendientes de sincronizar.
 *
 * IMPORTANTE: `navigator.onLine` solo indica si hay interfaz de red (WiFi,
 * cable...). Con el backend detenido (Ctrl+C) el navegador sigue reportando
 * "online", por eso antes:
 *   - nunca aparecía el badge "Offline",
 *   - el evento `online` nunca se disparaba al reiniciar el backend y la
 *     sincronización automática no ocurría.
 *
 * Ahora `online` = hay red Y el backend responde a GET /health.
 * El ping se repite cada PING_INTERVALO ms, así que cuando el backend
 * vuelve a levantarse el estado pasa a `true` de forma automática y los
 * efectos que reaccionan al cambio (ej. DiagramEditorPage) disparan la
 * sincronización de la cola offline.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { env } from '@/config/env';
import { syncQueue } from '@/offline/syncQueue';

// ----------------------------------------------------------------------
// Ping de salud al backend (GET /health es público, sin auth)
// ----------------------------------------------------------------------
const HEALTH_URL = env.apiBaseUrl.replace(/\/api\/v1\/?$/, '') + '/health';
const PING_INTERVALO_MS = 10_000;
const PING_TIMEOUT_MS = 4_000;

/** true si el backend responde (cualquier respuesta HTTP cuenta). */
async function backendResponde(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  try {
    const controlador = new AbortController();
    const temporizador = window.setTimeout(
      () => controlador.abort(),
      PING_TIMEOUT_MS
    );
    await fetch(HEALTH_URL, {
      signal: controlador.signal,
      cache: 'no-store',
    });
    window.clearTimeout(temporizador);
    return true; // hubo respuesta HTTP => el backend está vivo
  } catch {
    return false; // red caída, timeout o backend detenido
  }
}

interface UseOnlineStatusReturn {
  /** Hay red Y el backend responde. */
  online: boolean;
  /** Cambios pendientes en la cola offline (IndexedDB). */
  pendientes: number;
  /** Fuerza una verificación del contador de pendientes. */
  refrescarPendientes: () => Promise<void>;
}

export function useOnlineStatus(): UseOnlineStatusReturn {
  const [backendOk, setBackendOk] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendientes, setPendientes] = useState<number>(0);
  const montado = useRef(true);

  // ------------------------------------------------------------------
  // Ping periódico al backend (detecta caídas y recuperación)
  // ------------------------------------------------------------------
  useEffect(() => {
    montado.current = true;
    let cancelado = false;

    const verificar = async () => {
      const ok = await backendResponde();
      if (!cancelado) setBackendOk(ok);
    };

    void verificar();
    const intervalo = window.setInterval(() => {
      void verificar();
    }, PING_INTERVALO_MS);

    const onOnline = () => void verificar();
    const onOffline = () => setBackendOk(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelado = true;
      montado.current = false;
      window.clearInterval(intervalo);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // ------------------------------------------------------------------
  // Contador de pendientes (refresco periódico)
  // ------------------------------------------------------------------
  const refrescarPendientes = useCallback(async () => {
    try {
      const n = await syncQueue.contarPendientes();
      setPendientes(n);
    } catch {
      // Ignorar errores de IndexedDB
    }
  }, []);

  useEffect(() => {
    void refrescarPendientes();

    // Polling cada 5 segundos para mantener el badge actualizado
    const interval = window.setInterval(() => {
      void refrescarPendientes();
    }, 5000);

    return () => window.clearInterval(interval);
  }, [refrescarPendientes]);

  const online =
    (typeof navigator !== 'undefined' ? navigator.onLine : true) && backendOk;

  return { online, pendientes, refrescarPendientes };
}

export default useOnlineStatus;
