import React, { useState, useEffect, useRef } from 'react';
import { Search, MapPin, Loader2, ArrowLeft, AlertCircle } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { safeFetchJson } from '../utils/safeFetch';

interface Suggestion {
  place_id: string;
  description: string;
  main_text: string;
  secondary_text: string;
}

interface ManualLocationSearchProps {
  onBack?: () => void;
  confirmImmediately?: boolean;
  onLocationSelected: (
    address: string,
    coords: { latitude: number; longitude: number },
    summary?: {
      distanceKm?: number | null;
      billableKm?: number | null;
      ratePerKm?: number;
      deliveryFee?: number;
    }
  ) => void;
}

export const ManualLocationSearch: React.FC<ManualLocationSearchProps> = ({
  onBack,
  confirmImmediately = true,
  onLocationSelected,
}) => {
  const { calculateDeliveryForAddress, deliveryError } = useCart();
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isCalculating, setIsCalculating] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const handleQueryChange = (val: string) => {
    setQuery(val);
    setLocalError(null);
    if (debounceRef.current) clearTimeout(debounceRef.current);

    const trimmed = val.trim();
    if (trimmed.length < 3) {
      setSuggestions([]);
      return;
    }

    debounceRef.current = setTimeout(async () => {
      setIsSearching(true);
      try {
        const res = await safeFetchJson<{
          suggestions?: Array<{ place_id: string; description: string; main_text: string; secondary_text: string }>;
          quota_exceeded?: boolean;
        }>('/.netlify/functions/delivery-distance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'autocomplete', input: trimmed }),
        });
        if (res.status === 429 || res.data?.quota_exceeded) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        if (res.ok && Array.isArray(res.data?.suggestions)) {
          setSuggestions(res.data.suggestions);
          return;
        }
        const nomRes = await safeFetchJson<any[]>(
          `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=5&countrycodes=in&q=${encodeURIComponent(trimmed)}`
        );
        if (nomRes.ok && Array.isArray(nomRes.data)) {
          setSuggestions(
            nomRes.data.map((r: any, idx: number) => {
              const desc = String(r.display_name || '');
              return {
                place_id: `osm_${r.place_id || idx}`,
                description: desc,
                main_text: String(r.name || desc).split(',')[0],
                secondary_text: desc.split(',').slice(1).join(',').trim(),
              };
            })
          );
        } else {
          setSuggestions([]);
        }
      } catch {
        setSuggestions([]);
      } finally {
        setIsSearching(false);
      }
    }, 300);
  };

  const handleSelectAddress = async (addressText: string, placeId?: string) => {
    const clean = addressText.trim();
    if (clean.length < 3) {
      setLocalError('Please enter a street, village, area, or landmark (at least 3 characters).');
      return;
    }
    setIsCalculating(true);
    setLocalError(null);
    const resolved = await calculateDeliveryForAddress(clean, placeId, { confirmImmediately });
    setIsCalculating(false);
    if (resolved.ok && typeof resolved.latitude === 'number' && typeof resolved.longitude === 'number') {
      onLocationSelected(
        resolved.address || clean,
        {
          latitude: resolved.latitude,
          longitude: resolved.longitude,
        },
        {
          distanceKm: resolved.distanceKm,
          billableKm: resolved.billableKm,
          ratePerKm: resolved.ratePerKm,
          deliveryFee: resolved.deliveryFee,
        }
      );
    } else {
      setLocalError(
        resolved.error ||
          deliveryError ||
          'Could not locate that address on Google Maps. Please pick a suggestion or add your town/district (e.g., Alair, Telangana).'
      );
    }
  };

  return (
    <div className="space-y-3 text-left">
      <div className="flex items-center gap-2">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            disabled={isCalculating}
            className="p-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFE8DF] text-[#5B4632] border border-[#DFCFC0] transition-colors cursor-pointer shrink-0"
            aria-label="Back"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        <div>
          <h3 className="text-base font-serif font-bold text-[#5B4632]">
            Search Delivery Location
          </h3>
          <p className="text-[11px] text-[#725941]">
            Enter your area, street, village, or landmark for exact driving distance &amp; delivery charges
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSelectAddress(query);
        }}
        className="flex gap-2"
      >
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-[#9C7E63] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            placeholder="Search Alair, Saigudem, street, landmark..."
            disabled={isCalculating}
            className="w-full min-h-[44px] pl-9 pr-3 py-2 text-xs sm:text-sm bg-[#FAF7F2] border border-[#DFCFC0] rounded-xl text-[#3D2D1F] placeholder:text-[#9C7E63] focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#C8792C]/30 focus:border-[#C8792C]"
          />
        </div>
        <button
          type="submit"
          disabled={isCalculating || query.trim().length < 3}
          className="min-h-[44px] px-4 py-2 bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-xs rounded-xl transition-all cursor-pointer disabled:opacity-50 shrink-0 flex items-center gap-1.5"
        >
          {isCalculating ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Confirm</span>}
        </button>
      </form>

      {localError && (
        <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{localError}</span>
        </div>
      )}

      {isSearching && (
        <div className="py-3 flex items-center justify-center gap-2 text-xs text-[#725941]">
          <Loader2 className="w-4 h-4 animate-spin text-[#C8792C]" />
          <span>Searching Google Maps places...</span>
        </div>
      )}

      {!isSearching && suggestions.length > 0 && (
        <div className="max-h-56 overflow-y-auto divide-y divide-[#EFE8DF] border border-[#DFCFC0] rounded-2xl bg-white">
          {suggestions.map((s) => (
            <button
              key={s.place_id}
              type="button"
              disabled={isCalculating}
              onClick={() => handleSelectAddress(s.description, s.place_id)}
              className="w-full text-left px-3.5 py-2.5 hover:bg-[#FAF7F2] transition-colors flex items-start gap-2.5 cursor-pointer disabled:opacity-60"
            >
              <MapPin className="w-4 h-4 text-[#C8792C] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-[#3D2D1F] truncate">
                  {s.main_text}
                </span>
                {s.secondary_text && (
                  <span className="block text-[11px] text-[#725941] truncate">
                    {s.secondary_text}
                  </span>
                )}
              </div>
            </button>
          ))}
        </div>
      )}

      {!isSearching && query.trim().length >= 3 && suggestions.length === 0 && !isCalculating && (
        <p className="text-[11px] text-[#725941] px-1">
          No dropdown matches yet—tap <strong>Confirm</strong> to calculate road distance directly for &ldquo;{query.trim()}&rdquo;.
        </p>
      )}
    </div>
  );
};
