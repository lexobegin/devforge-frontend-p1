// src/features/diagrama-editor/ai-assistant/AIEstadoBadge.tsx
/**
 * Badge con el modo actual de la IA (online / offline).
 *
 * Consulta `GET /api/v1/ia/estado` al montar y cuando cambia la conexión
 * del navegador (online/offline). Modos:
 *  - "nube"   → verde: usa el proveedor en la nube (AI_API_KEY + internet).
 *  - "local"  → ámbar: usa Ollama local (offline, gratuito, sin clave).
 *  - "interno"→ gris: parsers heurísticos locales sin IA real.
 */

import { useCallback, useEffect, useState } from 'react';

import { iaApi, type EstadoIA } from '@/api';

const ESTILO_MODO: Record<
  string,
  { clase: string; texto: (e: EstadoIA) => string }
> = {
  nube: {
    clase: 'bg-success/15 text-success ring-success/30',
    texto: (e) => `IA online · ${e.proveedor}`,
  },
  local: {
    clase: 'bg-warning/15 text-warning ring-warning/30',
    texto: (e) => `IA local · ${e.modelo_texto ?? 'ollama'}`,
  },
  interno: {
    clase: 'bg-surface-700/40 text-surface-300 ring-surface-600/40',
    texto: () => 'IA interna (sin proveedor)',
  },
};

export function AIEstadoBadge() {
  const [estado, setEstado] = useState<EstadoIA | null>(null);

  const cargar = useCallback(async () => {
    try {
      setEstado(await iaApi.estado());
    } catch {
      setEstado(null);
    }
  }, []);

  useEffect(() => {
    void cargar();

    // Recargar cuando cambie la conectividad del navegador
    const onOnline = () => window.setTimeout(() => void cargar(), 800);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOnline);
    };
  }, [cargar]);

  if (!estado) return null;

  const estilo = ESTILO_MODO[estado.modo] ?? ESTILO_MODO.interno;

  return (
    <span
      title={
        estado.modo === 'nube'
          ? `Conectado a ${estado.proveedor} (${estado.detalle}). Con API key e internet.`
          : estado.modo === 'local'
            ? 'Sin clave de nube o sin internet: se usa la IA local (Ollama, gratuita).'
            : 'Sin proveedor de IA: se usan los parsers internos (funciona offline, calidad básica).'
      }
      className={[
        'rounded px-2 py-0.5 text-[10px] font-semibold ring-1',
        estilo.clase,
      ].join(' ')}
    >
      {estilo.texto(estado)}
    </span>
  );
}

export default AIEstadoBadge;
