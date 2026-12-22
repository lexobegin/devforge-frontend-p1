// src/store/diagramaStore.ts
/**
 * Store del diagrama UML.
 *
 * Este es el store más complejo porque maneja el estado del lienzo:
 * - Metadata del diagrama.
 * - Lista de clases, atributos, operaciones, interfaces, relaciones.
 * - Selección actual (para el panel de propiedades).
 * - Sincronización con el backend tras cada cambio.
 *
 * Convención: los métodos de mutación actualizan el estado local de
 * inmediato (optimistic UI) y luego sincronizan con el backend. Si el
 * backend falla, se hace rollback del estado local.
 */

import { create } from 'zustand';

import { diagramasApi, ApiError } from '@/api';
import { diagramaLocalRepo, syncQueue } from '@/offline';
import { useAuthStore } from './authStore';
import {
  emitirCambioDiagrama,
  emitirPosicionClase,
} from '@/websocket/diagramEventBus';
import type {
  AtributoUML,
  AtributoUMLCreate,
  AtributoUMLUpdate,
  ClaseUML,
  ClaseUMLCreate,
  ClaseUMLUpdate,
  Diagrama,
  DiagramaCompleto,
  InterfazUML,
  InterfazUMLCreate,
  InterfazUMLUpdate,
  OperacionUML,
  OperacionUMLCreate,
  OperacionUMLUpdate,
  RelacionUML,
  RelacionUMLCreate,
  RelacionUMLUpdate,
} from '@/types';

// ======================================================================
// Tipos
// ======================================================================
export type ElementoSeleccionado =
  | { tipo: 'clase'; id: number }
  | { tipo: 'interfaz'; id: number }
  | { tipo: 'relacion'; id: number }
  | { tipo: 'diagrama'; id: number }
  | null;

interface DiagramaState {
  // --- Metadata ---
  diagrama: Diagrama | null;
  clases: ClaseUML[];
  interfaces: InterfazUML[];
  relaciones: RelacionUML[];

  // --- Selección ---
  seleccion: ElementoSeleccionado;

  // --- UI state del editor ---
  modoEditor: 'select' | 'add-class' | 'add-relation' | 'add-interface';
  haycambiosSinGuardar: boolean;
  historialLocal: { undo: unknown[]; redo: unknown[] };

  // --- Loading ---
  isLoading: boolean;
  isSaving: boolean;
  error: string | null;

  // --- Acciones: carga ---
  cargarDiagrama: (id: number) => Promise<void>;
  limpiar: () => void;

  // --- Acciones: selección y modo ---
  seleccionar: (elemento: ElementoSeleccionado) => void;
  setModoEditor: (modo: DiagramaState['modoEditor']) => void;

  // --- Acciones: clases ---
  crearClase: (payload: ClaseUMLCreate) => Promise<ClaseUML>;
  actualizarClase: (id: number, payload: ClaseUMLUpdate) => Promise<void>;
  eliminarClase: (id: number) => Promise<void>;
  moverClase: (id: number, pos_x: number, pos_y: number) => void;
  /** Posición remota (drag de otro colaborador): NO re-emite por WS. */
  moverClaseRemota: (id: number, pos_x: number, pos_y: number) => void;

  // --- Acciones: atributos ---
  agregarAtributo: (
    claseId: number,
    payload: AtributoUMLCreate
  ) => Promise<AtributoUML>;
  actualizarAtributo: (
    claseId: number,
    atributoId: number,
    payload: AtributoUMLUpdate
  ) => Promise<void>;
  eliminarAtributo: (claseId: number, atributoId: number) => Promise<void>;

  // --- Acciones: operaciones ---
  agregarOperacion: (
    claseId: number,
    payload: OperacionUMLCreate
  ) => Promise<OperacionUML>;
  actualizarOperacion: (
    claseId: number,
    operacionId: number,
    payload: OperacionUMLUpdate
  ) => Promise<void>;
  eliminarOperacion: (claseId: number, operacionId: number) => Promise<void>;

  // --- Acciones: relaciones ---
  crearRelacion: (payload: RelacionUMLCreate) => Promise<RelacionUML>;
  actualizarRelacion: (
    id: number,
    payload: RelacionUMLUpdate
  ) => Promise<void>;
  eliminarRelacion: (id: number) => Promise<void>;

  // --- Acciones: interfaces ---
  crearInterfaz: (payload: InterfazUMLCreate) => Promise<InterfazUML>;
  actualizarInterfaz: (
    id: number,
    payload: InterfazUMLUpdate
  ) => Promise<void>;
  eliminarInterfaz: (id: number) => Promise<void>;

  // --- Acciones: desde WebSocket (aplican cambios de otros colaboradores) ---
  aplicarClaseRemota: (clase: ClaseUML) => void;
  aplicarClaseEliminada: (claseId: number) => void;
  aplicarAtributoRemota: (claseId: number, atributo: AtributoUML) => void;
  aplicarAtributoEliminada: (claseId: number, atributoId: number) => void;
  aplicarOperacionRemota: (claseId: number, operacion: OperacionUML) => void;
  aplicarOperacionEliminada: (claseId: number, operacionId: number) => void;
  aplicarRelacionRemota: (relacion: RelacionUML) => void;
  aplicarRelacionEliminada: (relacionId: number) => void;
  aplicarInterfazRemota: (interfaz: InterfazUML) => void;
  aplicarInterfazEliminada: (interfazId: number) => void;

  // --- Utilidades ---
  getClase: (id: number) => ClaseUML | undefined;
  limpiarError: () => void;
}

// ======================================================================
// Soporte OFFLINE (IndexedDB + cola de sincronización)
// ======================================================================
/**
 * El editor debe funcionar con o sin conexión:
 * - ONLINE  → cada mutación va al backend y, además, se cachea en
 *             IndexedDB para tener copia local siempre fresca.
 * - OFFLINE → la mutación se aplica SOLO en local (IndexedDB) y se
 *             encola; al recuperar conexión el syncManager envía el
 *             batch (FIFO) y el editor recarga los ids reales.
 *
 * Los elementos creados offline reciben ids TEMPORALES NEGATIVOS.
 * El backend resuelve las referencias por nombre de clase
 * (`nombre_clase`, `clase_origen_nombre`…), así que el orden FIFO de la
 * cola garantiza que todo se aplique correctamente en el servidor.
 */
let _siguienteIdTemporal = -1;
function siguienteIdTemporal(): number {
  return _siguienteIdTemporal--;
}

function estaOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function ahoraIso(): string {
  return new Date().toISOString();
}

/** ¿El error es de red (sin backend)? → migrar la operación a offline. */
function esErrorDeRed(err: unknown): boolean {
  if (estaOffline()) return true;
  if (err instanceof ApiError) return err.status === 0;
  return false;
}

/** Guarda la copia local de una clase (cache post-mutación online). */
function _cacheClase(get: () => DiagramaState, claseId: number): void {
  const c = get().clases.find((x) => x.id === claseId);
  if (c) void diagramaLocalRepo.guardarClase(c);
}

/** Guarda la copia local de todas las relaciones del diagrama. */
function _cacheRelaciones(get: () => DiagramaState): void {
  const d = get().diagrama;
  if (d) void diagramaLocalRepo.guardarRelaciones(get().relaciones);
}

/**
 * Re-aplica al lienzo los elementos creados offline (id temporal negativo)
 * que aún están pendientes de sincronizar. Se usa después de cargar el
 * diagrama desde el servidor para que recargar el navegador con el backend
 * caído NO haga desaparecer los cambios offline (quedan marcados como
 * pendientes y el botón "Sincronizar" los envía al volver la conexión).
 */
async function _reaplicarPendientesLocales(
  set: SetFn,
  id: number
): Promise<void> {
  try {
    const pendientes = await syncQueue.contarPendientesPorDiagrama(id);
    if (pendientes === 0) return;
    const local = await diagramaLocalRepo.obtenerDiagramaCompleto(id);
    if (!local) return;
    set((state) => {
      const clasesPendientes = local.clases.filter(
        (c) =>
          c.id < 0 &&
          !state.clases.some(
            (s) => s.id === c.id || s.nombre === c.nombre
          )
      );
      const relacionesPendientes = local.relaciones.filter(
        (r) => r.id < 0 && !state.relaciones.some((s) => s.id === r.id)
      );
      if (clasesPendientes.length === 0 && relacionesPendientes.length === 0) {
        return {};
      }
      return {
        clases: [...state.clases, ...clasesPendientes],
        relaciones: [...state.relaciones, ...relacionesPendientes],
        haycambiosSinGuardar: true,
      };
    });
  } catch {
    // Sin copia local o sin cola: nada que reaplicar
  }
}

/** Firma del setter de zustand (para helpers a nivel de módulo). */
type SetFn = (
  partial:
    | Partial<DiagramaState>
    | ((state: DiagramaState) => Partial<DiagramaState>)
) => void;

/** Crea una clase SOLO en local (IndexedDB) y encola CREAR_CLASE. */
async function _crearClaseOffline(
  set: SetFn,
  diagrama: Diagrama,
  payload: ClaseUMLCreate
): Promise<ClaseUML> {
  const ahora = ahoraIso();
  const clase: ClaseUML = {
    id: siguienteIdTemporal(),
    id_diagrama: diagrama.id,
    nombre: payload.nombre,
    es_abstracta: payload.es_abstracta ?? false,
    estereotipo: payload.estereotipo ?? null,
    pos_x: payload.pos_x ?? 0,
    pos_y: payload.pos_y ?? 0,
    id_creador: useAuthStore.getState().usuario?.id ?? 0,
    created_at: ahora,
    updated_at: ahora,
    atributos: [],
    operaciones: [],
  };
  set((state) => ({
    clases: [...state.clases, clase],
    haycambiosSinGuardar: true,
  }));
  await diagramaLocalRepo.guardarClase(clase);
  await syncQueue.encolar(diagrama.id, 'CREAR_CLASE', {
    id_diagrama: diagrama.id,
    nombre: clase.nombre,
    es_abstracta: clase.es_abstracta,
    estereotipo: clase.estereotipo,
    pos_x: clase.pos_x,
    pos_y: clase.pos_y,
    id_creador: clase.id_creador,
  });
  return clase;
}

/** Agrega un atributo SOLO en local (IndexedDB) y encola AGREGAR_ATRIBUTO. */
async function _agregarAtributoOffline(
  set: SetFn,
  get: () => DiagramaState,
  diagrama: Diagrama,
  claseId: number,
  payload: AtributoUMLCreate
): Promise<AtributoUML> {
  const clase = get().clases.find((c) => c.id === claseId);
  const atributo: AtributoUML = {
    id: siguienteIdTemporal(),
    id_clase: claseId,
    nombre: payload.nombre,
    tipo_dato: payload.tipo_dato,
    visibilidad: payload.visibilidad ?? '-',
    es_estatico: payload.es_estatico ?? false,
    valor_defecto: payload.valor_defecto ?? null,
    orden: payload.orden ?? clase?.atributos.length ?? 0,
  };
  set((state) => ({
    clases: state.clases.map((c) =>
      c.id === claseId
        ? { ...c, atributos: [...c.atributos, atributo] }
        : c
    ),
    haycambiosSinGuardar: true,
  }));
  const claseActualizada = get().clases.find((c) => c.id === claseId);
  if (claseActualizada) void diagramaLocalRepo.guardarClase(claseActualizada);
  await syncQueue.encolar(diagrama.id, 'AGREGAR_ATRIBUTO', {
    id_clase: claseId > 0 ? claseId : null,
    nombre_clase: clase?.nombre ?? null,
    id_diagrama: diagrama.id,
    nombre: atributo.nombre,
    tipo_dato: atributo.tipo_dato,
    visibilidad: atributo.visibilidad,
    es_estatico: atributo.es_estatico,
    valor_defecto: atributo.valor_defecto,
    orden: atributo.orden,
  });
  return atributo;
}

/** Crea una relación SOLO en local (IndexedDB) y encola CREAR_RELACION. */
async function _crearRelacionOffline(
  set: SetFn,
  get: () => DiagramaState,
  diagrama: Diagrama,
  payload: RelacionUMLCreate
): Promise<RelacionUML> {
  const claseOrigen = get().clases.find(
    (c) => c.id === payload.id_clase_origen
  );
  const claseDestino = get().clases.find(
    (c) => c.id === payload.id_clase_destino
  );
  const relacion: RelacionUML = {
    id: siguienteIdTemporal(),
    id_diagrama: diagrama.id,
    id_clase_origen: payload.id_clase_origen,
    id_clase_destino: payload.id_clase_destino,
    tipo_relacion: payload.tipo_relacion,
    multiplicidad_origen: payload.multiplicidad_origen ?? null,
    multiplicidad_destino: payload.multiplicidad_destino ?? null,
    nombre_asociacion: payload.nombre_asociacion ?? null,
    rol_origen: payload.rol_origen ?? null,
    rol_destino: payload.rol_destino ?? null,
    clase_asociacion_id: payload.clase_asociacion_id ?? null,
  };
  set((state) => ({
    relaciones: [...state.relaciones, relacion],
    haycambiosSinGuardar: true,
  }));
  _cacheRelaciones(get);
  // Se incluyen los NOMBRES de las clases para que el backend pueda
  // resolverlas si las clases fueron creadas offline (ids temporales).
  await syncQueue.encolar(diagrama.id, 'CREAR_RELACION', {
    id_diagrama: diagrama.id,
    id_clase_origen:
      payload.id_clase_origen > 0 ? payload.id_clase_origen : null,
    id_clase_destino:
      payload.id_clase_destino > 0 ? payload.id_clase_destino : null,
    clase_origen_nombre: claseOrigen?.nombre ?? null,
    clase_destino_nombre: claseDestino?.nombre ?? null,
    tipo_relacion: payload.tipo_relacion,
    multiplicidad_origen: payload.multiplicidad_origen ?? null,
    multiplicidad_destino: payload.multiplicidad_destino ?? null,
    nombre_asociacion: payload.nombre_asociacion ?? null,
    rol_origen: payload.rol_origen ?? null,
    rol_destino: payload.rol_destino ?? null,
  });
  return relacion;
}

// ======================================================================
// Store
// ======================================================================
export const useDiagramaStore = create<DiagramaState>((set, get) => ({
  // --- Estado inicial ---
  diagrama: null,
  clases: [],
  interfaces: [],
  relaciones: [],
  seleccion: null,
  modoEditor: 'select',
  haycambiosSinGuardar: false,
  historialLocal: { undo: [], redo: [] },
  isLoading: false,
  isSaving: false,
  error: null,

  // ------------------------------------------------------------------
  // Carga
  // ------------------------------------------------------------------
  cargarDiagrama: async (id) => {
    set({ isLoading: true, error: null });

    const aplicarCompleto = (completo: DiagramaCompleto) => {
      set({
        diagrama: {
          id: completo.id,
          id_proyecto: completo.id_proyecto,
          nombre: completo.nombre,
          version_uml: completo.version_uml,
          numero_version: completo.numero_version,
          id_creador: completo.id_creador,
          created_at: completo.created_at,
          updated_at: completo.updated_at,
        },
        clases: completo.clases,
        interfaces: completo.interfaces,
        relaciones: completo.relaciones,
        seleccion: null,
        isLoading: false,
        haycambiosSinGuardar: false,
      });
    };

    // 1) ONLINE: cargar del backend y cachear en IndexedDB
    if (!estaOffline()) {
      try {
        const completo: DiagramaCompleto = await diagramasApi.obtenerCompleto(
          id
        );
        aplicarCompleto(completo);
        // Copia local para poder seguir editando sin conexión después
        void diagramaLocalRepo.guardarDiagramaCompleto(completo);
        // Re-aplicar los cambios offline aún pendientes de sincronizar
        // (creados con id temporal negativo) para que no desaparezcan
        // del lienzo tras una recarga del navegador.
        await _reaplicarPendientesLocales(set, id);
        return;
      } catch (err) {
        // Si el backend respondió (404/403/…), mostrar el error real.
        // Si fue fallo de red, seguir con la caché local.
        if (!esErrorDeRed(err)) {
          set({ isLoading: false, error: _msg(err) });
          return;
        }
      }
    }

    // 2) OFFLINE (o backend caído): cargar desde IndexedDB
    const local = await diagramaLocalRepo.obtenerDiagramaCompleto(id);
    if (local) {
      aplicarCompleto(local);
      return;
    }

    set({
      isLoading: false,
      error:
        'Sin conexión y sin copia local de este diagrama. ' +
        'Conéctese una vez para descargarlo.',
    });
  },

  limpiar: () =>
    set({
      diagrama: null,
      clases: [],
      interfaces: [],
      relaciones: [],
      seleccion: null,
      modoEditor: 'select',
      haycambiosSinGuardar: false,
      error: null,
    }),

  // ------------------------------------------------------------------
  // Selección / modo
  // ------------------------------------------------------------------
  seleccionar: (elemento) => set({ seleccion: elemento }),
  setModoEditor: (modo) => set({ modoEditor: modo }),

  // ------------------------------------------------------------------
  // Clases
  // ------------------------------------------------------------------
  crearClase: async (payload) => {
    const diagrama = get().diagrama;
    if (!diagrama) throw new Error('No hay diagrama cargado');

    // ----------------------------------------------------------------
    // OFFLINE: crear localmente con id temporal negativo + encolar
    // ----------------------------------------------------------------
    if (estaOffline()) {
      return _crearClaseOffline(set, diagrama, payload);
    }

    set({ isSaving: true, error: null });
    try {
      const clase = await diagramasApi.crearClase(diagrama.id, payload);
      set((state) => ({
        clases: [...state.clases, clase],
        isSaving: false,
        haycambiosSinGuardar: true,
      }));
      // Cache local (para modo offline posterior)
      void diagramaLocalRepo.guardarClase(clase);
      // Tiempo real: notificar a los demás colaboradores (clase COMPLETA,
      // con atributos/operaciones, para que el remoto pueda insertarla tal cual)
      emitirCambioDiagrama('class_created', clase as unknown as Record<string, unknown>);
      return clase;
    } catch (err) {
      // Backend caído → hacer la creación offline y NO lanzar error
      if (esErrorDeRed(err)) {
        set({ isSaving: false });
        return _crearClaseOffline(set, diagrama, payload);
      }
      set({ isSaving: false, error: _msg(err) });
      throw err;
    }
  },

  actualizarClase: async (id, payload) => {
    const anterior = get().clases.find((c) => c.id === id);
    if (!anterior) return;

    // ----------------------------------------------------------------
    // OFFLINE: aplicar local + persistir + encolar
    // ----------------------------------------------------------------
    if (estaOffline()) {
      const actualizada: ClaseUML = { ...anterior, ...payload };
      set((state) => ({
        clases: state.clases.map((c) => (c.id === id ? actualizada : c)),
        haycambiosSinGuardar: true,
      }));
      await diagramaLocalRepo.guardarClase(actualizada);
      await syncQueue.encolar(anterior.id_diagrama, 'MODIFICAR_CLASE', {
        id_clase: id > 0 ? id : null,
        nombre_clase: anterior.nombre,
        id_diagrama: anterior.id_diagrama,
        ...payload,
      });
      return;
    }

    // Optimistic update
    set((state) => ({
      clases: state.clases.map((c) =>
        c.id === id ? { ...c, ...payload } : c
      ),
    }));

    try {
      const actualizada = await diagramasApi.actualizarClase(id, payload);
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === id ? actualizada : c
        ),
      }));
      void diagramaLocalRepo.guardarClase(actualizada);
      emitirCambioDiagrama('class_updated', actualizada as unknown as Record<string, unknown>);
    } catch (err) {
      // Backend caído → degradar a offline (conservar el cambio local)
      if (esErrorDeRed(err)) {
        await diagramaLocalRepo.guardarClase({ ...anterior, ...payload });
        await syncQueue.encolar(anterior.id_diagrama, 'MODIFICAR_CLASE', {
          id_clase: id > 0 ? id : null,
          nombre_clase: anterior.nombre,
          id_diagrama: anterior.id_diagrama,
          ...payload,
        });
        return;
      }
      // Rollback
      set((state) => ({
        clases: state.clases.map((c) => (c.id === id ? anterior : c)),
        error: _msg(err),
      }));
      throw err;
    }
  },

  eliminarClase: async (id) => {
    const anterior = get().clases;
    const relacionesAnteriores = get().relaciones;
    const clase = anterior.find((c) => c.id === id);

    // ----------------------------------------------------------------
    // OFFLINE: eliminar local + persistir + encolar
    // ----------------------------------------------------------------
    if (estaOffline() && clase) {
      set((state) => ({
        clases: state.clases.filter((c) => c.id !== id),
        relaciones: state.relaciones.filter(
          (r) => r.id_clase_origen !== id && r.id_clase_destino !== id
        ),
        seleccion:
          state.seleccion?.tipo === 'clase' && state.seleccion.id === id
            ? null
            : state.seleccion,
        haycambiosSinGuardar: true,
      }));
      await diagramaLocalRepo.eliminarClase(id);
      await syncQueue.encolar(clase.id_diagrama, 'ELIMINAR_CLASE', {
        id_clase: id > 0 ? id : null,
        nombre_clase: clase.nombre,
        id_diagrama: clase.id_diagrama,
      });
      return;
    }

    // Optimistic
    set((state) => ({
      clases: state.clases.filter((c) => c.id !== id),
      relaciones: state.relaciones.filter(
        (r) => r.id_clase_origen !== id && r.id_clase_destino !== id
      ),
      seleccion:
        state.seleccion?.tipo === 'clase' && state.seleccion.id === id
          ? null
          : state.seleccion,
    }));

    try {
      await diagramasApi.eliminarClase(id);
      void diagramaLocalRepo.eliminarClase(id);
      emitirCambioDiagrama('class_deleted', { id });
    } catch (err) {
      // Backend caído → degradar a offline
      if (esErrorDeRed(err) && clase) {
        await diagramaLocalRepo.eliminarClase(id);
        await syncQueue.encolar(clase.id_diagrama, 'ELIMINAR_CLASE', {
          id_clase: id > 0 ? id : null,
          nombre_clase: clase.nombre,
          id_diagrama: clase.id_diagrama,
        });
        return;
      }
      // Rollback
      set({ clases: anterior, relaciones: relacionesAnteriores, error: _msg(err) });
      throw err;
    }
  },

  moverClase: (id, pos_x, pos_y) => {
    // Solo actualiza el estado local. El guardado real lo hace el
    // componente que maneja el drag stop (con debounce).
    set((state) => ({
      clases: state.clases.map((c) =>
        c.id === id ? { ...c, pos_x, pos_y } : c
      ),
    }));
    // Tiempo real: posición en vivo durante el drag (con throttle).
    emitirPosicionClase(id, pos_x, pos_y);
  },

  moverClaseRemota: (id, pos_x, pos_y) => {
    // Cambio originado en otro colaborador (evento class_moved):
    // actualiza SIN volver a emitir por WS (evita ecos).
    set((state) => ({
      clases: state.clases.map((c) =>
        c.id === id ? { ...c, pos_x, pos_y } : c
      ),
    }));
  },

  // ------------------------------------------------------------------
  // Atributos
  // ------------------------------------------------------------------
  agregarAtributo: async (claseId, payload) => {
    const diagrama = get().diagrama;
    if (!diagrama) throw new Error('No hay diagrama cargado');
    const clase = get().clases.find((c) => c.id === claseId);
    if (!clase) throw new Error('No se encontró la clase');

    // ----------------------------------------------------------------
    // OFFLINE: crear atributo local con id temporal + encolar
    // ----------------------------------------------------------------
    if (estaOffline()) {
      return _agregarAtributoOffline(set, get, diagrama, claseId, payload);
    }

    set({ isSaving: true, error: null });
    try {
      const atributo = await diagramasApi.agregarAtributo(claseId, payload);
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? { ...c, atributos: [...c.atributos, atributo] }
            : c
        ),
        isSaving: false,
      }));
      _cacheClase(get, claseId);
      emitirCambioDiagrama('attribute_created', {
        clase_id: claseId,
        atributo,
      });
      return atributo;
    } catch (err) {
      if (esErrorDeRed(err)) {
        set({ isSaving: false });
        return _agregarAtributoOffline(set, get, diagrama, claseId, payload);
      }
      set({ isSaving: false, error: _msg(err) });
      throw err;
    }
  },

  actualizarAtributo: async (claseId, atributoId, payload) => {
    const diagrama = get().diagrama;
    const clase = get().clases.find((c) => c.id === claseId);
    const anteriorAttr = clase?.atributos.find((a) => a.id === atributoId);

    // ----------------------------------------------------------------
    // OFFLINE
    // ----------------------------------------------------------------
    if (estaOffline() && clase) {
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? {
                ...c,
                atributos: c.atributos.map((a) =>
                  a.id === atributoId ? { ...a, ...payload } : a
                ),
              }
            : c
        ),
        haycambiosSinGuardar: true,
      }));
      _cacheClase(get, claseId);
      await syncQueue.encolar(diagrama!.id, 'MODIFICAR_ATRIBUTO', {
        id_atributo: atributoId > 0 ? atributoId : null,
        nombre_atributo: anteriorAttr?.nombre ?? null,
        id_clase: claseId > 0 ? claseId : null,
        nombre_clase: clase.nombre,
        id_diagrama: diagrama!.id,
        ...payload,
      });
      return;
    }

    try {
      const actualizado = await diagramasApi.actualizarAtributo(
        atributoId,
        payload
      );
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? {
                ...c,
                atributos: c.atributos.map((a) =>
                  a.id === atributoId ? actualizado : a
                ),
              }
            : c
        ),
      }));
      _cacheClase(get, claseId);
      emitirCambioDiagrama('attribute_updated', {
        clase_id: claseId,
        atributo: actualizado,
      });
    } catch (err) {
      if (esErrorDeRed(err) && clase) {
        await syncQueue.encolar(clase.id_diagrama, 'MODIFICAR_ATRIBUTO', {
          id_atributo: atributoId > 0 ? atributoId : null,
          nombre_atributo: anteriorAttr?.nombre ?? null,
          id_clase: claseId > 0 ? claseId : null,
          nombre_clase: clase.nombre,
          id_diagrama: clase.id_diagrama,
          ...payload,
        });
        return;
      }
      set({ error: _msg(err) });
      throw err;
    }
  },

  eliminarAtributo: async (claseId, atributoId) => {
    const diagrama = get().diagrama;
    const clase = get().clases.find((c) => c.id === claseId);
    const attr = clase?.atributos.find((a) => a.id === atributoId);
    const anterior = get().clases;

    // ----------------------------------------------------------------
    // OFFLINE
    // ----------------------------------------------------------------
    if (estaOffline() && clase) {
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? {
                ...c,
                atributos: c.atributos.filter((a) => a.id !== atributoId),
              }
            : c
        ),
        haycambiosSinGuardar: true,
      }));
      _cacheClase(get, claseId);
      await syncQueue.encolar(diagrama!.id, 'ELIMINAR_ATRIBUTO', {
        id_atributo: atributoId > 0 ? atributoId : null,
        nombre_atributo: attr?.nombre ?? null,
        id_clase: claseId > 0 ? claseId : null,
        nombre_clase: clase.nombre,
        id_diagrama: diagrama!.id,
      });
      return;
    }

    set((state) => ({
      clases: state.clases.map((c) =>
        c.id === claseId
          ? {
              ...c,
              atributos: c.atributos.filter((a) => a.id !== atributoId),
            }
          : c
      ),
    }));
    try {
      await diagramasApi.eliminarAtributo(atributoId);
      _cacheClase(get, claseId);
      emitirCambioDiagrama('attribute_deleted', {
        clase_id: claseId,
        id: atributoId,
      });
    } catch (err) {
      if (esErrorDeRed(err) && clase) {
        await syncQueue.encolar(clase.id_diagrama, 'ELIMINAR_ATRIBUTO', {
          id_atributo: atributoId > 0 ? atributoId : null,
          nombre_atributo: attr?.nombre ?? null,
          id_clase: claseId > 0 ? claseId : null,
          nombre_clase: clase.nombre,
          id_diagrama: clase.id_diagrama,
        });
        return;
      }
      set({ clases: anterior, error: _msg(err) });
      throw err;
    }
  },

  // ------------------------------------------------------------------
  // Operaciones
  // ------------------------------------------------------------------
  agregarOperacion: async (claseId, payload) => {
    const diagrama = get().diagrama;
    const clase = get().clases.find((c) => c.id === claseId);

    // ----------------------------------------------------------------
    // OFFLINE
    // ----------------------------------------------------------------
    if (estaOffline() && diagrama && clase) {
      const operacion: OperacionUML = {
        id: siguienteIdTemporal(),
        id_clase: claseId,
        nombre: payload.nombre,
        tipo_retorno: payload.tipo_retorno ?? 'void',
        visibilidad: payload.visibilidad ?? '+',
        es_estatico: payload.es_estatico ?? false,
        orden: payload.orden ?? clase.operaciones.length,
        parametros: [],
      };
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? { ...c, operaciones: [...c.operaciones, operacion] }
            : c
        ),
        haycambiosSinGuardar: true,
      }));
      const claseActualizada = get().clases.find((c) => c.id === claseId);
      if (claseActualizada) {
        void diagramaLocalRepo.guardarClase(claseActualizada);
      }
      await syncQueue.encolar(diagrama.id, 'AGREGAR_OPERACION', {
        id_clase: claseId > 0 ? claseId : null,
        nombre_clase: clase.nombre,
        id_diagrama: diagrama.id,
        nombre: operacion.nombre,
        tipo_retorno: operacion.tipo_retorno,
        visibilidad: operacion.visibilidad,
        es_estatico: operacion.es_estatico,
        orden: operacion.orden,
      });
      return operacion;
    }

    set({ isSaving: true, error: null });
    try {
      const operacion = await diagramasApi.agregarOperacion(claseId, payload);
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? { ...c, operaciones: [...c.operaciones, operacion] }
            : c
        ),
        isSaving: false,
      }));
      _cacheClase(get, claseId);
      emitirCambioDiagrama('operation_created', {
        clase_id: claseId,
        operacion,
      });
      return operacion;
    } catch (err) {
      if (esErrorDeRed(err) && diagrama && clase) {
        set({ isSaving: false });
        const operacion: OperacionUML = {
          id: siguienteIdTemporal(),
          id_clase: claseId,
          nombre: payload.nombre,
          tipo_retorno: payload.tipo_retorno ?? 'void',
          visibilidad: payload.visibilidad ?? '+',
          es_estatico: payload.es_estatico ?? false,
          orden: payload.orden ?? clase.operaciones.length,
          parametros: [],
        };
        set((state) => ({
          clases: state.clases.map((c) =>
            c.id === claseId
              ? { ...c, operaciones: [...c.operaciones, operacion] }
              : c
          ),
          haycambiosSinGuardar: true,
        }));
        const claseActualizada = get().clases.find((c) => c.id === claseId);
        if (claseActualizada) {
          void diagramaLocalRepo.guardarClase(claseActualizada);
        }
        await syncQueue.encolar(diagrama.id, 'AGREGAR_OPERACION', {
          id_clase: claseId > 0 ? claseId : null,
          nombre_clase: clase.nombre,
          id_diagrama: diagrama.id,
          nombre: operacion.nombre,
          tipo_retorno: operacion.tipo_retorno,
          visibilidad: operacion.visibilidad,
          es_estatico: operacion.es_estatico,
          orden: operacion.orden,
        });
        return operacion;
      }
      set({ isSaving: false, error: _msg(err) });
      throw err;
    }
  },

  actualizarOperacion: async (claseId, operacionId, payload) => {
    const diagrama = get().diagrama;
    const clase = get().clases.find((c) => c.id === claseId);
    const anteriorOp = clase?.operaciones.find((o) => o.id === operacionId);

    // ----------------------------------------------------------------
    // OFFLINE
    // ----------------------------------------------------------------
    if (estaOffline() && diagrama && clase) {
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? {
                ...c,
                operaciones: c.operaciones.map((o) =>
                  o.id === operacionId ? { ...o, ...payload } : o
                ),
              }
            : c
        ),
        haycambiosSinGuardar: true,
      }));
      _cacheClase(get, claseId);
      await syncQueue.encolar(diagrama.id, 'MODIFICAR_OPERACION', {
        id_operacion: operacionId > 0 ? operacionId : null,
        nombre_operacion: anteriorOp?.nombre ?? null,
        id_clase: claseId > 0 ? claseId : null,
        nombre_clase: clase.nombre,
        id_diagrama: diagrama.id,
        ...payload,
      });
      return;
    }

    try {
      const actualizada = await diagramasApi.actualizarOperacion(
        operacionId,
        payload
      );
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? {
                ...c,
                operaciones: c.operaciones.map((o) =>
                  o.id === operacionId ? actualizada : o
                ),
              }
            : c
        ),
      }));
      _cacheClase(get, claseId);
      emitirCambioDiagrama('operation_updated', {
        clase_id: claseId,
        operacion: actualizada,
      });
    } catch (err) {
      if (esErrorDeRed(err) && diagrama && clase) {
        await syncQueue.encolar(diagrama.id, 'MODIFICAR_OPERACION', {
          id_operacion: operacionId > 0 ? operacionId : null,
          nombre_operacion: anteriorOp?.nombre ?? null,
          id_clase: claseId > 0 ? claseId : null,
          nombre_clase: clase.nombre,
          id_diagrama: diagrama.id,
          ...payload,
        });
        return;
      }
      set({ error: _msg(err) });
      throw err;
    }
  },

  eliminarOperacion: async (claseId, operacionId) => {
    const diagrama = get().diagrama;
    const clase = get().clases.find((c) => c.id === claseId);
    const op = clase?.operaciones.find((o) => o.id === operacionId);
    const anterior = get().clases;

    // ----------------------------------------------------------------
    // OFFLINE
    // ----------------------------------------------------------------
    if (estaOffline() && diagrama && clase) {
      set((state) => ({
        clases: state.clases.map((c) =>
          c.id === claseId
            ? {
                ...c,
                operaciones: c.operaciones.filter(
                  (o) => o.id !== operacionId
                ),
              }
            : c
        ),
        haycambiosSinGuardar: true,
      }));
      _cacheClase(get, claseId);
      await syncQueue.encolar(diagrama.id, 'ELIMINAR_OPERACION', {
        id_operacion: operacionId > 0 ? operacionId : null,
        nombre_operacion: op?.nombre ?? null,
        id_clase: claseId > 0 ? claseId : null,
        nombre_clase: clase.nombre,
        id_diagrama: diagrama.id,
      });
      return;
    }

    set((state) => ({
      clases: state.clases.map((c) =>
        c.id === claseId
          ? {
              ...c,
              operaciones: c.operaciones.filter((o) => o.id !== operacionId),
            }
          : c
      ),
    }));
    try {
      await diagramasApi.eliminarOperacion(operacionId);
      _cacheClase(get, claseId);
      emitirCambioDiagrama('operation_deleted', {
        clase_id: claseId,
        id: operacionId,
      });
    } catch (err) {
      if (esErrorDeRed(err) && diagrama && clase) {
        await syncQueue.encolar(diagrama.id, 'ELIMINAR_OPERACION', {
          id_operacion: operacionId > 0 ? operacionId : null,
          nombre_operacion: op?.nombre ?? null,
          id_clase: claseId > 0 ? claseId : null,
          nombre_clase: clase.nombre,
          id_diagrama: diagrama.id,
        });
        return;
      }
      set({ clases: anterior, error: _msg(err) });
      throw err;
    }
  },

  // ------------------------------------------------------------------
  // Relaciones
  // ------------------------------------------------------------------
  crearRelacion: async (payload) => {
    const diagrama = get().diagrama;
    if (!diagrama) throw new Error('No hay diagrama cargado');

    // ----------------------------------------------------------------
    // OFFLINE: crear relación local con id temporal + encolar
    // ----------------------------------------------------------------
    if (estaOffline()) {
      return _crearRelacionOffline(set, get, diagrama, payload);
    }

    set({ isSaving: true, error: null });
    try {
      const relacion = await diagramasApi.crearRelacion(diagrama.id, payload);
      set((state) => ({
        relaciones: [...state.relaciones, relacion],
        isSaving: false,
      }));
      _cacheRelaciones(get);
      emitirCambioDiagrama('relation_created', relacion as unknown as Record<string, unknown>);
      return relacion;
    } catch (err) {
      // Backend caído (pero el navegador "online") → degradar a offline.
      // ANTES esto lanzaba el error y la relación moría: era el hueco
      // offline que faltaba (crear clases sí se degradaba, crear relación no).
      if (esErrorDeRed(err)) {
        set({ isSaving: false });
        return _crearRelacionOffline(set, get, diagrama, payload);
      }
      set({ isSaving: false, error: _msg(err) });
      throw err;
    }
  },

  actualizarRelacion: async (id, payload) => {
    const diagrama = get().diagrama;
    const anteriorRel = get().relaciones.find((r) => r.id === id);

    // ----------------------------------------------------------------
    // OFFLINE
    // ----------------------------------------------------------------
    if (estaOffline() && diagrama && anteriorRel) {
      const actualizada: RelacionUML = { ...anteriorRel, ...payload };
      set((state) => ({
        relaciones: state.relaciones.map((r) =>
          r.id === id ? actualizada : r
        ),
        haycambiosSinGuardar: true,
      }));
      _cacheRelaciones(get);
      const claseOrigen = get().clases.find(
        (c) => c.id === actualizada.id_clase_origen
      );
      const claseDestino = get().clases.find(
        (c) => c.id === actualizada.id_clase_destino
      );
      await syncQueue.encolar(diagrama.id, 'MODIFICAR_RELACION', {
        id_relacion: id > 0 ? id : null,
        id_diagrama: diagrama.id,
        id_clase_origen: actualizada.id_clase_origen > 0 ? actualizada.id_clase_origen : null,
        id_clase_destino: actualizada.id_clase_destino > 0 ? actualizada.id_clase_destino : null,
        clase_origen_nombre: claseOrigen?.nombre ?? null,
        clase_destino_nombre: claseDestino?.nombre ?? null,
        tipo_relacion: actualizada.tipo_relacion,
        ...payload,
      });
      return;
    }

    try {
      const actualizada = await diagramasApi.actualizarRelacion(id, payload);
      set((state) => ({
        relaciones: state.relaciones.map((r) =>
          r.id === id ? actualizada : r
        ),
      }));
      _cacheRelaciones(get);
      emitirCambioDiagrama('relation_updated', actualizada as unknown as Record<string, unknown>);
    } catch (err) {
      if (esErrorDeRed(err) && diagrama && anteriorRel) {
        // Backend caído → degradar a offline: aplicar localmente el cambio
        // (antes solo se encolaba y la UI no reflejaba la edición) + encolar.
        const actualizadaLocal: RelacionUML = { ...anteriorRel, ...payload };
        set((state) => ({
          relaciones: state.relaciones.map((r) =>
            r.id === id ? actualizadaLocal : r
          ),
          haycambiosSinGuardar: true,
        }));
        _cacheRelaciones(get);
        await syncQueue.encolar(diagrama.id, 'MODIFICAR_RELACION', {
          id_relacion: id > 0 ? id : null,
          id_diagrama: diagrama.id,
          id_clase_origen: anteriorRel.id_clase_origen > 0 ? anteriorRel.id_clase_origen : null,
          id_clase_destino: anteriorRel.id_clase_destino > 0 ? anteriorRel.id_clase_destino : null,
          clase_origen_nombre:
            get().clases.find((c) => c.id === anteriorRel.id_clase_origen)?.nombre ?? null,
          clase_destino_nombre:
            get().clases.find((c) => c.id === anteriorRel.id_clase_destino)?.nombre ?? null,
          tipo_relacion: anteriorRel.tipo_relacion,
          ...payload,
        });
        return;
      }
      set({ error: _msg(err) });
      throw err;
    }
  },

  eliminarRelacion: async (id) => {
    const diagrama = get().diagrama;
    const anterior = get().relaciones;
    const rel = anterior.find((r) => r.id === id);

    // ----------------------------------------------------------------
    // OFFLINE
    // ----------------------------------------------------------------
    if (estaOffline() && diagrama && rel) {
      set((state) => ({
        relaciones: state.relaciones.filter((r) => r.id !== id),
        seleccion:
          state.seleccion?.tipo === 'relacion' && state.seleccion.id === id
            ? null
            : state.seleccion,
        haycambiosSinGuardar: true,
      }));
      _cacheRelaciones(get);
      await syncQueue.encolar(diagrama.id, 'ELIMINAR_RELACION', {
        id_relacion: id > 0 ? id : null,
        id_diagrama: diagrama.id,
        id_clase_origen: rel.id_clase_origen > 0 ? rel.id_clase_origen : null,
        id_clase_destino: rel.id_clase_destino > 0 ? rel.id_clase_destino : null,
        clase_origen_nombre:
          get().clases.find((c) => c.id === rel.id_clase_origen)?.nombre ?? null,
        clase_destino_nombre:
          get().clases.find((c) => c.id === rel.id_clase_destino)?.nombre ?? null,
        tipo_relacion: rel.tipo_relacion,
      });
      return;
    }

    set((state) => ({
      relaciones: state.relaciones.filter((r) => r.id !== id),
      seleccion:
        state.seleccion?.tipo === 'relacion' && state.seleccion.id === id
          ? null
          : state.seleccion,
    }));
    try {
      await diagramasApi.eliminarRelacion(id);
      _cacheRelaciones(get);
      emitirCambioDiagrama('relation_deleted', { id });
    } catch (err) {
      if (esErrorDeRed(err) && diagrama && rel) {
        await syncQueue.encolar(diagrama.id, 'ELIMINAR_RELACION', {
          id_relacion: id > 0 ? id : null,
          id_diagrama: diagrama.id,
          id_clase_origen: rel.id_clase_origen > 0 ? rel.id_clase_origen : null,
          id_clase_destino: rel.id_clase_destino > 0 ? rel.id_clase_destino : null,
          clase_origen_nombre:
            get().clases.find((c) => c.id === rel.id_clase_origen)?.nombre ?? null,
          clase_destino_nombre:
            get().clases.find((c) => c.id === rel.id_clase_destino)?.nombre ?? null,
          tipo_relacion: rel.tipo_relacion,
        });
        return;
      }
      set({ relaciones: anterior, error: _msg(err) });
      throw err;
    }
  },

  // ------------------------------------------------------------------
  // Interfaces
  // ------------------------------------------------------------------
  crearInterfaz: async (payload) => {
    const diagrama = get().diagrama;
    if (!diagrama) throw new Error('No hay diagrama cargado');

    const interfaz = await diagramasApi.crearInterfaz(diagrama.id, payload);
    set((state) => ({ interfaces: [...state.interfaces, interfaz] }));
    emitirCambioDiagrama('interface_created', interfaz as unknown as Record<string, unknown>);
    return interfaz;
  },

  actualizarInterfaz: async (id, payload) => {
    const actualizada = await diagramasApi.actualizarInterfaz(id, payload);
    set((state) => ({
      interfaces: state.interfaces.map((i) =>
        i.id === id ? actualizada : i
      ),
    }));
    emitirCambioDiagrama('interface_updated', actualizada as unknown as Record<string, unknown>);
  },

  eliminarInterfaz: async (id) => {
    const anterior = get().interfaces;
    set((state) => ({
      interfaces: state.interfaces.filter((i) => i.id !== id),
    }));
    try {
      await diagramasApi.eliminarInterfaz(id);
      emitirCambioDiagrama('interface_deleted', { id });
    } catch (err) {
      set({ interfaces: anterior, error: _msg(err) });
      throw err;
    }
  },

  // ------------------------------------------------------------------
  // Cambios remotos (desde WebSocket)
  // ------------------------------------------------------------------
  aplicarClaseRemota: (clase) => {
    set((state) => ({
      clases: state.clases.some((c) => c.id === clase.id)
        ? state.clases.map((c) => (c.id === clase.id ? clase : c))
        : [...state.clases, clase],
    }));
    // Mantener la copia offline al día
    void diagramaLocalRepo.guardarClase(clase);
  },

  aplicarClaseEliminada: (claseId) => {
    set((state) => ({
      clases: state.clases.filter((c) => c.id !== claseId),
      relaciones: state.relaciones.filter(
        (r) => r.id_clase_origen !== claseId && r.id_clase_destino !== claseId
      ),
    }));
    void diagramaLocalRepo.eliminarClase(claseId);
  },

  aplicarRelacionRemota: (relacion) => {
    set((state) => ({
      relaciones: state.relaciones.some((r) => r.id === relacion.id)
        ? state.relaciones.map((r) =>
            r.id === relacion.id ? relacion : r
          )
        : [...state.relaciones, relacion],
    }));
    void diagramaLocalRepo.guardarRelacion(relacion);
  },

  aplicarRelacionEliminada: (relacionId) => {
    set((state) => ({
      relaciones: state.relaciones.filter((r) => r.id !== relacionId),
    }));
    void diagramaLocalRepo.eliminarRelacion(relacionId);
  },

  aplicarAtributoRemota: (claseId, atributo) =>
    set((state) => ({
      clases: state.clases.map((c) => {
        if (c.id !== claseId) return c;
        const existe = c.atributos.some((a) => a.id === atributo.id);
        return {
          ...c,
          atributos: existe
            ? c.atributos.map((a) => (a.id === atributo.id ? atributo : a))
            : [...c.atributos, atributo].sort((x, y) => x.orden - y.orden),
        };
      }),
    })),

  aplicarAtributoEliminada: (claseId, atributoId) =>
    set((state) => ({
      clases: state.clases.map((c) =>
        c.id === claseId
          ? {
              ...c,
              atributos: c.atributos.filter((a) => a.id !== atributoId),
            }
          : c
      ),
    })),

  aplicarOperacionRemota: (claseId, operacion) =>
    set((state) => ({
      clases: state.clases.map((c) => {
        if (c.id !== claseId) return c;
        const existe = c.operaciones.some((o) => o.id === operacion.id);
        return {
          ...c,
          operaciones: existe
            ? c.operaciones.map((o) =>
                o.id === operacion.id ? operacion : o
              )
            : [...c.operaciones, operacion].sort(
                (x, y) => x.orden - y.orden
              ),
        };
      }),
    })),

  aplicarOperacionEliminada: (claseId, operacionId) =>
    set((state) => ({
      clases: state.clases.map((c) =>
        c.id === claseId
          ? {
              ...c,
              operaciones: c.operaciones.filter((o) => o.id !== operacionId),
            }
          : c
      ),
    })),

  aplicarInterfazRemota: (interfaz) =>
    set((state) => ({
      interfaces: state.interfaces.some((i) => i.id === interfaz.id)
        ? state.interfaces.map((i) =>
            i.id === interfaz.id ? interfaz : i
          )
        : [...state.interfaces, interfaz],
    })),

  aplicarInterfazEliminada: (interfazId) =>
    set((state) => ({
      interfaces: state.interfaces.filter((i) => i.id !== interfazId),
    })),

  // ------------------------------------------------------------------
  // Utilidades
  // ------------------------------------------------------------------
  getClase: (id) => get().clases.find((c) => c.id === id),
  limpiarError: () => set({ error: null }),
}));

// ======================================================================
// Helper
// ======================================================================
function _msg(err: unknown): string {
  if (err instanceof ApiError) return err.detail;
  if (err instanceof Error) return err.message;
  return 'Error inesperado';
}