// src/features/diagrama-editor/canvas/UmlMarkerDefs.tsx
/**
 * Definiciones SVG de los marcadores de relación UML 2.5.1.
 *
 * Se montan UNA sola vez (en DiagramCanvas) para evitar ids duplicados
 * entre aristas. Los consumen RelationshipEdge vía markerStart/markerEnd:
 *
 *   - #uml-generalizacion : triángulo HUECO (herencia / realización)
 *   - #uml-dependencia    : flecha abierta (dependencia)
 *   - #uml-aggregation    : rombo HUECO  → extremo del "todo" (agregación)
 *   - #uml-composition    : rombo RELLENO → extremo del "todo" (composición)
 *
 * Referencia de notación: OMG UML 2.5.1 (formal/2017-12-05), §11.8.
 */

const STROKE = '#94a3b8';       // surface-400
const FONDO = '#0f172a';        // surface-900 (fondo del lienzo)

export function UmlMarkerDefs() {
  return (
    <svg
      width="0"
      height="0"
      style={{ position: 'absolute', pointerEvents: 'none' }}
      aria-hidden="true"
    >
      <defs>
        {/* ---- Triángulo hueco: generalización / realización ---- */}
        <marker
          id="uml-generalizacion"
          viewBox="0 0 16 20"
          refX="15"
          refY="10"
          markerWidth="10"
          markerHeight="12.5"
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path
            d="M 1 1 L 15 10 L 1 19 z"
            fill={FONDO}
            stroke={STROKE}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </marker>

        {/* ---- Flecha abierta: dependencia ---- */}
        <marker
          id="uml-dependencia"
          viewBox="0 0 12 20"
          refX="11"
          refY="10"
          markerWidth="9"
          markerHeight="15"
          orient="auto"
          markerUnits="strokeWidth"
        >
          <path
            d="M 1 1 L 11 10 L 1 19"
            fill="none"
            stroke={STROKE}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </marker>

        {/* ---- Rombo hueco: agregación (en el extremo del "todo") ---- */}
        <marker
          id="uml-aggregation"
          viewBox="0 0 16 20"
          refX="15"
          refY="10"
          markerWidth="9"
          markerHeight="11.25"
          orient="auto-start-reverse"
          markerUnits="strokeWidth"
        >
          <path
            d="M 1 10 L 8 3 L 15 10 L 8 17 z"
            fill={FONDO}
            stroke={STROKE}
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </marker>

        {/* ---- Rombo relleno: composición (en el extremo del "todo") ---- */}
        <marker
          id="uml-composition"
          viewBox="0 0 16 20"
          refX="15"
          refY="10"
          markerWidth="9"
          markerHeight="11.25"
          orient="auto-start-reverse"
          markerUnits="strokeWidth"
        >
          <path
            d="M 1 10 L 8 3 L 15 10 L 8 17 z"
            fill={STROKE}
            stroke={STROKE}
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </marker>
      </defs>
    </svg>
  );
}

export default UmlMarkerDefs;
