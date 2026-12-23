"use client";

import { useEffect, useMemo, useRef } from "react";
import L from "leaflet";
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, useMap, useMapEvents } from "react-leaflet";
import type { Overview, PublicDefect } from "@/lib/overview";
import type { RoadCondition } from "@/lib/types";
import { CONDITION_COLORS, MAP_CENTER, MAP_ZOOM, SEVERITY_COLORS } from "@/lib/constants";

const HERE = L.divIcon({ className: "", html: '<span class="here-pulse"></span>', iconSize: [0, 0] });

function Camera({ focus, still, onDrag }: { focus: PublicDefect | null; still: boolean; onDrag?: () => void }) {
  const map = useMap();
  useMapEvents({ dragstart: () => onDrag?.() });
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  const { lat, lng } = focus ?? {};
  const placed = useRef(false);
  useEffect(() => {
    if (lat === undefined || lng === undefined) return;
    // первую находку показываем сразу, перелёт — только от одной точки к другой
    if (still || !placed.current) map.setView([lat, lng], 16, { animate: false });
    else map.flyTo([lat, lng], 16, { duration: 1.6 });
    placed.current = true;
  }, [map, lat, lng, still]);
  return null;
}

/** Показать все данные целиком (карта в отчёте) */
function Fit({ points }: { points: [number, number][] }) {
  const map = useMap();
  useEffect(() => {
    if (points.length) map.fitBounds(L.latLngBounds(points), { padding: [24, 24], maxZoom: 15, animate: false });
  }, [map, points]);
  return null;
}

export default function RoadMap({
  segments,
  defects,
  focus = null,
  fit = false,
  still = false,
  onSelect,
  onDrag,
}: {
  segments: Overview["segments"];
  defects: PublicDefect[];
  focus?: PublicDefect | null;
  fit?: boolean;
  still?: boolean;
  onSelect?: (id: string) => void;
  onDrag?: () => void;
}) {
  // одна линия на состояние вместо тысяч отдельных
  const lines = useMemo(() => {
    const groups: Partial<Record<RoadCondition, [number, number][][]>> = {};
    for (const [aLat, aLng, bLat, bLng, condition] of segments) {
      (groups[condition] ??= []).push([
        [aLat, aLng],
        [bLat, bLng],
      ]);
    }
    return Object.entries(groups) as [RoadCondition, [number, number][][]][];
  }, [segments]);
  const points = useMemo<[number, number][]>(
    () => [
      ...defects.map((d) => [d.lat, d.lng] as [number, number]),
      ...segments.map((s) => [s[0], s[1]] as [number, number]),
    ],
    [defects, segments]
  );

  return (
    <MapContainer
      center={MAP_CENTER}
      zoom={MAP_ZOOM}
      scrollWheelZoom={false}
      zoomSnap={fit ? 0.25 : 1}
      preferCanvas
      className="quiet-map h-full w-full"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      {lines.map(([condition, positions]) => (
        <Polyline
          key={condition}
          positions={positions}
          interactive={false}
          pathOptions={{ color: CONDITION_COLORS[condition], weight: 6, opacity: 0.75, lineCap: "round" }}
        />
      ))}
      {defects.map((d) => (
        <CircleMarker
          key={d.id}
          center={[d.lat, d.lng]}
          radius={d.severity === "high" ? 8 : 6}
          pathOptions={{
            color: "#ffffff",
            weight: 2,
            fillColor: d.status === "fixed" ? CONDITION_COLORS.good : SEVERITY_COLORS[d.severity],
            fillOpacity: 1,
          }}
          eventHandlers={onSelect ? { click: () => onSelect(d.id) } : undefined}
        />
      ))}
      {focus && <Marker position={[focus.lat, focus.lng]} icon={HERE} interactive={false} />}
      <Camera focus={focus} still={still} onDrag={onDrag} />
      {fit && <Fit points={points} />}
    </MapContainer>
  );
}
