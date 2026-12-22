// src/features/diagrama-editor/ai-assistant/AIImageUpload.tsx
/**
 * Subida de boceto para IA de visión.
 *
 * Permite:
 * - Arrastrar y soltar una imagen.
 * - Seleccionar un archivo desde el sistema.
 * - Pegar desde el portapapeles (Ctrl+V) si el panel tiene foco.
 *
 * Envía la imagen a `aiVisionApi.reconocerParaDiagrama()` y muestra el
 * resumen de lo detectado. Al confirmar, inserta el diagrama COMPLETO:
 * clases con sus atributos y operaciones, y las relaciones con sus
 * multiplicidades (ya sea con LLM de visión o con el pipeline local).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import Button from '@/components/Button';
import { aiVisionApi } from '@/api';
import { useDiagramaStore, toast } from '@/store';
import type { AtributoUMLCreate, OperacionUMLCreate } from '@/types';

interface AIImageUploadProps {
  diagramaId: number | null;
  disabled?: boolean;
}

interface ClaseDetectada {
  nombre?: string;
  es_abstracta?: boolean;
  estereotipo?: string | null;
  pos_x?: number;
  pos_y?: number;
  atributos?: Array<Record<string, unknown>>;
  operaciones?: Array<Record<string, unknown>>;
}

interface RelacionDetectada {
  origen?: string;
  destino?: string;
  tipo?: string;
  multiplicidad_origen?: string | null;
  multiplicidad_destino?: string | null;
  nombre_asociacion?: string | null;
  rol_origen?: string | null;
  rol_destino?: string | null;
  /** Clase de asociación (tabla intermedia M:N) detectada en la imagen. */
  clase_asociacion?: string | null;
}

interface ResultadoVision {
  clases: ClaseDetectada[];
  relaciones: RelacionDetectada[];
  advertencias: string[];
  confianza: number | null;
}

const TIPOS_RELACION_VALIDOS = [
  'ASOCIACION',
  'AGREGACION',
  'COMPOSICION',
  'DEPENDENCIA',
  'GENERALIZACION',
  'REALIZACION',
];

function _claveNombre(nombre: string): string {
  return nombre.trim().toLowerCase().replace(/[\s_]+/g, '');
}

function _num(valor: unknown, fallback: number): number {
  const n = Number(valor);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function AIImageUpload({
  diagramaId,
  disabled = false,
}: AIImageUploadProps) {
  const [arrastrando, setArrastrando] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [insertando, setInsertando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoVision | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const crearClase = useDiagramaStore((s) => s.crearClase);
  const crearRelacion = useDiagramaStore((s) => s.crearRelacion);

  // ------------------------------------------------------------------
  // Procesar archivo
  // ------------------------------------------------------------------
  const procesarArchivo = useCallback(
    async (file: File) => {
      if (!diagramaId) {
        toast.error('Primero abrí un diagrama');
        return;
      }
      if (!file.type.startsWith('image/')) {
        toast.error('El archivo debe ser una imagen (JPG, PNG o WEBP)');
        return;
      }

      setProcesando(true);
      setResultado(null);
      try {
        const resp = await aiVisionApi.reconocerParaDiagrama(
          diagramaId,
          file,
          'es'
        );
        setResultado({
          clases: (resp.diagrama_reconstruido.clases ??
            []) as ClaseDetectada[],
          relaciones: (resp.diagrama_reconstruido.relaciones ??
            []) as RelacionDetectada[],
          advertencias: resp.advertencias ?? [],
          confianza: resp.confianza,
        });

        if (!resp.exito) {
          toast.warning(
            'No se detectaron clases. Probá con una imagen más nítida.'
          );
        } else {
          const nAtributos = (resp.diagrama_reconstruido.clases ?? []).reduce(
            (acc, c) => acc + ((c as ClaseDetectada).atributos?.length ?? 0),
            0
          );
          toast.success(
            `Se detectaron ${resp.diagrama_reconstruido.clases.length} clases` +
              ` y ${resp.diagrama_reconstruido.relaciones?.length ?? 0} relaciones`
              + (nAtributos ? ` (${nAtributos} atributos)` : '')
          );
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : 'Error al procesar la imagen'
        );
      } finally {
        setProcesando(false);
      }
    },
    [diagramaId]
  );

  // ------------------------------------------------------------------
  // Handlers de drop / select / paste
  // ------------------------------------------------------------------
  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setArrastrando(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void procesarArchivo(file);
    },
    [procesarArchivo]
  );

  const onFileInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) void procesarArchivo(file);
      // Reset para permitir subir el mismo archivo dos veces
      e.target.value = '';
    },
    [procesarArchivo]
  );

  // Pegar desde portapapeles
  useEffect(() => {
    const handler = (e: ClipboardEvent) => {
      if (!e.clipboardData) return;
      const item = Array.from(e.clipboardData.items).find((i) =>
        i.type.startsWith('image/')
      );
      if (item) {
        const file = item.getAsFile();
        if (file) void procesarArchivo(file);
      }
    };
    window.addEventListener('paste', handler);
    return () => window.removeEventListener('paste', handler);
  }, [procesarArchivo]);

  // ------------------------------------------------------------------
  // Insertar en el diagrama (clases completas + relaciones)
  // ------------------------------------------------------------------
  const insertar = useCallback(async () => {
    if (!resultado) return;
    setInsertando(true);

    let clasesInsertadas = 0;
    let atributosInsertados = 0;
    let operacionesInsertadas = 0;
    let relacionesInsertadas = 0;

    try {
      const yaExiste = (nombre: string) =>
        useDiagramaStore
          .getState()
          .clases.some(
            (c) => _claveNombre(c.nombre) === _claveNombre(nombre)
          );

      // 1) Insertar clases con atributos y operaciones anidados
      for (const c of resultado.clases) {
        const nombre = String(c.nombre ?? '').trim();
        if (!nombre) continue;

        try {
          if (yaExiste(nombre)) continue; // merge por nombre

          const atributos: AtributoUMLCreate[] = (c.atributos ?? [])
            .map((a, i) => ({
              nombre: String(a.nombre ?? '').trim(),
              tipo_dato: String(a.tipo_dato ?? 'String') || 'String',
              visibilidad: (['+', '-', '#', '~'].includes(
                String(a.visibilidad)
              )
                ? String(a.visibilidad)
                : '-') as AtributoUMLCreate['visibilidad'],
              es_estatico: Boolean(a.es_estatico),
              valor_defecto: (a.valor_defecto as string) ?? null,
              orden: i,
            }))
            .filter((a) => a.nombre);

          const operaciones: OperacionUMLCreate[] = (c.operaciones ?? [])
            .map((o, i) => ({
              nombre: String(o.nombre ?? '').trim(),
              tipo_retorno: String(o.tipo_retorno ?? 'void') || 'void',
              visibilidad: (['+', '-', '#', '~'].includes(
                String(o.visibilidad)
              )
                ? String(o.visibilidad)
                : '+') as OperacionUMLCreate['visibilidad'],
              es_estatico: Boolean(o.es_estatico),
              orden: i,
              parametros: ((o.parametros ?? []) as Array<{
                nombre?: unknown;
                tipo_dato?: unknown;
              }>)
                .map((p, j) => ({
                  nombre: String(p.nombre ?? '').trim(),
                  tipo_dato: String(p.tipo_dato ?? 'String') || 'String',
                  orden: j,
                }))
                .filter((p) => p.nombre),
            }))
            .filter((o) => o.nombre);

          await crearClase({
            nombre,
            es_abstracta: Boolean(c.es_abstracta),
            estereotipo: c.estereotipo ?? null,
            pos_x: _num(c.pos_x, 200 + Math.random() * 300),
            pos_y: _num(c.pos_y, 150 + Math.random() * 200),
            atributos,
            operaciones,
          });

          clasesInsertadas++;
          atributosInsertados += atributos.length;
          operacionesInsertadas += operaciones.length;
        } catch {
          // Ignorar duplicados o errores puntuales
        }
      }

      // 2) Insertar relaciones entre clases existentes
      for (const r of resultado.relaciones) {
        const origenNombre = String(r.origen ?? '').trim();
        const destinoNombre = String(r.destino ?? '').trim();
        if (!origenNombre || !destinoNombre) continue;

        const clasesActuales = useDiagramaStore.getState().clases;
        const buscar = (nombre: string) =>
          clasesActuales.find(
            (c) => _claveNombre(c.nombre) === _claveNombre(nombre)
          );
        const origen = buscar(origenNombre);
        const destino = buscar(destinoNombre);
        if (!origen || !destino || origen.id === destino.id) continue;

        const tipo = String(r.tipo ?? 'ASOCIACION').toUpperCase();

        // Clase de asociación (tabla intermedia M:N): por nombre → id
        const claseAsocNombre = String(r.clase_asociacion ?? '').trim();
        let claseAsociacionId: number | null = null;
        if (claseAsocNombre) {
          const clasesActualesAC = useDiagramaStore.getState().clases;
          const ac = clasesActualesAC.find(
            (c) => _claveNombre(c.nombre) === _claveNombre(claseAsocNombre),
          );
          if (ac && ac.id !== origen.id && ac.id !== destino.id) {
            claseAsociacionId = ac.id;
          }
        }

        try {
          await crearRelacion({
            id_clase_origen: origen.id,
            id_clase_destino: destino.id,
            tipo_relacion: TIPOS_RELACION_VALIDOS.includes(tipo)
              ? (tipo as Parameters<typeof crearRelacion>[0]['tipo_relacion'])
              : 'ASOCIACION',
            multiplicidad_origen: r.multiplicidad_origen ?? null,
            multiplicidad_destino: r.multiplicidad_destino ?? null,
            nombre_asociacion: r.nombre_asociacion ?? null,
            rol_origen: r.rol_origen ?? null,
            rol_destino: r.rol_destino ?? null,
            clase_asociacion_id: claseAsociacionId,
          });
          relacionesInsertadas++;
        } catch {
          // Relación duplicada u otro error puntual: continuar
        }
      }

      if (clasesInsertadas > 0 || relacionesInsertadas > 0) {
        const partes = [
          `${clasesInsertadas} clase${clasesInsertadas !== 1 ? 's' : ''}`,
          atributosInsertados
            ? `${atributosInsertados} atributo${atributosInsertados !== 1 ? 's' : ''}`
            : '',
          operacionesInsertadas
            ? `${operacionesInsertadas} operación${operacionesInsertadas !== 1 ? 'es' : ''}`
            : '',
          `${relacionesInsertadas} relación${relacionesInsertadas !== 1 ? 'es' : ''}`,
        ].filter(Boolean);
        toast.success(`Insertado: ${partes.join(', ')}`);
        setResultado(null);
      } else {
        toast.warning(
          'No se insertó nada: revisá si las clases ya existen en el diagrama.'
        );
      }
    } finally {
      setInsertando(false);
    }
  }, [resultado, crearClase, crearRelacion]);

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {/* -------- Zona de drop -------- */}
        {!resultado && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setArrastrando(true);
            }}
            onDragLeave={() => setArrastrando(false)}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
            className={[
              'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 transition-colors',
              arrastrando
                ? 'border-brand-500 bg-brand-500/10'
                : 'border-surface-700 hover:border-surface-600 hover:bg-surface-800/40',
              disabled || procesando ? 'pointer-events-none opacity-60' : '',
            ].join(' ')}
          >
            {procesando ? (
              <>
                <span className="inline-block h-8 w-8 animate-spin rounded-full border-2 border-surface-600 border-t-brand-500" />
                <p className="text-sm text-surface-300">Procesando imagen…</p>
                <p className="text-xs text-surface-500">
                  Esto puede tardar unos segundos
                </p>
              </>
            ) : (
              <>
                <svg
                  className="h-10 w-10 text-surface-500"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                  />
                </svg>
                <p className="text-sm font-medium text-surface-200">
                  Subir boceto
                </p>
                <p className="max-w-[220px] text-center text-xs text-surface-500">
                  Arrastrá una imagen, hacé click para elegirla, o pegala con
                  Ctrl+V
                </p>
              </>
            )}

            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={onFileInput}
              className="hidden"
            />
          </div>
        )}

        {/* -------- Resultado -------- */}
        {resultado && (
          <div className="space-y-3">
            <div className="rounded-lg border border-surface-800 bg-surface-900/40 p-3">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-surface-100">
                  Reconocimiento
                </p>
                {resultado.confianza !== null && (
                  <span className="text-xs text-surface-400">
                    Confianza: {(resultado.confianza * 100).toFixed(0)}%
                  </span>
                )}
              </div>

              <div className="space-y-1 text-xs text-surface-300">
                <p>
                  <span className="font-semibold text-surface-100">
                    {resultado.clases.length}
                  </span>{' '}
                  clase{resultado.clases.length !== 1 ? 's' : ''} detectada
                  {resultado.clases.length !== 1 ? 's' : ''}
                </p>
                <p>
                  <span className="font-semibold text-surface-100">
                    {resultado.relaciones.length}
                  </span>{' '}
                  relación
                  {resultado.relaciones.length !== 1 ? 'es' : ''} detectada
                  {resultado.relaciones.length !== 1 ? 's' : ''}
                </p>
              </div>

              {/* Detalle de clases con atributos/operaciones */}
              {resultado.clases.length > 0 && (
                <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto text-xs text-surface-400">
                  {resultado.clases.slice(0, 12).map((c, i) => (
                    <li key={i}>
                      <span className="font-medium text-surface-200">
                        • {String(c.nombre ?? '?')}
                      </span>
                      {c.atributos?.length
                        ? ` — ${c.atributos.length} attr`
                        : ''}
                      {c.operaciones?.length
                        ? ` — ${c.operaciones.length} op`
                        : ''}
                    </li>
                  ))}
                  {resultado.clases.length > 12 && (
                    <li className="text-surface-500">
                      … y {resultado.clases.length - 12} más
                    </li>
                  )}
                </ul>
              )}

              {resultado.advertencias.length > 0 && (
                <div className="mt-3 rounded border border-warning/30 bg-warning/5 p-2">
                  {resultado.advertencias.map((a, i) => (
                    <p key={i} className="text-xs text-warning">
                      ⚠ {a}
                    </p>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                fullWidth
                onClick={() => setResultado(null)}
              >
                Descartar
              </Button>
              <Button
                variant="primary"
                size="sm"
                fullWidth
                onClick={() => void insertar()}
                loading={insertando}
                disabled={resultado.clases.length === 0}
              >
                Insertar {resultado.clases.length} clase
                {resultado.clases.length !== 1 ? 's' : ''}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default AIImageUpload;
