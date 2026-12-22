// src/features/diagrama-editor/ai-assistant/useAIPrompt.ts
/**
 * Hook para interactuar con la IA (prompts de voz/texto).
 *
 * Flujo:
 * 1. Envía el prompt al backend (`iaApi.enviarPrompt`) junto con el
 *    contexto de clases existentes (para que la IA reutilice el modelo).
 * 2. Recibe la respuesta con las acciones propuestas (aún NO aplicadas).
 *    El backend (con LLM configurado) puede proponer un DIAGRAMA COMPLETO:
 *    - CREAR_CLASE_COMPLETA: clase con atributos y operaciones anidados.
 *    - CREAR_RELACION: relación entre dos clases (por nombre).
 *    También mantiene soporte de las acciones concretas clásicas
 *    (CREAR_CLASE, AGREGAR_ATRIBUTO).
 * 3. El usuario confirma → se aplican localmente al store + se marca la
 *    interacción como aplicada en el backend.
 */

import { useCallback, useRef, useState } from 'react';

import { iaApi } from '@/api';
import { useDiagramaStore, toast } from '@/store';
import type {
  AccionIAPropuesta,
  CanalIA,
  RespuestaIA,
} from '@/api/iaApi';
import type {
  AtributoUMLCreate,
  OperacionUMLCreate,
  TipoRelacion,
} from '@/types';

const TIPOS_RELACION: TipoRelacion[] = [
  'ASOCIACION',
  'AGREGACION',
  'COMPOSICION',
  'DEPENDENCIA',
  'GENERALIZACION',
  'REALIZACION',
];

function _tipoRelacion(valor: unknown): TipoRelacion {
  const t = String(valor ?? 'ASOCIACION').toUpperCase();
  return (TIPOS_RELACION as string[]).includes(t)
    ? (t as TipoRelacion)
    : 'ASOCIACION';
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  texto: string;
  acciones?: AccionIAPropuesta[];
  interaccionId?: number;
  aplicada?: boolean;
}

interface UseAIPromptReturn {
  mensajes: ChatMessage[];
  enviando: boolean;
  enviarPrompt: (texto: string, canal?: CanalIA) => Promise<void>;
  aplicarAcciones: (mensajeId: string) => Promise<void>;
  limpiarChat: () => void;
}

export function useAIPrompt(
  proyectoId: number | null,
  diagramaId: number | null
): UseAIPromptReturn {
  const [mensajes, setMensajes] = useState<ChatMessage[]>([]);
  const [enviando, setEnviando] = useState(false);

  // Aplicadores locales (desde el store del diagrama)
  const crearClase = useDiagramaStore((s) => s.crearClase);
  const agregarAtributo = useDiagramaStore((s) => s.agregarAtributo);
  const crearRelacion = useDiagramaStore((s) => s.crearRelacion);
  const clases = useDiagramaStore((s) => s.clases);

  // Lista fresca de clases (para las relaciones tras crear clases nuevas)
  const clasesRef = useRef(clases);
  clasesRef.current = clases;

  // ------------------------------------------------------------------
  // Enviar prompt
  // ------------------------------------------------------------------
  const enviarPrompt = useCallback(
    async (texto: string, canal: CanalIA = 'TEXTO') => {
      if (!proyectoId || !texto.trim()) return;

      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        texto: texto.trim(),
      };
      setMensajes((prev) => [...prev, userMsg]);
      setEnviando(true);

      try {
        const respuesta: RespuestaIA = await iaApi.enviarPrompt(proyectoId, {
          texto_prompt: texto.trim(),
          canal,
          id_diagrama: diagramaId,
          // Contexto para que la IA conozca el modelo actual
          contexto: {
            clases_existentes: clasesRef.current.map((c) => c.nombre),
          },
        });

        const assistantMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          texto: respuesta.texto_respuesta,
          acciones: respuesta.acciones_propuestas,
        };
        setMensajes((prev) => [...prev, assistantMsg]);

        // Si la respuesta no propone acciones, no hay nada que confirmar
        if (respuesta.acciones_propuestas.length === 0) {
          toast.info('La IA no propuso acciones concretas');
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : 'Error al contactar la IA'
        );
        // Mensaje de error del asistente
        setMensajes((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            texto: 'No pude procesar tu solicitud. Intentá de nuevo.',
          },
        ]);
      } finally {
        setEnviando(false);
      }
    },
    [proyectoId, diagramaId]
  );

  // ------------------------------------------------------------------
  // Aplicar acciones al diagrama local
  // ------------------------------------------------------------------
  const aplicarAcciones = useCallback(
    async (mensajeId: string) => {
      const mensaje = mensajes.find((m) => m.id === mensajeId);
      if (!mensaje || !mensaje.acciones || mensaje.aplicada) return;

      let aplicadas = 0;
      let fallidas = 0;
      for (const accion of mensaje.acciones) {
        try {
          await aplicarAccionLocal(accion, {
            crearClase,
            agregarAtributo,
            crearRelacion,
            // Leer SIEMPRE el estado fresco del store (no el snapshot del
            // render), porque las acciones previas del loop crean clases
            // que las relaciones posteriores necesitan encontrar.
            getClases: () => useDiagramaStore.getState().clases,
          });
          aplicadas++;
        } catch (err) {
          fallidas++;
          // No interrumpir el resto de acciones por una falla puntual
          console.warn('[IA] acción no aplicada:', accion.tipo, err);
        }
      }

      if (aplicadas > 0) {
        setMensajes((prev) =>
          prev.map((m) =>
            m.id === mensajeId ? { ...m, aplicada: true } : m
          )
        );
        const detalle =
          fallidas > 0 ? ` (${fallidas} no aplicada${fallidas > 1 ? 's' : ''})` : '';
        toast.success(
          `${aplicadas} acción${aplicadas > 1 ? 'es' : ''} aplicada${
            aplicadas > 1 ? 's' : ''
          }${detalle}`
        );
      } else if (fallidas > 0) {
        toast.error('No se pudo aplicar ninguna acción');
      }
    },
    [mensajes, crearClase, agregarAtributo, crearRelacion]
  );

  // ------------------------------------------------------------------
  // Limpiar chat
  // ------------------------------------------------------------------
  const limpiarChat = useCallback(() => setMensajes([]), []);

  return {
    mensajes,
    enviando,
    enviarPrompt,
    aplicarAcciones,
    limpiarChat,
  };
}

// ======================================================================
// Aplicación local de una acción propuesta
// ======================================================================
interface AplicadoresLocales {
  crearClase: (payload: {
    nombre: string;
    es_abstracta?: boolean;
    estereotipo?: string | null;
    pos_x?: number;
    pos_y?: number;
    atributos?: AtributoUMLCreate[];
    operaciones?: OperacionUMLCreate[];
  }) => Promise<{ id: number; nombre: string }>;
  agregarAtributo: (
    claseId: number,
    payload: { nombre: string; tipo_dato: string }
  ) => Promise<unknown>;
  crearRelacion: (payload: {
    id_clase_origen: number;
    id_clase_destino: number;
    tipo_relacion: TipoRelacion;
    multiplicidad_origen?: string | null;
    multiplicidad_destino?: string | null;
    nombre_asociacion?: string | null;
    rol_origen?: string | null;
    rol_destino?: string | null;
    clase_asociacion_id?: number | null;
  }) => Promise<unknown>;
  getClases: () => Array<{ id: number; nombre: string }>;
}

interface AtributoIA {
  nombre: string;
  tipo_dato?: string;
  visibilidad?: string;
  es_estatico?: boolean;
  valor_defecto?: string | null;
}

interface OperacionIA {
  nombre: string;
  tipo_retorno?: string;
  visibilidad?: string;
  es_estatico?: boolean;
  parametros?: Array<{ nombre: string; tipo_dato?: string }>;
}

function _clasePorNombre(
  nombre: string,
  clases: Array<{ id: number; nombre: string }>
): { id: number; nombre: string } | undefined {
  const clave = nombre.trim().toLowerCase().replace(/[\s_]+/g, '');
  return clases.find(
    (c) => c.nombre.toLowerCase().replace(/[\s_]+/g, '') === clave
  );
}

async function aplicarAccionLocal(
  accion: AccionIAPropuesta,
  ap: AplicadoresLocales
): Promise<void> {
  const tipo = accion.tipo.toUpperCase();
  const payload = accion.payload ?? {};

  // --- CREAR_CLASE_COMPLETA (clase con atributos y operaciones) ---
  if (tipo === 'CREAR_CLASE_COMPLETA') {
    const nombre = String(payload.nombre ?? '').trim();
    if (!nombre) throw new Error('Acción sin nombre de clase');

    // Si ya existe una clase con ese nombre, no duplicarla
    if (_clasePorNombre(nombre, ap.getClases())) return;

    const atributos: AtributoUMLCreate[] = (
      (payload.atributos as AtributoIA[] | undefined) ?? []
    ).map((a, i) => ({
      nombre: String(a.nombre ?? '').trim(),
      tipo_dato: String(a.tipo_dato ?? 'String'),
      visibilidad: (['+', '-', '#', '~'].includes(a.visibilidad ?? '')
        ? a.visibilidad
        : '-') as AtributoUMLCreate['visibilidad'],
      es_estatico: Boolean(a.es_estatico),
      valor_defecto: a.valor_defecto ?? null,
      orden: i,
    }));

    const operaciones: OperacionUMLCreate[] = (
      (payload.operaciones as OperacionIA[] | undefined) ?? []
    ).map((o, i) => ({
      nombre: String(o.nombre ?? '').trim(),
      tipo_retorno: String(o.tipo_retorno ?? 'void'),
      visibilidad: (['+', '-', '#', '~'].includes(o.visibilidad ?? '')
        ? o.visibilidad
        : '+') as OperacionUMLCreate['visibilidad'],
      es_estatico: Boolean(o.es_estatico),
      orden: i,
      parametros: ((o.parametros ?? []) as Array<{
        nombre: string;
        tipo_dato?: string;
      }>)
        .filter((p) => String(p.nombre ?? '').trim())
        .map((p, j) => ({
          nombre: String(p.nombre).trim(),
          tipo_dato: String(p.tipo_dato ?? 'String'),
          orden: j,
        })),
    }));

    await ap.crearClase({
      nombre,
      es_abstracta: Boolean(payload.es_abstracta),
      estereotipo: (payload.estereotipo as string | null) ?? null,
      pos_x: Number(payload.pos_x ?? 0) || 200 + Math.random() * 300,
      pos_y: Number(payload.pos_y ?? 0) || 150 + Math.random() * 200,
      atributos,
      operaciones,
    });
    return;
  }

  // --- CREAR_CLASE (solo nombre, acción concreta clásica) ---
  if (tipo === 'CREAR_CLASE') {
    const nombre = String(payload.nombre ?? '').trim();
    if (!nombre) throw new Error('Acción sin nombre de clase');
    if (_clasePorNombre(nombre, ap.getClases())) return; // ya existe
    await ap.crearClase({
      nombre,
      pos_x: 200 + Math.random() * 300,
      pos_y: 150 + Math.random() * 200,
    });
    return;
  }

  // --- CREAR_RELACION (entre clases existentes, por nombre) ---
  if (tipo === 'CREAR_RELACION') {
    const origenNombre = String(payload.origen ?? '').trim();
    const destinoNombre = String(payload.destino ?? '').trim();
    if (!origenNombre || !destinoNombre) {
      throw new Error('Relación sin origen o destino');
    }
    const origen = _clasePorNombre(origenNombre, ap.getClases());
    const destino = _clasePorNombre(destinoNombre, ap.getClases());
    if (!origen) throw new Error(`No se encontró la clase "${origenNombre}"`);
    if (!destino) throw new Error(`No se encontró la clase "${destinoNombre}"`);
    if (origen.id === destino.id) return; // evitar self-loop

    // Clase de asociación (tabla intermedia M:N) por nombre → id
    const claseAsocNombre = String(payload.clase_asociacion ?? '').trim();
    let claseAsociacionId: number | null = null;
    if (claseAsocNombre) {
      const ac = _clasePorNombre(claseAsocNombre, ap.getClases());
      claseAsociacionId = ac?.id ?? null;
      if (claseAsociacionId === origen.id || claseAsociacionId === destino.id) {
        claseAsociacionId = null;
      }
    }

    await ap.crearRelacion({
      id_clase_origen: origen.id,
      id_clase_destino: destino.id,
      tipo_relacion: _tipoRelacion(payload.tipo),
      multiplicidad_origen: (payload.multiplicidad_origen as string) ?? null,
      multiplicidad_destino: (payload.multiplicidad_destino as string) ?? null,
      nombre_asociacion: (payload.nombre_asociacion as string) ?? null,
      rol_origen: (payload.rol_origen as string) ?? null,
      rol_destino: (payload.rol_destino as string) ?? null,
      clase_asociacion_id: claseAsociacionId,
    });
    return;
  }

  // --- AGREGAR_ATRIBUTO ---
  if (tipo === 'AGREGAR_ATRIBUTO') {
    const claseNombre = String(payload.clase ?? '').trim();
    const atributoNombre = String(payload.atributo ?? '').trim();
    const tipoDato = String(payload.tipo_dato ?? 'String');
    if (!claseNombre || !atributoNombre) {
      throw new Error('Faltan datos para agregar el atributo');
    }
    const clase = _clasePorNombre(claseNombre, ap.getClases());
    if (!clase) {
      throw new Error(`No se encontró la clase "${claseNombre}"`);
    }
    await ap.agregarAtributo(clase.id, {
      nombre: atributoNombre,
      tipo_dato: tipoDato,
    });
    return;
  }

  // Tipos no soportados localmente todavía
  throw new Error(`Tipo de acción no soportado: ${accion.tipo}`);
}
