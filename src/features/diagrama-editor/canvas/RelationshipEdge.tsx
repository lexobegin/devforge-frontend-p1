// src/features/diagrama-editor/canvas/RelationshipEdge.tsx
/**
 * Arista de relación UML para React Flow.
 *
 * Notación conforme a UML 2.5.1 (OMG, formal/2017-12-05):
 *   - ASOCIACION:     línea sólida (+ nombre y multiplicidades en los extremos)
 *   - AGREGACION:     línea sólida + ROMBO HUECO en el extremo del "todo" (origen)
 *   - COMPOSICION:    línea sólida + ROMBO RELLENO en el extremo del "todo" (origen)
 *   - DEPENDENCIA:    línea DISCONTINUA + flecha abierta hacia el destino
 *   - GENERALIZACION: línea sólida + triángulo HUECO hacia el destino (padre)
 *   - REALIZACION:    línea DISCONTINUA + triángulo hueco hacia la interfaz
 *   - Clase de asociación (tabla intermedia M:N, §11.5): línea DISCONTINUA
 *     desde la clase intermedia hasta el punto medio de la asociación.
 *
 * Encaminamiento:
 *   - Las aristas son LÍNEAS RECTAS (las figuras canónicas de la
 *     especificación usan segmentos rectos, no arcos/bezier).
 *   - El punto de anclaje se calcula dinámicamente sobre el BORDE de cada
 *     clase (intersección de la recta entre centros con el rectángulo), de
 *     modo que la línea siempre une las caras más cercanas de las dos
 *     clases, se muevan donde se muevan. Los "puntos" (handles) del nodo
 *     quedan invisibles: no se ancla a un punto fijo arriba/abajo.
 *
 * Los marcadores SVG se definen UNA sola vez en DiagramCanvas (componente
 * <UmlMarkerDefs />) para evitar ids duplicados entre aristas.
 */

import {
  BaseEdge,
  EdgeLabelRenderer,
  getStraightPath,
  useInternalNode,
  useReactFlow,
  useStore,
  type Edge,
  type EdgeProps,
  type InternalNode,
} from '@xyflow/react';

import type { TipoRelacion } from '@/types';

// ======================================================================
// Datos del edge
// ======================================================================
export interface RelationshipEdgeData extends Record<string, unknown> {
  id: number;
  tipo: TipoRelacion;
  multiplicidad_origen?: string | null;
  multiplicidad_destino?: string | null;
  nombre_asociacion?: string | null;
  rol_origen?: string | null;
  rol_destino?: string | null;
  /** Clase de asociación (tabla intermedia M:N) unida con línea discontinua. */
  clase_asociacion_id?: number | null;
}

export type RelationshipEdgeType = Edge<
  RelationshipEdgeData,
  'relationshipEdge'
>;

// ======================================================================
// Estilos por tipo (el rombo va en el ORIGEN; flechas apuntan al DESTINO)
// ======================================================================
interface EstiloRelacion {
  stroke: string;
  dash?: string;
  markerStart?: string; // marcador en el extremo origen
  markerEnd?: string; // marcador en el extremo destino
}

const TIPO_ESTILO: Record<TipoRelacion, EstiloRelacion> = {
  ASOCIACION: { stroke: '#94a3b8' },
  AGREGACION: { stroke: '#94a3b8', markerStart: 'url(#uml-aggregation)' },
  COMPOSICION: { stroke: '#94a3b8', markerStart: 'url(#uml-composition)' },
  DEPENDENCIA: {
    stroke: '#94a3b8',
    dash: '6,4',
    markerEnd: 'url(#uml-dependencia)',
  },
  GENERALIZACION: {
    stroke: '#94a3b8',
    markerEnd: 'url(#uml-generalizacion)',
  },
  REALIZACION: {
    stroke: '#94a3b8',
    dash: '6,4',
    markerEnd: 'url(#uml-generalizacion)',
  },
};

// ======================================================================
// Geometría: rectángulos y puntos de anclaje sobre el borde
// ======================================================================
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Punto {
  x: number;
  y: number;
}

/** Rectángulo absoluto de un nodo (posición en coordenadas del flujo). */
function _rectDeNodo(nodo: InternalNode | undefined): Rect | null {
  if (!nodo) return null;
  const pos = nodo.internals?.positionAbsolute;
  if (!pos) return null;
  const w = nodo.measured?.width ?? 220;
  const h = nodo.measured?.height ?? 90;
  return { x: pos.x, y: pos.y, w, h };
}

function _centro(r: Rect): Punto {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/**
 * Punto donde la recta centro→`hacia` sale del rectángulo (intersección
 * con el borde). Es el anclaje UML estándar: la línea toca la cara de la
 * clase que mira hacia la otra clase.
 */
function _puntoEnBorde(rect: Rect, hacia: Punto): Punto {
  const c = _centro(rect);
  let dx = hacia.x - c.x;
  let dy = hacia.y - c.y;
  if (dx === 0 && dy === 0) {
    dx = 1;
    dy = 0;
  }
  const escalaX = dx !== 0 ? rect.w / 2 / Math.abs(dx) : Infinity;
  const escalaY = dy !== 0 ? rect.h / 2 / Math.abs(dy) : Infinity;
  const escala = Math.min(escalaX, escalaY);
  return { x: c.x + dx * escala, y: c.y + dy * escala };
}

function _lerp(a: Punto, b: Punto, t: number): Punto {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

// ======================================================================
// Componente
// ======================================================================
export function RelationshipEdge({
  id,
  source,
  target,
  data,
  selected,
}: EdgeProps<RelationshipEdgeType>) {
  const { getZoom } = useReactFlow();

  const nodoOrigen = useInternalNode(source);
  const nodoDestino = useInternalNode(target);
  const claseAsocId = data?.clase_asociacion_id ?? null;
  const nodoClaseAsoc = useStore((s) =>
    claseAsocId ? s.nodeLookup.get(`clase-${claseAsocId}`) : undefined
  );

  const rectOrigen = _rectDeNodo(nodoOrigen);
  const rectDestino = _rectDeNodo(nodoDestino);
  if (!rectOrigen || !rectDestino) return null;

  // Anclajes: cada línea sale/entra por la cara más cercana de cada clase
  const centroOrigen = _centro(rectOrigen);
  const centroDestino = _centro(rectDestino);
  const pOrigen = _puntoEnBorde(rectOrigen, centroDestino);
  const pDestino = _puntoEnBorde(rectDestino, centroOrigen);

  // Línea RECTA (notación UML 2.5.1)
  const [edgePath, labelX, labelY] = getStraightPath({
    sourceX: pOrigen.x,
    sourceY: pOrigen.y,
    targetX: pDestino.x,
    targetY: pDestino.y,
  });

  const tipo = data?.tipo ?? 'ASOCIACION';
  const estilo = TIPO_ESTILO[tipo] ?? TIPO_ESTILO.ASOCIACION;

  // Escala visual de las etiquetas: a zoom bajo se mantienen legibles
  const escala = 1 / Math.max(getZoom(), 0.5);

  // Multiplicidades: 18% del recorrido desde cada extremo
  const multOrigen = _lerp(pOrigen, pDestino, 0.18);
  const multDestino = _lerp(pDestino, pOrigen, 0.18);

  // -------- Clase de asociación (línea discontinua al punto medio) --------
  const rectAsoc = _rectDeNodo(nodoClaseAsoc);
  const puntoAsoc =
    rectAsoc !== null ? _puntoEnBorde(rectAsoc, { x: labelX, y: labelY }) : null;
  const pathClaseAsoc =
    puntoAsoc !== null
      ? `M ${puntoAsoc.x},${puntoAsoc.y} L ${labelX},${labelY}`
      : null;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        style={{
          stroke: selected ? '#818cf8' : estilo.stroke,
          strokeWidth: selected ? 2 : 1.5,
          strokeDasharray: estilo.dash,
        }}
        markerStart={estilo.markerStart}
        markerEnd={estilo.markerEnd}
      />

      {/* Conector discontinuo de la clase de asociación (UML 2.5.1 §11.5):
          une la clase intermedia con el punto medio de la asociación. */}
      {pathClaseAsoc && (
        <path
          d={pathClaseAsoc}
          fill="none"
          stroke={selected ? '#818cf8' : '#64748b'}
          strokeWidth={1.5}
          strokeDasharray="5,4"
          className="react-flow__edge-path"
        />
      )}

      <EdgeLabelRenderer>
        {/* -------- Nombre de la asociación (centro) -------- */}
        {data?.nombre_asociacion && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap bg-surface-900 px-1.5 py-0.5 text-[10px] italic text-surface-200 ring-1 ring-surface-700"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px) scale(${escala})`,
            }}
          >
            {data.nombre_asociacion}
          </div>
        )}

        {/* -------- Etiqueta de texto para dependencia -------- */}
        {tipo === 'DEPENDENCIA' && !data?.nombre_asociacion && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap bg-surface-900 px-1.5 py-0.5 text-[10px] italic text-surface-300 ring-1 ring-surface-700"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px) scale(${escala})`,
            }}
          >
            «use»
          </div>
        )}

        {/* -------- Multiplicidad + rol ORIGEN -------- */}
        {(data?.multiplicidad_origen || data?.rol_origen) && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap bg-surface-900/95 px-1 text-[9px] font-medium text-surface-300"
            style={{
              transform: `translate(-50%, -50%) translate(${multOrigen.x}px,${multOrigen.y - 8}px) scale(${escala})`,
            }}
          >
            {data.rol_origen ? `${data.rol_origen} ` : ''}
            {data.multiplicidad_origen ?? ''}
          </div>
        )}

        {/* -------- Multiplicidad + rol DESTINO -------- */}
        {(data?.multiplicidad_destino || data?.rol_destino) && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap bg-surface-900/95 px-1 text-[9px] font-medium text-surface-300"
            style={{
              transform: `translate(-50%, -50%) translate(${multDestino.x}px,${multDestino.y - 8}px) scale(${escala})`,
            }}
          >
            {data.rol_destino ? `${data.rol_destino} ` : ''}
            {data.multiplicidad_destino ?? ''}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
}

export default RelationshipEdge;
