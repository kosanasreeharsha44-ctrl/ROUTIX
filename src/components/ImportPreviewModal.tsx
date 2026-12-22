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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col border border-neutral-700 bg-[#0d0d0d]">
        <div className="flex items-center justify-between border-b border-neutral-800 px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Import Preview — {entityLabel}
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-neutral-400">
              {preview.fileName} · {preview.totalRows} total row(s)
            </p>
          </div>
          <button
            onClick={onCancel}
            aria-label="Close preview"
            className="p-1.5 text-neutral-400 transition hover:bg-neutral-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* Summary counts */}
          <div className="grid grid-cols-3 border border-neutral-800 bg-[#090909]">
            <div className="border-r border-neutral-800 px-4 py-3">
              <div className="text-neutral-500">Valid Records</div>
              <div className="mt-1 flex items-center gap-1.5 font-mono text-lg font-semibold text-white tabular">
                <CheckCircle2 className="h-4 w-4 text-white" />
                {preview.validItems.length}
              </div>
            </div>
            <div className="border-r border-neutral-800 px-4 py-3">
              <div className="text-neutral-500">Rejected (Invalid)</div>
              <div
                className={`mt-1 flex items-center gap-1.5 font-mono text-lg font-semibold tabular ${
                  hasErrors ? 'text-red-400' : 'text-neutral-400'
                }`}
              >
                {hasErrors && <AlertTriangle className="h-4 w-4" />}
                {preview.invalidRows.length}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-neutral-500">Missing Columns</div>
              <div
                className={`mt-1 font-mono text-lg font-semibold tabular ${
                  hasMissingCols ? 'text-amber-300' : 'text-neutral-400'
                }`}
              >
                {preview.missingColumns.length}
              </div>
            </div>
          </div>

          {hasMissingCols && (
            <div className="border border-amber-900/70 bg-amber-950/20 px-4 py-3 text-amber-200">
              <div className="font-semibold">Missing expected column(s)</div>
              <p className="mt-1 font-mono text-[11px]">
                {preview.missingColumns.join(', ')}
              </p>
            </div>
          )}

          {preview.warnings.length > 0 && (
            <div className="border border-neutral-700 bg-neutral-900/50 px-4 py-3 text-neutral-300">
              {preview.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          {hasErrors && (
            <div>
              <h3 className="mb-2 text-xs font-semibold text-red-400">
                Rejected Rows (blocked from entering optimisation)
              </h3>
              <div className="max-h-48 overflow-y-auto border border-red-900/60 bg-red-950/15">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-red-900/50 text-red-300/80">
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">ID</th>
                      <th className="px-3 py-2 font-medium">Validation Error(s)</th>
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
              <h3 className="mb-2 text-xs font-semibold text-white">
                Valid Rows Preview ({Math.min(preview.validItems.length, 50)} of{' '}
                {preview.validItems.length})
              </h3>
              <div className="max-h-60 overflow-auto border border-neutral-800">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-neutral-800 bg-[#121212] text-neutral-400">
                      {columns.map((col) => (
                        <th key={col.label} className="px-3 py-2 font-medium whitespace-nowrap">
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/70">
                    {preview.validItems.slice(0, 50).map((item, idx) => (
                      <tr key={idx} className="hover:bg-neutral-900/50">
                        {columns.map((col) => (
                          <td
                            key={col.label}
                            className="px-3 py-1.5 font-mono text-neutral-200 whitespace-nowrap"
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

        <div className="flex items-center justify-between border-t border-neutral-800 px-5 py-3.5">
          <span className="text-[11px] text-neutral-500">
            {hasErrors
              ? 'Only valid records will be imported; invalid rows are excluded.'
              : 'All rows passed validation.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={onCancel}
              className="border border-neutral-700 px-4 py-2 text-xs font-medium text-neutral-300 transition hover:bg-neutral-900"
            >
              Cancel
            </button>
            <button
              onClick={onConfirm}
              disabled={preview.validItems.length === 0}
              className="bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Import {preview.validItems.length} Valid Record{preview.validItems.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
