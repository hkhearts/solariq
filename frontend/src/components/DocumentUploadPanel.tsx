import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileImage,
  FileText,
  RefreshCw,
  Trash2,
  UploadCloud,
} from 'lucide-react';

export interface UploadOcrResponse<T = any> {
  documentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  fileUrl: string;
  extracted: T;
}

interface DocumentUploadPanelProps<T = any> {
  title: string;
  subtitle: string;
  endpoint: string;
  accept: string;
  allowedExtensions: string[];
  projectId?: string;
  accent?: 'emerald' | 'sky';
  confirmed: boolean;
  confirmLabel?: string;
  onConfirm: () => void | Promise<void>;
  onExtracted: (resp: UploadOcrResponse<T>) => void;
  onResetUpload?: () => void;
}

const MAX_BYTES = 4.5 * 1024 * 1024; // Aligned with Vercel serverless payload safety

export function DocumentUploadPanel<T = any>({
  title,
  subtitle,
  endpoint,
  accept,
  allowedExtensions,
  projectId,
  accent = 'emerald',
  confirmed,
  confirmLabel = 'Confirm & Verify Extracted Values',
  onConfirm,
  onExtracted,
  onResetUpload,
}: DocumentUploadPanelProps<T>) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [stageText, setStageText] = useState<string>('');
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [serverResult, setServerResult] = useState<UploadOcrResponse<T> | null>(null);
  const [showFullPreview, setShowFullPreview] = useState(false);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  const clearSelection = () => {
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    setSelectedFile(null);
    setLocalPreviewUrl(null);
    setClientError(null);
    setUploadError(null);
    setServerResult(null);
    setProgressPct(0);
    setStageText('');
    if (inputRef.current) inputRef.current.value = '';
    onResetUpload?.();
  };

  const handleFilePick = (file: File | undefined) => {
    setClientError(null);
    setUploadError(null);
    if (!file) return;

    const ext = `.${file.name.split('.').pop()?.toLowerCase() || ''}`;
    if (!allowedExtensions.includes(ext)) {
      setClientError(
        `Unsupported file type "${ext}". Allowed: ${allowedExtensions.join(', ').toUpperCase()}.`,
      );
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    if (file.size <= 0) {
      setClientError('Selected file appears empty (0 bytes).');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    if (file.size > MAX_BYTES) {
      setClientError(
        `File size (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the 4.5 MB limit. Please upload a lighter scan/photo.`,
      );
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    const isImage = file.type.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.bmp'].includes(ext);
    setLocalPreviewUrl(isImage ? URL.createObjectURL(file) : null);
    setSelectedFile(file);
    setServerResult(null);
  };

  const uploadAndProcess = async () => {
    if (!selectedFile || uploading) return;
    setUploading(true);
    setUploadError(null);
    setProgressPct(5);
    setStageText('Uploading document...');

    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      if (projectId) fd.append('projectId', projectId);

      const data = await new Promise<UploadOcrResponse<T>>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `/api${endpoint}`, true);
        xhr.withCredentials = true;
        xhr.timeout = 45000;

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            const pct = Math.min(85, Math.max(10, Math.round((evt.loaded / evt.total) * 85)));
            setProgressPct(pct);
            if (pct >= 80) setStageText('Preprocessing & running OCR extraction...');
          }
        };

        xhr.onload = () => {
          setProgressPct(100);
          let parsed: any = {};
          try {
            parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
          } catch {
            parsed = { error: xhr.responseText || 'Unexpected server response' };
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve(parsed as UploadOcrResponse<T>);
          } else {
            reject(new Error(parsed?.error || `Upload failed (${xhr.status})`));
          }
        };

        xhr.onerror = () => reject(new Error('Network interruption while uploading document. Please retry.'));
        xhr.ontimeout = () => reject(new Error('OCR extraction timed out. You may retry or enter values manually.'));
        xhr.send(fd);
      });

      setServerResult(data);
      setStageText('Extraction complete');
      onExtracted(data);
    } catch (err) {
      setUploadError((err as Error).message);
      setStageText('');
      setProgressPct(0);
    } finally {
      setUploading(false);
    }
  };

  const extInfo = (serverResult?.extracted || {}) as {
    extractionMethod?: string;
    ocrStatus?: string;
    confidenceScore?: number;
    preprocessed?: boolean;
    missingFields?: string[];
    confidenceNote?: string;
    rawTextPreview?: string;
  };

  const previewUrl = serverResult?.fileUrl || localPreviewUrl;
  const isImagePreview = Boolean(
    selectedFile?.type.startsWith('image/') ||
      serverResult?.mimeType?.startsWith('image/') ||
      /\.(png|jpg|jpeg|webp|bmp|tif|tiff)$/i.test(serverResult?.fileName || selectedFile?.name || ''),
  );

  const borderAccent = accent === 'sky' ? 'border-signal-600/40 bg-signal-600/5' : 'border-emerald-500/40 bg-emerald-500/5';
  const iconAccent = accent === 'sky' ? 'text-signal-600 dark:text-signal-400' : 'text-emerald-600 dark:text-emerald-400';

  return (
    <div className="space-y-4">
      <div className={`rounded-xl border border-dashed ${borderAccent} p-5 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <UploadCloud className={`h-6 w-6 ${iconAccent} shrink-0 mt-0.5`} />
            <div>
              <p className="text-sm font-semibold text-ink-text">
                {selectedFile ? `Selected: ${selectedFile.name}` : title}
              </p>
              <p className="text-xs text-ink-muted">{subtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="btn-secondary text-xs cursor-pointer">
              {selectedFile ? 'Replace File' : 'Select Image / Doc'}
              <input
                ref={inputRef}
                type="file"
                accept={accept}
                disabled={uploading}
                onChange={(e) => handleFilePick(e.target.files?.[0])}
                className="hidden"
              />
            </label>
            {selectedFile && !uploading && (
              <button
                type="button"
                onClick={clearSelection}
                className="btn-outline text-xs text-rose-600 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            )}
          </div>
        </div>

        {clientError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{clientError}</span>
          </div>
        )}

        {selectedFile && (
          <div className="rounded-xl border border-line bg-ink-surface p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              {isImagePreview && previewUrl ? (
                <button
                  type="button"
                  onClick={() => setShowFullPreview((p) => !p)}
                  className="group relative h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-line bg-ink-mist"
                  title="Click to toggle preview"
                >
                  <img src={previewUrl} alt={selectedFile.name} className="h-full w-full object-cover" />
                  <span className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity text-[11px] text-white">
                    <Eye className="h-3.5 w-3.5 mr-1" /> View
                  </span>
                </button>
              ) : (
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-line bg-ink-mist">
                  <FileText className="h-6 w-6 text-ink-muted" />
                </div>
              )}

              <div className="min-w-0 space-y-1">
                <p className="truncate text-xs font-semibold text-ink-text">{selectedFile.name}</p>
                <p className="text-[11px] text-ink-faint">
                  {selectedFile.type || 'document'} • {(selectedFile.size / 1024).toFixed(1)} KB
                </p>
                {uploading && (
                  <div className="space-y-1 pt-1 w-56 max-w-full">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink-mist">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-200"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300">{stageText} ({progressPct}%)</p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isImagePreview && previewUrl && (
                <button
                  type="button"
                  onClick={() => setShowFullPreview((p) => !p)}
                  className="btn-outline text-xs py-2"
                >
                  <FileImage className="h-3.5 w-3.5" />
                  {showFullPreview ? 'Hide Preview' : 'Inspect Image'}
                </button>
              )}
              <button
                type="button"
                disabled={uploading}
                onClick={uploadAndProcess}
                className="btn-primary text-xs py-2"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${uploading ? 'animate-spin' : ''}`} />
                {uploading ? 'Processing OCR...' : serverResult ? 'Re-Run OCR' : 'Upload & Extract OCR'}
              </button>
            </div>
          </div>
        )}

        {showFullPreview && isImagePreview && previewUrl && (
          <div className="rounded-xl border border-line bg-ink p-3">
            <img
              src={previewUrl}
              alt={selectedFile?.name || 'Uploaded preview'}
              className="max-h-80 mx-auto rounded-lg object-contain"
            />
          </div>
        )}
      </div>

      {uploadError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{uploadError}</span>
          </div>
          {selectedFile && !uploading && (
            <button type="button" onClick={uploadAndProcess} className="btn-secondary text-xs py-1.5">
              Retry Upload
            </button>
          )}
        </div>
      )}

      {serverResult && (
        <div className="rounded-xl border border-signal-600/30 bg-signal-600/10 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="badge-sky">Method: {extInfo.extractionMethod || 'ocr'}</span>
              {typeof extInfo.confidenceScore === 'number' && (
                <span className={extInfo.confidenceScore >= 75 ? 'badge-emerald' : 'badge-amber'}>
                  Confidence: {extInfo.confidenceScore}%{extInfo.preprocessed ? ' (Preprocessed)' : ''}
                </span>
              )}
              {serverResult.fileUrl && (
                <a
                  href={serverResult.fileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] font-semibold text-signal-700 dark:text-signal-300 underline hover:opacity-80"
                >
                  Open Stored File
                </a>
              )}
            </div>
            {confirmed ? (
              <span className="badge-emerald">
                <CheckCircle2 className="h-3 w-3" /> User Verified
              </span>
            ) : (
              <span className="badge-amber">Review &amp; Verify Extracted Fields Below</span>
            )}
          </div>

          {extInfo.confidenceNote && <p className="text-xs text-ink-text">{extInfo.confidenceNote}</p>}

          {Array.isArray(extInfo.missingFields) && extInfo.missingFields.length > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-800 dark:text-amber-200">
              Fields requiring manual entry/verification: <span className="font-mono">{extInfo.missingFields.join(', ')}</span>
            </div>
          )}

          {extInfo.rawTextPreview && (
            <details className="text-xs">
              <summary className="cursor-pointer text-signal-700 dark:text-signal-300 font-semibold">View raw extracted text snippet</summary>
              <pre className="mt-2 max-h-36 overflow-y-auto rounded border border-line bg-ink-mist p-2.5 font-mono text-[11px] text-ink-muted whitespace-pre-wrap">
                {extInfo.rawTextPreview}
              </pre>
            </details>
          )}

          {!confirmed && (
            <button type="button" onClick={onConfirm} className="btn-primary text-xs py-2">
              <CheckCircle2 className="h-4 w-4" />
              {confirmLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
