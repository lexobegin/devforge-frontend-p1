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
 *   - REALIZACION:    línea DISCONTINUA + triángulo HUECO hacia el destino (interfaz)
 *
 * Los marcadores SVG se definen UNA sola vez en DiagramCanvas (componente
 * <UmlMarkerDefs />) para evitar ids duplicados entre aristas.
 */

import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useReactFlow,
  type EdgeProps,
  type Edge,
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
}

export type RelationshipEdgeType = Edge<RelationshipEdgeData, 'relationshipEdge'>;

// ======================================================================
// Estilos por tipo (el rombo va en el ORIGEN; flechas apuntan al DESTINO)
// ======================================================================
interface EstiloRelacion {
  stroke: string;
  dash?: string;
  markerStart?: string; // marcador en el extremo origen
  markerEnd?: string;   // marcador en el extremo destino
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
// Componente
// ======================================================================
export function RelationshipEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<RelationshipEdgeType>) {
  const { getZoom } = useReactFlow();
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const tipo = data?.tipo ?? 'ASOCIACION';
  const estilo = TIPO_ESTILO[tipo] ?? TIPO_ESTILO.ASOCIACION;

  // Escala visual de las etiquetas: a zoom bajo se mantienen legibles
  const escala = 1 / Math.max(getZoom(), 0.5);

  // Posiciones de las etiquetas de extremo: 18% del recorrido desde
  // cada extremo hacia el centro (ubicación estándar de multiplicidades).
  const multOrigenX = sourceX + (labelX - sourceX) * 0.18;
  const multOrigenY = sourceY + (labelY - sourceY) * 0.18;
  const multDestinoX = targetX + (labelX - targetX) * 0.18;
  const multDestinoY = targetY + (labelY - targetY) * 0.18;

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
              transform: `translate(-50%, -50%) translate(${multOrigenX}px,${multOrigenY - 8}px) scale(${escala})`,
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
              transform: `translate(-50%, -50%) translate(${multDestinoX}px,${multDestinoY - 8}px) scale(${escala})`,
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
