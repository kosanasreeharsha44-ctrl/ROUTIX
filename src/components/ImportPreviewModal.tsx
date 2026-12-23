import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import type { EntityImportPreview } from '../lib/io.ts';

interface ImportPreviewModalProps<T> {
  entityLabel: string;
  preview: EntityImportPreview<T>;
  columns: { label: string; render: (item: T) => string }[];
  onConfirm: () => void;
  onCancel: () => void;
}

export function ImportPreviewModal<T>({
  entityLabel,
  preview,
  columns,
  onConfirm,
  onCancel,
}: ImportPreviewModalProps<T>) {
  const hasErrors = preview.invalidRows.length > 0;
  const hasMissingCols = preview.missingColumns.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-zinc-800 bg-[#111114] shadow-2xl">
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Import Preview · {entityLabel}
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-zinc-500">
              {preview.fileName} · {preview.totalRows} rows
            </p>
          </div>
          <button
            onClick={onCancel}
            aria-label="Close preview"
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          <div className="grid grid-cols-3 divide-x divide-zinc-800/80 overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-950">
            <div className="px-4 py-3">
              <div className="text-[11px] text-zinc-500">Valid</div>
              <div className="mt-1 flex items-center gap-1.5 font-mono text-lg font-semibold text-emerald-400 tabular">
                <CheckCircle2 className="h-4 w-4" />
                {preview.validItems.length}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-zinc-500">Rejected</div>
              <div
                className={`mt-1 flex items-center gap-1.5 font-mono text-lg font-semibold tabular ${
                  hasErrors ? 'text-red-400' : 'text-zinc-400'
                }`}
              >
                {hasErrors && <AlertTriangle className="h-4 w-4" />}
                {preview.invalidRows.length}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-[11px] text-zinc-500">Missing Cols</div>
              <div
                className={`mt-1 font-mono text-lg font-semibold tabular ${
                  hasMissingCols ? 'text-amber-300' : 'text-zinc-400'
                }`}
              >
                {preview.missingColumns.length}
              </div>
            </div>
          </div>

          {hasMissingCols && (
            <div className="rounded-xl border border-amber-900/60 bg-amber-950/20 px-4 py-3 text-amber-200">
              <div className="font-medium">Missing columns</div>
              <p className="mt-1 font-mono text-[11px]">{preview.missingColumns.join(', ')}</p>
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-zinc-300">
              {preview.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          {hasErrors && (
            <div>
              <h3 className="mb-2 text-xs font-medium text-red-400">Rejected Rows</h3>
              <div className="max-h-48 overflow-y-auto rounded-xl border border-red-900/50 bg-red-950/15">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-red-900/40 text-red-300/80">
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">ID</th>
                      <th className="px-3 py-2 font-medium">Error</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-red-900/30 text-red-200">
                    {preview.invalidRows.map((row) => (
                      <tr key={row.rowNumber}>
                        <td className="px-3 py-2 font-mono">{row.rowNumber}</td>
                        <td className="px-3 py-2 font-mono">{row.code || '—'}</td>
                        <td className="px-3 py-2">{row.errors.join(' · ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {preview.validItems.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-medium text-zinc-300">
                Preview ({Math.min(preview.validItems.length, 50)} of {preview.validItems.length})
              </h3>
              <div className="max-h-60 overflow-auto rounded-xl border border-zinc-800/80 bg-zinc-950">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-zinc-800/70 bg-zinc-900/60 text-zinc-500">
                      {columns.map((col) => (
                        <th key={col.label} className="px-3 py-2 font-medium whitespace-nowrap">
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/50">
                    {preview.validItems.slice(0, 50).map((item, idx) => (
                      <tr key={idx} className="hover:bg-zinc-800/30">
                        {columns.map((col) => (
                          <td
                            key={col.label}
                            className="px-3 py-1.5 font-mono text-zinc-200 whitespace-nowrap"
                          >
                            {col.render(item)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-zinc-800/80 px-5 py-3.5">
          <span className="text-[11px] text-zinc-500">
            {hasErrors ? 'Invalid rows will be skipped.' : 'All rows passed validation.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onCancel}
              className="rounded-lg border border-zinc-800 px-4 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800/70"
            >
              Cancel
            </button>
            <button
              onClick={onConfirm}
              disabled={preview.validItems.length === 0}
              className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              Import {preview.validItems.length}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
