import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StatusBadge } from '@/components/status-badge';
import { ApiError } from '@/lib/api';
import { messageForProblem } from '@/lib/error-catalog';
import {
  createAttachment,
  deleteAttachment,
  fetchAttachments,
  fetchDownloadUrl,
  uploadToS3,
  type AttachmentMeta,
} from './attachments-api';

/** FR-121 allow-list, mirrored client-side for early feedback only — the
 *  server re-validates before presigning and the Lambda verifies content. */
const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/heic',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
  'text/csv',
]);

/** Browsers leave File.type empty for some types (HEIC, CSV on Windows). */
const EXT_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  heic: 'image/heic',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  csv: 'text/csv',
};

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.heic,.docx,.xlsx,.txt,.csv';
const MAX_BYTES = 26_214_400; // 25 MB (FR-121)

const TYPE_LABELS: Record<string, string> = {
  'application/pdf': 'PDF',
  'image/png': 'PNG',
  'image/jpeg': 'JPG',
  'image/heic': 'HEIC',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  'text/plain': 'TXT',
  'text/csv': 'CSV',
};

function contentTypeFor(file: File): string | null {
  if (ALLOWED_MIME.has(file.type)) return file.type;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXT_MIME[ext] ?? null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface UploadState {
  key: number;
  name: string;
  progress: number; // 0..1
  error?: string;
}

/**
 * Attachment panel (P5-05, FR-120–123, D§12): upload via drag-drop or file
 * picker → upload intent → direct-to-S3 presigned PUT with progress →
 * "Scanning…" until the sweep job (P5-03) folds the verdict in (the list
 * polls while anything is PENDING). Download only when CLEAN (server
 * enforces — the button state is UX, not authz); delete is confirm-guarded
 * and HR/App Admin only (canEdit).
 */
export function AttachmentsPanel({
  assetId,
  canEdit,
  context = 'ASSET',
}: {
  assetId: string;
  canEdit: boolean;
  /** DECOMMISSION marks receipts/certificates from the P8-02 workflow. */
  context?: 'ASSET' | 'DECOMMISSION';
}) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadKey = useRef(0);

  const query = useQuery({
    queryKey: ['attachments', assetId],
    queryFn: () => fetchAttachments(assetId),
    // Poll while any file is awaiting its scan verdict (P5-03 sweep).
    refetchInterval: (q) => (q.state.data?.some((a) => a.scanStatus === 'PENDING') ? 4000 : false),
  });

  const patchUpload = (key: number, patch: Partial<UploadState>): void => {
    setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...patch } : u)));
  };

  const startUpload = async (file: File): Promise<void> => {
    const key = ++uploadKey.current;
    setUploads((list) => [...list, { key, name: file.name, progress: 0 }]);
    try {
      const contentType = contentTypeFor(file);
      if (!contentType) throw new Error('This file type is not allowed.');
      if (file.size > MAX_BYTES) throw new Error('Files must be 25 MB or smaller.');
      const intent = await createAttachment(assetId, {
        filename: file.name,
        contentType,
        sizeBytes: file.size,
        context,
      });
      await uploadToS3(intent.upload.url, file, intent.upload.headers['Content-Type'], (f) =>
        patchUpload(key, { progress: f }),
      );
      setUploads((list) => list.filter((u) => u.key !== key));
      await queryClient.invalidateQueries({ queryKey: ['attachments', assetId] });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? messageForProblem(err.problem)
          : err instanceof Error
            ? err.message
            : 'Upload failed.';
      patchUpload(key, { error: message });
    }
  };

  const addFiles = (files: FileList | File[]): void => {
    for (const file of Array.from(files)) void startUpload(file);
  };

  const download = useMutation({
    mutationFn: (id: string) => fetchDownloadUrl(id),
    onMutate: () => setActionError(null),
    onSuccess: ({ url }) => {
      // Presigned GET carries attachment disposition (P5-04); a transient
      // anchor click hands it to the browser's downloader.
      const a = document.createElement('a');
      a.href = url;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    },
    onError: (err) =>
      setActionError(err instanceof ApiError ? messageForProblem(err.problem) : 'Download failed.'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteAttachment(id),
    onMutate: () => setActionError(null),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['attachments', assetId] }),
    onError: (err) =>
      setActionError(err instanceof ApiError ? messageForProblem(err.problem) : 'Delete failed.'),
  });

  const confirmDelete = (a: AttachmentMeta): void => {
    if (window.confirm(`Delete "${a.originalFilename}"? This also removes the stored file.`)) {
      remove.mutate(a.id);
    }
  };

  const items = query.data ?? [];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-text-muted">
          {items.length === 0 ? 'No attachments.' : `${items.length} of 20 attachments`}
        </p>
        <div className="flex gap-1" role="group" aria-label="View">
          <ViewToggle label="List" active={view === 'list'} onClick={() => setView('list')} />
          <ViewToggle label="Grid" active={view === 'grid'} onClick={() => setView('grid')} />
        </div>
      </div>

      {canEdit && (
        <div
          data-testid="attachment-dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            addFiles(e.dataTransfer.files);
          }}
          className={`rounded-md border border-dashed p-4 text-center text-sm ${
            dragOver ? 'border-primary bg-surface-raised' : 'border-border-token'
          }`}
        >
          <p className="text-text-muted">
            Drag files here, or{' '}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="font-medium text-primary underline underline-offset-2"
            >
              browse
            </button>
            {' — '}PDF, PNG, JPG, HEIC, DOCX, XLSX, TXT, CSV · up to 25 MB
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPT}
            aria-label="Add files"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>
      )}

      {uploads.map((u) => (
        <div key={u.key} className="flex items-center gap-3 text-sm">
          <span className="min-w-0 flex-1 truncate">{u.name}</span>
          {u.error ? (
            <>
              <span role="alert" className="text-red-700 dark:text-red-300">
                {u.error}
              </span>
              <button
                type="button"
                aria-label={`Dismiss ${u.name}`}
                onClick={() => setUploads((list) => list.filter((x) => x.key !== u.key))}
                className="text-text-muted hover:text-text"
              >
                ✕
              </button>
            </>
          ) : (
            <progress
              aria-label={`Uploading ${u.name}`}
              max={1}
              value={u.progress}
              className="h-2 w-40"
            />
          )}
        </div>
      ))}

      {actionError && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {actionError}
        </p>
      )}

      {query.isLoading ? (
        <p className="text-sm text-text-muted">Loading attachments…</p>
      ) : view === 'list' ? (
        <ul className="divide-y divide-border-token">
          {items.map((a) => (
            <li key={a.id} className="flex items-center gap-3 py-2 text-sm">
              <TypeGlyph contentType={a.contentType} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-text">{a.originalFilename}</p>
                <p className="text-xs text-text-muted">
                  {formatBytes(a.sizeBytes)} · {new Date(a.createdAt).toLocaleDateString()}
                </p>
              </div>
              <ScanBadge status={a.scanStatus} />
              <RowActions
                attachment={a}
                canEdit={canEdit}
                onDownload={() => download.mutate(a.id)}
                onDelete={() => confirmDelete(a)}
              />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {items.map((a) => (
            <li
              key={a.id}
              className="flex flex-col items-center gap-2 rounded-md border border-border-token p-3 text-center text-sm"
            >
              <TypeGlyph contentType={a.contentType} large />
              <p className="w-full truncate text-text" title={a.originalFilename}>
                {a.originalFilename}
              </p>
              <ScanBadge status={a.scanStatus} />
              <RowActions
                attachment={a}
                canEdit={canEdit}
                onDownload={() => download.mutate(a.id)}
                onDelete={() => confirmDelete(a)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ViewToggle({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-md px-2 py-1 text-xs ${
        active
          ? 'bg-primary font-medium text-white dark:text-slate-900'
          : 'border border-border-token text-text-muted hover:bg-surface-raised'
      }`}
    >
      {label}
    </button>
  );
}

/** File-type tile stand-in for a thumbnail — actual bytes stay in S3 and
 *  are only reachable through short-lived presigned URLs (FR-122). */
function TypeGlyph({ contentType, large = false }: { contentType: string; large?: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded bg-surface-raised font-semibold text-text-muted ${
        large ? 'h-14 w-14 text-sm' : 'h-9 w-9 text-[10px]'
      }`}
    >
      {TYPE_LABELS[contentType] ?? 'FILE'}
    </span>
  );
}

/** PENDING = amber "Scanning…"; INFECTED/FAILED = red; CLEAN = green (D§11.5). */
function ScanBadge({ status }: { status: AttachmentMeta['scanStatus'] }) {
  if (status === 'PENDING') return <StatusBadge severity="amber">Scanning…</StatusBadge>;
  if (status === 'CLEAN') return <StatusBadge severity="green">Clean</StatusBadge>;
  return (
    <StatusBadge severity="red">{status === 'INFECTED' ? 'Infected' : 'Scan failed'}</StatusBadge>
  );
}

function RowActions({
  attachment,
  canEdit,
  onDownload,
  onDelete,
}: {
  attachment: AttachmentMeta;
  canEdit: boolean;
  onDownload: () => void;
  onDelete: () => void;
}) {
  return (
    <span className="flex shrink-0 gap-2">
      <button
        type="button"
        aria-label={`Download ${attachment.originalFilename}`}
        disabled={attachment.scanStatus !== 'CLEAN'}
        title={attachment.scanStatus !== 'CLEAN' ? 'Available once the scan is clean' : undefined}
        onClick={onDownload}
        className="rounded-md border border-border-token px-2 py-1 text-xs hover:bg-surface-raised disabled:opacity-40"
      >
        Download
      </button>
      {canEdit && (
        <button
          type="button"
          aria-label={`Delete ${attachment.originalFilename}`}
          onClick={onDelete}
          className="rounded-md border border-red-300 px-2 py-1 text-xs text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950"
        >
          Delete
        </button>
      )}
    </span>
  );
}
