import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  Map,
  AdvancedMarker,
  Pin,
  useMap,
  useMapsLibrary,
  useApiLoadingStatus,
  APILoadingStatus,
} from '@vis.gl/react-google-maps';
import { MapPin, Navigation, ExternalLink, AlertCircle } from 'lucide-react';

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

export interface GoogleDeliveryMapProps {
  mode: 'customer-confirm' | 'route-preview' | 'admin-restaurant-picker';
  restaurantLocation: LatLngPoint & { name?: string; address?: string; maps_url?: string };
  customerLocation?: (LatLngPoint & { address?: string | null }) | null;
  encodedPolyline?: string | null;
  distanceKm?: number | null;
  distanceMiles?: number | null;
  durationText?: string | null;
  height?: string;
  interactive?: boolean;
  darkTheme?: boolean;
  onCustomerPinMove?: (coords: LatLngPoint) => void;
  onRestaurantPinMove?: (coords: LatLngPoint) => void;
}

interface RouteOverlayProps {
  restaurantLocation: LatLngPoint;
  customerLocation?: LatLngPoint | null;
  encodedPolyline?: string | null;
  mode: GoogleDeliveryMapProps['mode'];
}

const RouteOverlay: React.FC<RouteOverlayProps> = ({
  restaurantLocation,
  customerLocation,
  encodedPolyline,
  mode,
}) => {
  const map = useMap();
  const geometryLib = useMapsLibrary('geometry');
  const coreLib = useMapsLibrary('core');
  const polylineRef = useRef<{ setMap: (m: any) => void } | null>(null);

  useEffect(() => {
    if (!map) return;

    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }

    const gMaps = (window as any).google?.maps;
    let decodedPath: any[] = [];
    if (encodedPolyline && geometryLib?.encoding?.decodePath) {
      try {
        decodedPath = geometryLib.encoding.decodePath(encodedPolyline);
      } catch {
        decodedPath = [];
      }
    }

    if (decodedPath.length >= 2 && gMaps?.Polyline) {
      polylineRef.current = new gMaps.Polyline({
        path: decodedPath,
        geodesic: true,
        strokeColor: '#C8792C',
        strokeOpacity: 0.92,
        strokeWeight: 5,
        map,
      });
    }

    if (coreLib?.LatLngBounds && mode !== 'admin-restaurant-picker') {
      const bounds = new coreLib.LatLngBounds();
      bounds.extend({ lat: restaurantLocation.latitude, lng: restaurantLocation.longitude });
      if (customerLocation) {
        bounds.extend({ lat: customerLocation.latitude, lng: customerLocation.longitude });
      }
      for (const pt of decodedPath) {
        bounds.extend(pt);
      }
      if (customerLocation || decodedPath.length >= 2) {
        map.fitBounds(bounds, { top: 44, right: 44, bottom: 44, left: 44 });
      } else {
        map.setCenter({ lat: restaurantLocation.latitude, lng: restaurantLocation.longitude });
        map.setZoom(15);
      }
    } else if (mode === 'admin-restaurant-picker') {
      map.panTo({ lat: restaurantLocation.latitude, lng: restaurantLocation.longitude });
    }

    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, [
    map,
    geometryLib,
    coreLib,
    encodedPolyline,
    restaurantLocation.latitude,
    restaurantLocation.longitude,
    customerLocation?.latitude,
    customerLocation?.longitude,
    mode,
  ]);

  return null;
};

interface MapLoadGuardProps {
  onErrorState: (reason: string) => void;
}

const MapLoadGuard: React.FC<MapLoadGuardProps> = ({ onErrorState }) => {
  const status = useApiLoadingStatus();

  useEffect(() => {
    if (status === APILoadingStatus.AUTH_FAILURE) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      onErrorState('Google Maps authentication or quota limit reached.');
    } else if (status === APILoadingStatus.FAILED) {
      onErrorState('Unable to load interactive Google Map right now.');
    }
  }, [status, onErrorState]);

  return null;
};

export const GoogleDeliveryMap: React.FC<GoogleDeliveryMapProps> = ({
  mode,
  restaurantLocation,
  customerLocation,
  encodedPolyline,
  distanceKm,
  distanceMiles,
  durationText,
  height = '240px',
  interactive = true,
  darkTheme = false,
  onCustomerPinMove,
  onRestaurantPinMove,
}) => {
  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [mapLoadError, setMapLoadError] = useState<string | null>(null);

  useEffect(() => {
    const prevAuthFailure = (window as any).gm_authFailure;
    (window as any).gm_authFailure = () => {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      setMapLoadError('Google Maps browser key unavailable or quota reached.');
      if (typeof prevAuthFailure === 'function') {
        try {
          prevAuthFailure();
        } catch {}
      }
    };
    return () => {
      (window as any).gm_authFailure = prevAuthFailure;
    };
  }, []);

  const defaultCenter = useMemo(() => {
    if (mode === 'admin-restaurant-picker') {
      return { lat: restaurantLocation.latitude, lng: restaurantLocation.longitude };
    }
    if (customerLocation) {
      return {
        lat: (restaurantLocation.latitude + customerLocation.latitude) / 2,
        lng: (restaurantLocation.longitude + customerLocation.longitude) / 2,
      };
    }
    return { lat: restaurantLocation.latitude, lng: restaurantLocation.longitude };
  }, [
    mode,
    restaurantLocation.latitude,
    restaurantLocation.longitude,
    customerLocation?.latitude,
    customerLocation?.longitude,
  ]);

  const directionsUrl = useMemo(() => {
    if (customerLocation) {
      return `https://www.google.com/maps/dir/?api=1&origin=${restaurantLocation.latitude},${restaurantLocation.longitude}&destination=${customerLocation.latitude},${customerLocation.longitude}&travelmode=driving`;
    }
    return (
      restaurantLocation.maps_url ||
      `https://www.google.com/maps?q=${restaurantLocation.latitude},${restaurantLocation.longitude}`
    );
  }, [restaurantLocation, customerLocation]);

  // Graceful fallback card when client VITE_GOOGLE_MAPS_API_KEY is unset or blocked
  if (!mapsApiKey || mapLoadError) {
    return (
      <div
        className={`rounded-xl border p-3.5 space-y-2.5 text-xs ${
          darkTheme
            ? 'bg-stone-900 border-stone-700 text-stone-200'
            : 'bg-[#FAF7F2] border-[#DFCFC0] text-[#4B3929]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <MapPin className="w-4 h-4 text-[#C8792C] shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <p className={`font-bold ${darkTheme ? 'text-white' : 'text-[#3D2D1F]'}`}>
                {restaurantLocation.name || 'Sri Sathya Sai Mess – Veg & Non-Veg'}
              </p>
              <p className="text-[11px] opacity-85">
                Restaurant Origin: {restaurantLocation.latitude.toFixed(5)}, {restaurantLocation.longitude.toFixed(5)}
              </p>
              {customerLocation && (
                <p className="text-[11px] opacity-85">
                  Customer Pin: {customerLocation.latitude.toFixed(5)}, {customerLocation.longitude.toFixed(5)}
                </p>
              )}
            </div>
          </div>
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#C8792C] hover:bg-[#B46A21] text-white font-bold text-[11px] shrink-0 transition"
          >
            <Navigation className="w-3 h-3" />
            <span>Open Map</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {(distanceKm !== null && distanceKm !== undefined) && (
          <div
            className={`flex flex-wrap items-center gap-3 pt-2 border-t text-[11px] font-semibold ${
              darkTheme ? 'border-stone-800 text-amber-300' : 'border-[#DFCFC0] text-[#3D2D1F]'
            }`}
          >
            <span>
              Driving Distance: {distanceKm.toFixed(2)} km (
              {(distanceMiles ?? Number((distanceKm * 0.621371).toFixed(2))).toFixed(2)} miles)
            </span>
            {durationText && <span>• Est. Time: {durationText}</span>}
          </div>
        )}

        {mapLoadError && (
          <p className="text-[10px] text-amber-600 flex items-center gap-1">
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span>{mapLoadError} Road distance &amp; fee calculations remain verified via server API.</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div
        className={`relative rounded-xl overflow-hidden border ${
          darkTheme ? 'border-stone-700 bg-stone-900' : 'border-[#DFCFC0] bg-stone-100'
        }`}
        style={{ width: '100%', height }}
      >
        <APIProvider
          apiKey={mapsApiKey}
          libraries={['marker', 'geometry', 'places']}
          language="en"
          region="IN"
        >
          <MapLoadGuard onErrorState={setMapLoadError} />
          <Map
            defaultCenter={defaultCenter}
            defaultZoom={mode === 'admin-restaurant-picker' ? 16 : 13}
            mapId="DEMO_MAP_ID"
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            gestureHandling={interactive ? 'greedy' : 'cooperative'}
            disableDefaultUI={!interactive}
            zoomControl={interactive}
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            onClick={(ev) => {
              const latLng = ev.detail?.latLng;
              if (!latLng) return;
              if (mode === 'customer-confirm' && onCustomerPinMove) {
                onCustomerPinMove({ latitude: latLng.lat, longitude: latLng.lng });
              } else if (mode === 'admin-restaurant-picker' && onRestaurantPinMove) {
                onRestaurantPinMove({ latitude: latLng.lat, longitude: latLng.lng });
              }
            }}
            style={{ width: '100%', height: '100%' }}
          >
            {/* Fixed Restaurant Pin */}
            <AdvancedMarker
              position={{ lat: restaurantLocation.latitude, lng: restaurantLocation.longitude }}
              title={restaurantLocation.name || 'Sri Sathya Sai Mess – Veg & Non-Veg'}
              gmpDraggable={mode === 'admin-restaurant-picker' && Boolean(onRestaurantPinMove)}
              onDragEnd={(ev) => {
                if (mode === 'admin-restaurant-picker' && onRestaurantPinMove && ev.latLng) {
                  onRestaurantPinMove({
                    latitude: ev.latLng.lat(),
                    longitude: ev.latLng.lng(),
                  });
                }
              }}
            >
              <Pin
                background="#B45309"
                borderColor="#78350F"
                glyphColor="#FEF3C7"
                scale={1.1}
              />
            </AdvancedMarker>

            {/* Customer Delivery Pin */}
            {customerLocation && mode !== 'admin-restaurant-picker' && (
              <AdvancedMarker
                position={{ lat: customerLocation.latitude, lng: customerLocation.longitude }}
                title="Customer Delivery Location"
                gmpDraggable={mode === 'customer-confirm' && Boolean(onCustomerPinMove)}
                onDragEnd={(ev) => {
                  if (mode === 'customer-confirm' && onCustomerPinMove && ev.latLng) {
                    onCustomerPinMove({
                      latitude: ev.latLng.lat(),
                      longitude: ev.latLng.lng(),
                    });
                  }
                }}
              >
                <Pin
                  background="#059669"
                  borderColor="#065F46"
                  glyphColor="#ECFDF5"
                  scale={1.15}
                />
              </AdvancedMarker>
            )}

            <RouteOverlay
              restaurantLocation={restaurantLocation}
              customerLocation={customerLocation}
              encodedPolyline={encodedPolyline}
              mode={mode}
            />
          </Map>
        </APIProvider>

        {/* Legend & Quick External Link Overlay */}
        <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-2 pointer-events-none">
          <div className="bg-white/95 backdrop-blur-xs border border-stone-200 rounded-lg px-2.5 py-1 shadow-sm flex items-center gap-2.5 text-[10px] font-semibold text-stone-800 pointer-events-auto">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#B45309] inline-block" />
              Restaurant
            </span>
            {customerLocation && mode !== 'admin-restaurant-picker' && (
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-[#059669] inline-block" />
                Delivery Pin
              </span>
            )}
          </div>

          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pointer-events-auto bg-white/95 hover:bg-white backdrop-blur-xs border border-stone-200 rounded-lg px-2 py-1 shadow-sm text-[10px] font-bold text-[#C8792C] inline-flex items-center gap-1"
          >
            <span>Google Maps</span>
            <ExternalLink className="w-2.5 h-2.5" />
          </a>
        </div>
      </div>

      {mode === 'customer-confirm' && onCustomerPinMove && (
        <p className="text-[11px] text-[#725941] flex items-center gap-1">
          <MapPin className="w-3 h-3 text-[#C8792C] shrink-0" />
          <span>Drag the green delivery pin or tap anywhere on the map to fine-tune your exact gate/building.</span>
        </p>
      )}
      {mode === 'admin-restaurant-picker' && onRestaurantPinMove && (
        <p className={`text-[11px] flex items-center gap-1 ${darkTheme ? 'text-stone-400' : 'text-slate-600'}`}>
          <MapPin className={`w-3 h-3 shrink-0 ${darkTheme ? 'text-amber-400' : 'text-[#C8792C]'}`} />
          <span>Click anywhere on the map or drag the amber pin to update Sri Sathya Sai Mess exact coordinates.</span>
        </p>
      )}
    </div>
  );
};
