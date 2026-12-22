// src/features/proyectos/components/MiembrosProyectoModal.tsx
/**
 * Modal para gestionar los miembros de un proyecto.
 *
 * - Lista los miembros actuales con su rol.
 * - Permite al PROPIETARIO cambiar roles y quitar miembros.
 * - Permite agregar un nuevo miembro con un SELECTOR CON BUSCADOR
 *   (por nombre o email; ya NO hay que ingresar el ID a mano).
 */

import { FormEvent, useEffect, useRef, useState } from "react";

import Avatar from "@/components/Avatar";
import Button from "@/components/Button";
import Modal from "@/components/Modal";
import { useAuthStore, useProyectoStore, toast } from "@/store";
import {
  usuariosApi,
  type UsuarioBusqueda,
} from "@/api/usuariosApi";
import type { MiembroProyecto, RolEnProyecto } from "@/types";

// ======================================================================
// Tipos
// ======================================================================
interface MiembrosProyectoModalProps {
  open: boolean;
  onClose: () => void;
  proyectoId: number;
}

const ROLES: RolEnProyecto[] = ["PROPIETARIO", "EDITOR", "LECTOR"];

const ROL_LABEL: Record<RolEnProyecto, string> = {
  PROPIETARIO: "Propietario",
  EDITOR: "Editor",
  LECTOR: "Lector",
};

// ======================================================================
// Componente
// ======================================================================
export function MiembrosProyectoModal({
  open,
  onClose,
  proyectoId,
}: MiembrosProyectoModalProps) {
  const proyectoActivo = useProyectoStore((s) => s.proyectoActivo);
  const cargarProyectoActivo = useProyectoStore((s) => s.cargarProyectoActivo);
  const agregarMiembro = useProyectoStore((s) => s.agregarMiembro);
  const cambiarRolMiembro = useProyectoStore((s) => s.cambiarRolMiembro);
  const quitarMiembro = useProyectoStore((s) => s.quitarMiembro);

  const usuarioActual = useAuthStore((s) => s.usuario);

  // --- Selector con buscador de usuarios ---
  const [busqueda, setBusqueda] = useState("");
  const [resultados, setResultados] = useState<UsuarioBusqueda[]>([]);
  const [seleccionado, setSeleccionado] = useState<UsuarioBusqueda | null>(
    null,
  );
  const [listaAbierta, setListaAbierta] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [modoManual, setModoManual] = useState(false);
  const [idManual, setIdManual] = useState("");

  const [rolNuevo, setRolNuevo] = useState<RolEnProyecto>("EDITOR");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const miembros = proyectoActivo?.miembros ?? [];

  // Rol del usuario actual en este proyecto
  const miMiembro = miembros.find((m) => m.id_usuario === usuarioActual?.id);
  const puedoGestionar = miMiembro?.rol_en_proyecto === "PROPIETARIO";

  const idUsuarioNuevo = seleccionado ? String(seleccionado.id) : idManual;

  // Cerrar el dropdown al hacer click fuera
  const buscadorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function onClickFuera(e: MouseEvent) {
      if (
        buscadorRef.current &&
        !buscadorRef.current.contains(e.target as Node)
      ) {
        setListaAbierta(false);
      }
    }
    document.addEventListener("mousedown", onClickFuera);
    return () => document.removeEventListener("mousedown", onClickFuera);
  }, []);

  // Cargar miembros al abrir
  /*useEffect(() => {
    if (open && proyectoId) {
      void cargarProyectoActivo(proyectoId);
    }
  }, [open, proyectoId, cargarProyectoActivo]);*/
  useEffect(() => {
    if (!open || !proyectoId) return;
    void cargarProyectoActivo(proyectoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, proyectoId]);

  // ------------------------------------------------------------------
  // Búsqueda de usuarios (debounce 300 ms) para el selector con buscador
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!open) return;

    const termino = busqueda.trim();
    if (modoManual || termino.length < 2) {
      setResultados([]);
      setListaAbierta(false);
      return;
    }

    let cancelada = false;
    const t = window.setTimeout(async () => {
      setBuscando(true);
      try {
        const items = await usuariosApi.buscar(termino, 20);
        if (cancelada) return;
        // Excluir los que ya son miembros del proyecto
        const idsMiembros = new Set(
          (proyectoActivo?.miembros ?? []).map((m) => m.id_usuario),
        );
        setResultados(items.filter((u) => !idsMiembros.has(u.id)));
        setListaAbierta(true);
      } catch (err) {
        // Si el endpoint de búsqueda no está disponible (backend viejo),
        // ofrecemos el ingreso manual de ID como fallback.
        if (!cancelada) {
          setResultados([]);
          setModoManual(true);
        }
      } finally {
        if (!cancelada) setBuscando(false);
      }
    }, 300);

    return () => {
      cancelada = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busqueda, open, modoManual]);

  // ------------------------------------------------------------------
  // Agregar miembro
  // ------------------------------------------------------------------
  async function handleAgregar(e: FormEvent) {
    e.preventDefault();
    if (isLoading) return;

    const id = parseInt(idUsuarioNuevo, 10);
    if (!id || id <= 0) {
      setError("Buscá y seleccioná un usuario de la lista");
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      await agregarMiembro(proyectoId, {
        id_usuario: id,
        rol_en_proyecto: rolNuevo,
      });
      toast.success("Miembro agregado");
      setSeleccionado(null);
      setBusqueda("");
      setIdManual("");
      setRolNuevo("EDITOR");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo agregar el miembro",
      );
    } finally {
      setIsLoading(false);
    }
  }

  // ------------------------------------------------------------------
  // Cambiar rol
  // ------------------------------------------------------------------
  async function handleCambiarRol(miembroId: number, nuevoRol: RolEnProyecto) {
    try {
      await cambiarRolMiembro(proyectoId, miembroId, nuevoRol);
      toast.success("Rol actualizado");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "No se pudo cambiar el rol",
      );
    }
  }

  // ------------------------------------------------------------------
  // Quitar miembro
  // ------------------------------------------------------------------
  async function handleQuitar(miembro: MiembroProyecto) {
    const esYoMismo = miembro.id_usuario === usuarioActual?.id;
    const mensaje = esYoMismo
      ? "¿Seguro que querés salir del proyecto?"
      : `¿Quitar a este miembro del proyecto?`;

    if (!window.confirm(mensaje)) return;

    try {
      await quitarMiembro(proyectoId, miembro.id);
      toast.success(esYoMismo ? "Saliste del proyecto" : "Miembro quitado");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "No se pudo quitar al miembro",
      );
    }
  }

  // ------------------------------------------------------------------
  // Render
  // ------------------------------------------------------------------
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Miembros del proyecto"
      description="Gestioná quién puede colaborar en este proyecto."
      size="lg"
    >
      {/* -------- Lista de miembros -------- */}
      <div className="space-y-2">
        {miembros.length === 0 && (
          <p className="text-sm text-surface-400">Sin miembros cargados…</p>
        )}

        {miembros.map((m) => {
          const esYo = m.id_usuario === usuarioActual?.id;
          const esPropietario = m.rol_en_proyecto === "PROPIETARIO";
          const nombre =
            m.usuario?.nombre_completo ?? `Usuario #${m.id_usuario}`;

          return (
            <div
              key={m.id}
              className="flex items-center gap-3 rounded-md border border-surface-800 bg-surface-900/40 p-3"
            >
              <Avatar id={m.id_usuario} nombre={nombre} size="md" />

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-surface-100">
                  {nombre}{" "}
                  {esYo && <span className="text-surface-500">(vos)</span>}
                </p>
                {m.usuario?.email && (
                  <p className="truncate text-xs text-surface-500">
                    {m.usuario.email}
                  </p>
                )}
              </div>

              {/* Rol: select si puedo gestionar, texto si no */}
              {puedoGestionar && !esPropietario ? (
                <select
                  value={m.rol_en_proyecto}
                  onChange={(e) =>
                    void handleCambiarRol(m.id, e.target.value as RolEnProyecto)
                  }
                  className="input-base h-8 w-32 py-0 text-xs"
                >
                  {ROLES.filter((r) => r !== "PROPIETARIO").map((r) => (
                    <option key={r} value={r}>
                      {ROL_LABEL[r]}
                    </option>
                  ))}
                </select>
              ) : (
                <span
                  className={[
                    "rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider",
                    esPropietario
                      ? "bg-brand-600/20 text-brand-300"
                      : "bg-surface-700 text-surface-300",
                  ].join(" ")}
                >
                  {ROL_LABEL[m.rol_en_proyecto]}
                </span>
              )}

              {/* Quitar: PROPIETARIO solo si no es el propietario; otros siempre si puedo gestionar o soy yo */}
              {!esPropietario && (puedoGestionar || esYo) && (
                <button
                  type="button"
                  onClick={() => void handleQuitar(m)}
                  className="flex-shrink-0 rounded-md p-1.5 text-surface-500 hover:bg-danger/10 hover:text-danger"
                  aria-label="Quitar miembro"
                  title={esYo ? "Salir del proyecto" : "Quitar miembro"}
                >
                  <svg
                    className="h-4 w-4"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={2}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* -------- Agregar miembro (solo PROPIETARIO) -------- */}
      {puedoGestionar && (
        <div className="mt-6 border-t border-surface-800 pt-4">
          <h3 className="mb-3 text-sm font-semibold text-surface-200">
            Agregar miembro
          </h3>

          {error && (
            <div
              role="alert"
              className="mb-3 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger"
            >
              {error}
            </div>
          )}

          <form
            onSubmit={handleAgregar}
            className="flex flex-col gap-2 sm:flex-row"
          >
            {modoManual ? (
              <input
                type="number"
                min={1}
                value={idManual}
                onChange={(e) => {
                  setIdManual(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="ID del usuario (modo manual)"
                className="input-base flex-1"
                disabled={isLoading}
              />
            ) : (
              <div className="relative flex-1" ref={buscadorRef}>
                {seleccionado ? (
                  // --- Usuario seleccionado (chip) ---
                  <div className="flex items-center justify-between gap-2 rounded-md border border-brand-500/40 bg-brand-500/10 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-surface-100">
                        {seleccionado.nombre_completo}
                      </p>
                      <p className="truncate text-xs text-surface-400">
                        {seleccionado.email}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSeleccionado(null);
                        setBusqueda("");
                      }}
                      className="rounded p-1 text-surface-400 hover:bg-surface-800 hover:text-surface-200"
                      aria-label="Cambiar usuario"
                    >
                      <svg
                        className="h-4 w-4"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M6 18L18 6M6 6l12 12"
                        />
                      </svg>
                    </button>
                  </div>
                ) : (
                  <>
                    <input
                      type="text"
                      value={busqueda}
                      onChange={(e) => {
                        setBusqueda(e.target.value);
                        if (error) setError(null);
                      }}
                      onFocus={() => {
                        if (resultados.length > 0) setListaAbierta(true);
                      }}
                      placeholder="Buscar usuario por nombre o email…"
                      className="input-base w-full"
                      disabled={isLoading}
                      autoComplete="off"
                    />
                    {buscando && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2">
                        <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-surface-600 border-t-brand-500" />
                      </span>
                    )}

                    {/* --- Dropdown de resultados --- */}
                    {listaAbierta && (
                      <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-surface-700 bg-surface-900 shadow-xl">
                        {resultados.length === 0 ? (
                          <p className="px-3 py-2 text-xs text-surface-500">
                            Sin resultados para “{busqueda}”
                          </p>
                        ) : (
                          resultados.map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => {
                                setSeleccionado(u);
                                setListaAbierta(false);
                                setBusqueda("");
                              }}
                              className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-800"
                            >
                              <Avatar
                                id={u.id}
                                nombre={u.nombre_completo}
                                size="sm"
                              />
                              <span className="min-w-0">
                                <span className="block truncate text-sm text-surface-100">
                                  {u.nombre_completo}
                                </span>
                                <span className="block truncate text-xs text-surface-500">
                                  {u.email}
                                </span>
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <select
              value={rolNuevo}
              onChange={(e) => setRolNuevo(e.target.value as RolEnProyecto)}
              className="input-base sm:w-32"
              disabled={isLoading}
            >
              {ROLES.filter((r) => r !== "PROPIETARIO").map((r) => (
                <option key={r} value={r}>
                  {ROL_LABEL[r]}
                </option>
              ))}
            </select>

            <Button
              type="submit"
              variant="primary"
              loading={isLoading}
              disabled={!idUsuarioNuevo}
            >
              Agregar
            </Button>
          </form>

          <p className="mt-2 text-xs text-surface-500">
            Buscá al usuario por nombre o email y seleccionálo de la lista.
            {puedoGestionar && !modoManual && (
              <>
                {" "}
                <button
                  type="button"
                  onClick={() => setModoManual(true)}
                  className="text-brand-400 underline-offset-2 hover:underline"
                >
                  Ingresar ID manualmente
                </button>
              </>
            )}
            {modoManual && (
              <>
                {" "}
                <button
                  type="button"
                  onClick={() => setModoManual(false)}
                  className="text-brand-400 underline-offset-2 hover:underline"
                >
                  Volver al buscador
                </button>
              </>
            )}
          </p>
        </div>
      )}
    </Modal>
  );
}

export default MiembrosProyectoModal;
