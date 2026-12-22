// src/websocket/diagramEventBus.ts
/**
 * Bus de eventos del diagrama (puente store ↔ WebSocket).
 *
 * El `diagramaStore` es el encargado de sincronizar con el backend tras
 * cada mutación (crear/actualizar/eliminar clases, atributos, operaciones,
 * relaciones e interfaces). Para que los demás colaboradores vean esos
 * cambios EN TIEMPO REAL, el store emite aquí los eventos y el hook
 * `useDiagramSocket` los envía por el WebSocket del diagrama activo.
 *
 * Así el store no depende de React ni del ciclo de vida del socket:
 * si no hay conexión, `emitir*` simplemente no hace nada.
 *
 * Las posiciones durante el drag (`class_moved`) van con throttle para no
 * inundar el canal: como mucho ~8 mensajes/segundo por clase.
 */

type EmisorEvento = (type: string, payload: Record<string, unknown>) => void;

let emisor: EmisorEvento | null = null;

/** Registra el emisor real (lo hace useDiagramSocket al montar). */
export function registrarEmisorDiagrama(fn: EmisorEvento | null): void {
  emisor = fn;
}

/** Emite un evento del diagrama si hay socket activo. Devuelve true si se envió. */
export function emitirCambioDiagrama(
  type: string,
  payload: Record<string, unknown>
): boolean {
  if (!emisor) return false;
  try {
    emisor(type, payload);
    return true;
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------------
// Posición en vivo (drag) con throttle por clase
// ----------------------------------------------------------------------
const INTERVALO_MOVED_MS = 120;
const ultimaEmision: Record<number, number> = {};
const pendientes: Record<number, { x: number; y: number }> = {};
let timerMoved: number | null = null;

function _vaciarPendientes(): void {
  timerMoved = null;
  const entradas = Object.entries(pendientes);
  for (const [idStr, pos] of entradas) {
    emitirCambioDiagrama('class_moved', {
      id: Number(idStr),
      pos_x: pos.x,
      pos_y: pos.y,
    });
    delete pendientes[Number(idStr)];
  }
}

/**
 * Notifica la posición de una clase durante el drag (throttle ~120 ms).
 * El último valor siempre se envía (trailing edge) para que el otro
 * colaborador vea la posición final aunque el throttle lo retuve.
 */
export function emitirPosicionClase(
  id: number,
  x: number,
  y: number
): void {
  pendientes[id] = { x, y };

  const ahora = Date.now();
  const ultima = ultimaEmision[id] ?? 0;

  if (ahora - ultima >= INTERVALO_MOVED_MS) {
    ultimaEmision[id] = ahora;
    const pos = pendientes[id];
    delete pendientes[id];
    emitirCambioDiagrama('class_moved', {
      id,
      pos_x: pos.x,
      pos_y: pos.y,
    });
    return;
  }

  if (timerMoved === null) {
    timerMoved = window.setTimeout(
      _vaciarPendientes,
      INTERVALO_MOVED_MS
    );
  }
}
