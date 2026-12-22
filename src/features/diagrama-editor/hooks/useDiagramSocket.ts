// src/features/diagrama-editor/hooks/useDiagramSocket.ts
/**
 * Hook que conecta el WebSocket de colaboración al `diagramaStore` y al
 * `colaboracionStore`.
 *
 * - Abre la conexión al montar y REGISTRA el emisor global del bus de
 *   eventos (`diagramEventBus`), de modo que el `diagramaStore` puede
 *   notificar sus mutaciones a los demás colaboradores en tiempo real.
 * - Aplica cambios remotos al store (clases, atributos, operaciones,
 *   relaciones, interfaces y posiciones en vivo durante el drag).
 * - Actualiza la lista de conectados y sus cursores.
 * - Cierra la conexión al desmontar.
 *
 * El servidor NO persiste cambios por WS: solo retransmite. La persistencia
 * real la hace el cliente con las llamadas REST habituales; el WS notifica
 * a los demás colaboradores.
 */

import { useCallback, useEffect, useRef } from 'react';

import { useAuthStore, useColaboracionStore, useDiagramaStore } from '@/store';
import {
  createSocketClient,
  registrarEmisorDiagrama,
  type SocketClient,
  type WSMessage,
} from '@/websocket';

// ======================================================================
// Tipos
// ======================================================================
interface UseDiagramSocketOptions {
  diagramaId: number | null;
  /** Si es false, el hook no abre la conexión (ej. modo LECTOR sin cambios). */
  enabled?: boolean;
}

interface UseDiagramSocketReturn {
  /** Emitir al servidor que el cursor cambió. Se llama con throttle. */
  emitCursor: (x: number, y: number) => void;
  /** Emitir la selección actual. */
  emitSelection: (tipo: string, id: number) => void;
  /** Emitir un cambio del diagrama (creación, modificación, borrado). */
  emitDiagramEvent: (type: string, payload: Record<string, unknown>) => void;
}

// ======================================================================
// Hook
// ======================================================================
export function useDiagramSocket({
  diagramaId,
  enabled = true,
}: UseDiagramSocketOptions): UseDiagramSocketReturn {
  const clientRef = useRef<SocketClient | null>(null);

  // --- Stores ---
  const usuario = useAuthStore((s) => s.usuario);

  const setConnected = useColaboracionStore((s) => s.setConnected);
  const setConectados = useColaboracionStore((s) => s.setConectados);
  const agregarColaborador = useColaboracionStore((s) => s.agregarColaborador);
  const quitarColaborador = useColaboracionStore((s) => s.quitarColaborador);
  const actualizarCursorRemoto = useColaboracionStore(
    (s) => s.actualizarCursor
  );
  const actualizarSeleccionRemota = useColaboracionStore(
    (s) => s.actualizarSeleccion
  );
  const limpiarColaboracion = useColaboracionStore((s) => s.limpiar);
  const setMiUsuarioId = useColaboracionStore((s) => s.setMiUsuarioId);

  // Acciones del diagramaStore para aplicar cambios remotos
  const aplicarClaseRemota = useDiagramaStore((s) => s.aplicarClaseRemota);
  const aplicarClaseEliminada = useDiagramaStore((s) => s.aplicarClaseEliminada);
  const moverClaseRemota = useDiagramaStore((s) => s.moverClaseRemota);
  const aplicarAtributoRemota = useDiagramaStore((s) => s.aplicarAtributoRemota);
  const aplicarAtributoEliminada = useDiagramaStore(
    (s) => s.aplicarAtributoEliminada
  );
  const aplicarOperacionRemota = useDiagramaStore(
    (s) => s.aplicarOperacionRemota
  );
  const aplicarOperacionEliminada = useDiagramaStore(
    (s) => s.aplicarOperacionEliminada
  );
  const aplicarRelacionRemota = useDiagramaStore((s) => s.aplicarRelacionRemota);
  const aplicarRelacionEliminada = useDiagramaStore(
    (s) => s.aplicarRelacionEliminada
  );
  const aplicarInterfazRemota = useDiagramaStore((s) => s.aplicarInterfazRemota);
  const aplicarInterfazEliminada = useDiagramaStore(
    (s) => s.aplicarInterfazEliminada
  );

  // ------------------------------------------------------------------
  // Manejo de mensajes entrantes
  // ------------------------------------------------------------------
  const handleMessage = useCallback(
    (message: WSMessage) => {
      const payload = message.payload ?? {};
      const sender = message.sender;

      // Ignorar mensajes propios (por robustez: el backend ya excluye al emisor)
      if (sender && usuario && sender.id === usuario.id) return;

      switch (message.type) {
        // ---------- Presencia ----------
        case 'join':
          if (sender) {
            agregarColaborador({ id: sender.id, nombre: sender.nombre });
          }
          break;

        case 'leave':
          if (sender) {
            quitarColaborador(sender.id);
          }
          break;

        case 'cursor_moved':
          if (sender && typeof payload.x === 'number' && typeof payload.y === 'number') {
            actualizarCursorRemoto(sender.id, {
              x: payload.x as number,
              y: payload.y as number,
            });
          }
          break;

        case 'selection_changed':
          if (
            sender &&
            typeof payload.tipo === 'string' &&
            typeof payload.id === 'number'
          ) {
            actualizarSeleccionRemota(sender.id, {
              tipo: payload.tipo as string,
              id: payload.id as number,
            });
          }
          break;

        case 'sync_snapshot':
          if (Array.isArray(payload.conectados)) {
            setConectados(
              payload.conectados as Array<{ id: number; nombre: string }>
            );
          }
          break;

        // ---------- Cambios en clases ----------
        case 'class_created':
        case 'class_updated':
          aplicarClaseRemota(payload as never);
          break;

        case 'class_deleted': {
          const claseId = (payload.id ?? payload.id_clase) as number | undefined;
          if (typeof claseId === 'number') aplicarClaseEliminada(claseId);
          break;
        }

        // Posición en vivo (drag del otro colaborador)
        case 'class_moved': {
          const claseId = payload.id as number | undefined;
          if (
            typeof claseId === 'number' &&
            typeof payload.pos_x === 'number' &&
            typeof payload.pos_y === 'number'
          ) {
            moverClaseRemota(
              claseId,
              payload.pos_x as number,
              payload.pos_y as number
            );
          }
          break;
        }

        // ---------- Cambios en atributos ----------
        case 'attribute_created':
        case 'attribute_updated': {
          const claseId = (payload.clase_id ?? payload.id_clase) as
            | number
            | undefined;
          const atributo = payload.atributo as
            | { id: number; [k: string]: unknown }
            | undefined;
          if (typeof claseId === 'number' && atributo?.id) {
            aplicarAtributoRemota(claseId, atributo as never);
          }
          break;
        }

        case 'attribute_deleted': {
          const claseId = (payload.clase_id ?? payload.id_clase) as
            | number
            | undefined;
          const atributoId = (payload.id ?? payload.id_atributo) as
            | number
            | undefined;
          if (typeof claseId === 'number' && typeof atributoId === 'number') {
            aplicarAtributoEliminada(claseId, atributoId);
          }
          break;
        }

        // ---------- Cambios en operaciones ----------
        case 'operation_created':
        case 'operation_updated': {
          const claseId = (payload.clase_id ?? payload.id_clase) as
            | number
            | undefined;
          const operacion = payload.operacion as
            | { id: number; [k: string]: unknown }
            | undefined;
          if (typeof claseId === 'number' && operacion?.id) {
            aplicarOperacionRemota(claseId, operacion as never);
          }
          break;
        }

        case 'operation_deleted': {
          const claseId = (payload.clase_id ?? payload.id_clase) as
            | number
            | undefined;
          const operacionId = (payload.id ?? payload.id_operacion) as
            | number
            | undefined;
          if (typeof claseId === 'number' && typeof operacionId === 'number') {
            aplicarOperacionEliminada(claseId, operacionId);
          }
          break;
        }

        // ---------- Cambios en relaciones ----------
        case 'relation_created':
        case 'relation_updated':
          aplicarRelacionRemota(payload as never);
          break;

        case 'relation_deleted': {
          const relId = (payload.id ?? payload.id_relacion) as number | undefined;
          if (typeof relId === 'number') aplicarRelacionEliminada(relId);
          break;
        }

        // ---------- Cambios en interfaces ----------
        case 'interface_created':
        case 'interface_updated':
          aplicarInterfazRemota(payload as never);
          break;

        case 'interface_deleted': {
          const ifId = (payload.id ?? payload.id_interfaz) as number | undefined;
          if (typeof ifId === 'number') aplicarInterfazEliminada(ifId);
          break;
        }

        // ---------- Eventos no manejados ----------
        default:
          break;
      }
    },
    [
      usuario,
      agregarColaborador,
      quitarColaborador,
      actualizarCursorRemoto,
      actualizarSeleccionRemota,
      setConectados,
      aplicarClaseRemota,
      aplicarClaseEliminada,
      moverClaseRemota,
      aplicarAtributoRemota,
      aplicarAtributoEliminada,
      aplicarOperacionRemota,
      aplicarOperacionEliminada,
      aplicarRelacionRemota,
      aplicarRelacionEliminada,
      aplicarInterfazRemota,
      aplicarInterfazEliminada,
    ]
  );

  // ------------------------------------------------------------------
  // Conexión al montar
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!diagramaId || !enabled || !usuario) return;

    setMiUsuarioId(usuario.id);

    const client = createSocketClient(diagramaId, {
      onOpen: () => {
        setConnected(true);
      },
      onClose: () => {
        setConnected(false);
      },
      onMessage: handleMessage,
      onStatusChange: (status) => {
        setConnected(status === 'connected');
      },
    });

    client.connect();
    clientRef.current = client;

    // Registrar el emisor global: a partir de aquí, las mutaciones del
    // diagramaStore (crearClase, agregarAtributo, crearRelacion, etc.)
    // se propagan por WS a los demás colaboradores en tiempo real.
    registrarEmisorDiagrama((type, payload) => {
      client.sendDiagramEvent(type, payload);
    });

    return () => {
      registrarEmisorDiagrama(null);
      client.close();
      clientRef.current = null;
      limpiarColaboracion();
      setMiUsuarioId(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagramaId, enabled, usuario?.id]);

  // ------------------------------------------------------------------
  // Emisores (con throttle para el cursor)
  // ------------------------------------------------------------------
  const lastCursorSent = useRef(0);

  const emitCursor = useCallback((x: number, y: number) => {
    const now = Date.now();
    // Throttle: máx 20 emisiones por segundo (50ms)
    if (now - lastCursorSent.current < 50) return;
    lastCursorSent.current = now;
    clientRef.current?.sendCursor(x, y);
  }, []);

  const emitSelection = useCallback((tipo: string, id: number) => {
    clientRef.current?.sendSelection(tipo, id);
  }, []);

  const emitDiagramEvent = useCallback(
    (type: string, payload: Record<string, unknown>) => {
      clientRef.current?.sendDiagramEvent(type, payload);
    },
    []
  );

  return {
    emitCursor,
    emitSelection,
    emitDiagramEvent,
  };
}

export default useDiagramSocket;
