// src/features/intercambio/ExportModal.tsx
/**
 * Modal para exportar el diagrama a XMI/XML.
 *
 * Envía la petición al backend, obtiene la URL de descarga y muestra un
 * enlace + botón para descargar directamente.
 */

import { useState } from 'react';

import Button from '@/components/Button';
import Modal from '@/components/Modal';
import { intercambioApi, type FormatoIntercambio } from '@/api';
import { toast } from '@/store';

// ======================================================================
// Tipos
// ======================================================================
interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  diagramaId: number;
}

// ======================================================================
// Componente
// ======================================================================
export function ExportModal({ open, onClose, diagramaId }: ExportModalProps) {
  const [formato, setFormato] = useState<FormatoIntercambio>('XMI');
  const [exportando, setExportando] = useState(false);
  const [urlDescarga, setUrlDescarga] = useState<string | null>(null);
  const [nombreArchivo, setNombreArchivo] = useState<string>('');
  const [descargando, setDescargando] = useState(false);

  const handleExportar = async () => {
    setExportando(true);
    setUrlDescarga(null);
    try {
      const resultado = await intercambioApi.exportar(diagramaId, formato);
      setUrlDescarga(resultado.download_url);
      setNombreArchivo(resultado.exportacion?.ruta_archivo || '');
      toast.success('Diagrama exportado');

      // Descarga directa automática (sin abrir pestañas)
      try {
        await intercambioApi.descargarArchivo(
          resultado.download_url,
          resultado.exportacion?.ruta_archivo
        );
      } catch {
        // Si la descarga automática falla, el usuario puede usar el botón
        toast.error('No se pudo iniciar la descarga automática; use el botón');
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudo exportar'
      );
    } finally {
      setExportando(false);
    }
  };

  const handleDescargar = async () => {
    if (!urlDescarga) return;
    setDescargando(true);
    try {
      await intercambioApi.descargarArchivo(urlDescarga, nombreArchivo);
      toast.success('Descarga iniciada');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al descargar');
    } finally {
      setDescargando(false);
    }
  };

  const handleClose = () => {
    setUrlDescarga(null);
    setNombreArchivo('');
    setFormato('XMI');
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Exportar diagrama"
      description="Generá un archivo XMI/XML a partir del diagrama actual."
      footer={
        <>
          <Button variant="ghost" onClick={handleClose} disabled={exportando}>
            Cerrar
          </Button>
          {urlDescarga && (
            <Button
              variant="primary"
              onClick={() => void handleDescargar()}
              loading={descargando}
            >
              Descargar
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => void handleExportar()}
            loading={exportando}
          >
            Exportar
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label-base">Formato</label>
          <select
            value={formato}
            onChange={(e) => setFormato(e.target.value as FormatoIntercambio)}
            className="input-base"
            disabled={exportando}
          >
            <option value="XMI">XMI (recomendado)</option>
            <option value="XML">XML</option>
            <option value="EA">XMI 1.1 (Enterprise Architect)</option>
          </select>
        </div>

        {urlDescarga && (
          <div className="rounded border border-success/30 bg-success/10 p-3">
            <p className="text-sm font-medium text-success">
              ✓ Exportación lista — el archivo se está descargando
            </p>
            <p className="mt-1 break-all text-xs text-surface-400">
              {nombreArchivo || urlDescarga}
            </p>
            {descargando ? (
              <p className="mt-2 text-xs font-medium text-brand-400">
                Preparando descarga…
              </p>
            ) : (
              <button
                type="button"
                onClick={() => void handleDescargar()}
                className="mt-2 inline-block text-xs font-medium text-brand-400 hover:text-brand-300"
              >
                Descargar de nuevo →
              </button>
            )}
          </div>
        )}

        <p className="text-xs text-surface-500">
          El archivo se genera del diagrama completo: clases, atributos,
          operaciones, interfaces y relaciones.
        </p>
      </div>
    </Modal>
  );
}

export default ExportModal;