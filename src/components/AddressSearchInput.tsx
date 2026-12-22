import { useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, RotateCcw, Search, X } from 'lucide-react';
import { searchAddress, type GeocodeResult } from '../lib/geocode.ts';

interface AddressSearchInputProps {
  placeholder?: string;
  onSelect: (result: GeocodeResult) => void;
  compact?: boolean;
  className?: string;
}

export function AddressSearchInput({
  placeholder = 'Search real address via OpenStreetMap Nominatim…',
  onSelect,
  compact = false,
  className = '',
}: AddressSearchInputProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [cached, setCached] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      abortRef.current?.abort();
    };
  }, []);

  const executeSearch = async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (trimmed.length < 2) {
      setError('Enter at least 2 characters.');
      setResults([]);
      setOpen(true);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError('');
    setOpen(true);

    try {
      const resp = await searchAddress(trimmed, { limit: 5, signal: controller.signal });
      setResults(resp.results);
      setCached(resp.cached);
      if (resp.results.length === 0) {
        setError('No matching locations found on OpenStreetMap.');
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Geocoding search failed.');
      setResults([]);
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void executeSearch(query);
              }
            }}
            placeholder={placeholder}
            className={`w-full border border-neutral-700 bg-[#0a0a0a] pl-8 pr-7 text-xs text-white placeholder:text-neutral-500 focus:border-white focus:outline-none ${
              compact ? 'py-1.5' : 'py-2'
            }`}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setResults([]);
                setError('');
                setOpen(false);
              }}
              aria-label="Clear address search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => void executeSearch(query)}
          disabled={loading}
          className={`flex shrink-0 items-center gap-1.5 border border-neutral-700 bg-[#141414] px-3 text-xs font-medium text-white transition hover:bg-neutral-800 disabled:opacity-50 ${
            compact ? 'py-1.5' : 'py-2'
          }`}
        >
          {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Search'}
        </button>
      </div>

      {open && (loading || error || results.length > 0) && (
        <div className="absolute left-0 right-0 z-50 mt-1 border border-neutral-700 bg-[#0f0f0f] shadow-2xl">
          {loading && (
            <div className="flex items-center gap-2 px-3 py-2.5 text-[11px] text-neutral-400">
              <Loader2 className="h-3 w-3 animate-spin text-white" />
              Querying OpenStreetMap Nominatim (throttled)…
            </div>
          )}

          {!loading && error && (
            <div className="flex items-center justify-between gap-2 px-3 py-2.5 text-[11px] text-red-300">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void executeSearch(query)}
                className="flex shrink-0 items-center gap-1 border border-red-800 px-2 py-0.5 text-[10px] text-white hover:bg-red-950/60"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                Retry
              </button>
            </div>
          )}

          {!loading && results.length > 0 && (
            <div>
              <ul className="max-h-56 divide-y divide-neutral-800 overflow-y-auto">
                {results.map((item, idx) => (
                  <li key={`${item.lat}-${item.lng}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(item);
                        setOpen(false);
                        setQuery(item.displayName.split(',')[0] || item.displayName);
                      }}
                      className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition hover:bg-neutral-800"
                    >
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neutral-400" />
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 text-neutral-100">{item.displayName}</div>
                        <div className="mt-0.5 font-mono text-[10px] text-neutral-500">
                          {item.lat.toFixed(5)}, {item.lng.toFixed(5)}
                          {item.type ? ` · ${item.type}` : ''}
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="border-t border-neutral-800 bg-[#0a0a0a] px-3 py-1 text-[10px] text-neutral-500">
                Data &copy; OpenStreetMap contributors · Nominatim{cached ? ' (cached)' : ''}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
