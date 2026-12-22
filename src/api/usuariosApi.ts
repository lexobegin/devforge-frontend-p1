// src/api/usuariosApi.ts
import { http } from './httpClient';
import type { PaginatedResponse, Usuario } from '@/types';

export interface UsuariosQuery {
  skip?: number;
  limit?: number;
  solo_activos?: boolean;
}

/** Resultado mínimo del buscador de usuarios (agregar miembros). */
export interface UsuarioBusqueda {
  id: number;
  nombre_completo: string;
  email: string;
  activo: boolean;
}

export const usuariosApi = {
  /** Lista usuarios (solo ADMIN en el backend). */
  listar(params: UsuariosQuery = {}): Promise<PaginatedResponse<Usuario>> {
    return http.get<PaginatedResponse<Usuario>>('/usuarios', { params });
  },

  /**
   * Busca usuarios por nombre o email (parcial, case-insensitive).
   * Disponible para cualquier usuario autenticado: la usa el selector
   * con buscador al agregar miembros a un proyecto.
   */
  buscar(q: string, limit = 20): Promise<UsuarioBusqueda[]> {
    return http.get<UsuarioBusqueda[]>('/usuarios/buscar', {
      params: { q, limit },
    });
  },
};