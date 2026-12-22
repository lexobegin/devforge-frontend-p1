// src/features/diagrama-editor/canvas/ClassNode.tsx
/**
 * Nodo de clase UML para React Flow.
 *
 * Notación conforme a UML 2.5.1 (OMG, formal/2017-12-05, §11.4.4):
 *   ┌───────────────────────────┐
 *   │ <<estereotipo>>           │
 *   │ NombreClase               │  (en cursiva si es_abstracta)
 *   ├───────────────────────────┤
 *   │ - atributo: Tipo          │  (subrayado si es_estatico)
 *   │ + otroAtributo: Tipo      │
 *   ├───────────────────────────┤
 *   │ + operacion(p: T): R      │
 *   └───────────────────────────┘
 *
 * - El rectángulo tiene esquinas RECTAS (sin bordes redondeados).
 * - Los tres compartimentos se dibujan siempre (los vacíos, con altura
 *   mínima), como en las herramientas UML convencionales.
 * - Se registra como tipo `classNode` en React Flow.
 */

import { Fragment } from 'react';
import { Handle, Position, type NodeProps, type Node } from '@xyflow/react';

import type { ClaseUML } from '@/types';

// ======================================================================
// Tipo de datos que viaja en el nodo
// ======================================================================
export interface ClassNodeData extends Record<string, unknown> {
  clase: ClaseUML;
  /** Colaborador que la tiene seleccionada, si aplica. */
  seleccionadaPor?: { color: string; nombre: string } | null;
}

export type ClassNodeType = Node<ClassNodeData, 'classNode'>;

// ======================================================================
// Símbolos de visibilidad (UML 2.5.1 §9.2.4: + - # ~)
// ======================================================================
const VIS_SIMBOLO: Record<string, string> = {
  '+': '+',
  '-': '-',
  '#': '#',
  '~': '~',
};

// ======================================================================
// Componente
// ======================================================================
export function ClassNode({ data, selected }: NodeProps<ClassNodeType>) {
  const { clase, seleccionadaPor } = data;
  const abstracta = clase.es_abstracta;

  return (
    <div
      className={[
        // UML 2.5.1: rectángulo con esquinas rectas (sin rounded-*)
        'min-w-[200px] max-w-[300px] border-2 bg-surface-900 text-surface-100 shadow-lg',
        selected
          ? 'border-brand-500 ring-2 ring-brand-500/30'
          : 'border-surface-600',
      ].join(' ')}
      style={
        seleccionadaPor
          ? { boxShadow: `0 0 0 2px ${seleccionadaPor.color}` }
          : undefined
      }
    >
      {/* Handles para relaciones — INVISIBLES y en los 4 lados.
          Cada lado acepta conexiones de salida (source) y entrada (target),
          y la arista (RelationshipEdge) calcula el punto de anclaje exacto
          sobre el borde de la clase (línea recta UML 2.5.1). */}
      {[Position.Top, Position.Bottom, Position.Left, Position.Right].map(
        (pos) => {
          const idLado = pos === Position.Top
            ? 'top'
            : pos === Position.Bottom
              ? 'bottom'
              : pos === Position.Left
                ? 'left'
                : 'right';
          return (
            <Fragment key={idLado}>
              <Handle
                type="source"
                position={pos}
                id={`src-${idLado}`}
                className="!h-2.5 !w-2.5 !border-0 !bg-transparent !opacity-0"
                isConnectableStart
              />
              <Handle
                type="target"
                position={pos}
                id={`tgt-${idLado}`}
                className="!h-2.5 !w-2.5 !border-0 !bg-transparent !opacity-0"
                isConnectableEnd
              />
            </Fragment>
          );
        },
      )}

      {/* -------- Compartimento 1: estereotipo + nombre -------- */}
      <div className="border-b border-surface-700 px-3 py-2 text-center">
        {clase.estereotipo && (
          <p className="text-[10px] uppercase tracking-wider text-surface-400">
            &laquo;{clase.estereotipo}&raquo;
          </p>
        )}
        <p
          className={[
            'text-sm font-semibold leading-tight text-surface-100',
            // UML 2.5.1: nombre de clase abstracta en cursiva
            abstracta ? 'italic' : '',
          ].join(' ')}
        >
          {clase.nombre}
        </p>
      </div>

      {/* -------- Compartimento 2: atributos (siempre visible) -------- */}
      <div className="min-h-[14px] border-b border-surface-700 px-3 py-1.5">
        {clase.atributos.map((a) => {
          // valor por defecto: "= valor" según la notación UML
          const def = a.valor_defecto ? ` = ${a.valor_defecto}` : '';
          return (
            <p
              key={a.id}
              className="truncate text-[11px] leading-5 text-surface-300"
              title={`${a.nombre}: ${a.tipo_dato}`}
            >
              <span className="mr-1 text-surface-500">
                {VIS_SIMBOLO[a.visibilidad] ?? '-'}
              </span>
              <span className={a.es_estatico ? 'underline' : ''}>
                {a.nombre}
              </span>
              <span className="text-surface-500">
                : {a.tipo_dato}
                {def}
              </span>
            </p>
          );
        })}
      </div>

      {/* -------- Compartimento 3: operaciones (siempre visible) -------- */}
      <div className="min-h-[14px] px-3 py-1.5">
        {clase.operaciones.map((op) => {
          const params = op.parametros
            .map((p) => `${p.nombre}: ${p.tipo_dato}`)
            .join(', ');
          return (
            <p
              key={op.id}
              className="truncate text-[11px] leading-5 text-surface-300"
              title={`${op.nombre}(${params}): ${op.tipo_retorno}`}
            >
              <span className="mr-1 text-surface-500">
                {VIS_SIMBOLO[op.visibilidad] ?? '+'}
              </span>
              <span
                className={op.es_estatico ? 'underline' : ''}
              >
                {op.nombre}
              </span>
              <span className="text-surface-500">
                ({params}): {op.tipo_retorno}
              </span>
            </p>
          );
        })}
      </div>

      {/* -------- Badge de colaborador -------- */}
      {seleccionadaPor && (
        <div
          className="absolute -top-6 left-0 rounded px-1.5 py-0.5 text-[10px] font-medium text-white"
          style={{ backgroundColor: seleccionadaPor.color }}
        >
          {seleccionadaPor.nombre}
        </div>
      )}
    </div>
  );
}

export default ClassNode;
