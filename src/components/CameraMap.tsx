"use client";

import { useEffect } from "react";
import L from "leaflet";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import type { FrameResult } from "./CameraClient";
import { useLanguage } from "./Language";
import { MAP_CENTER, MAP_ZOOM, SEVERITY_COLORS, SEVERITY_ORDER, TYPE_LABELS } from "@/lib/constants";

const TRACK_ZOOM = 16;
const MAX_GAP_M = 300;

/** Держит последнюю точку машины в кадре карты */
function Follow({ lat, lng }: { lat?: number; lng?: number }) {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  useEffect(() => {
    if (lat === undefined || lng === undefined) return;
    map.setView([lat, lng], Math.max(map.getZoom(), TRACK_ZOOM));
  }, [map, lat, lng]);
  return null;
}

/** Путь машины и найденные дефекты текущей проверки */
export default function CameraMap({ frames }: { frames: FrameResult[] }) {
  const { t } = useLanguage();
  // в ленте новые сверху, путь рисуем от старых к новым
  const track = frames.filter((f) => f.lat !== undefined).reverse();
  const last = track[track.length - 1];
  // между отдельными записями машина ехала неизвестно как — линией их не соединяем
  const lines: [number, number][][] = [];
  track.forEach((f, i) => {
    const prev = track[i - 1];
    const point: [number, number] = [f.lat!, f.lng!];
    if (!prev || L.latLng(prev.lat!, prev.lng!).distanceTo(point) > MAX_GAP_M) lines.push([point]);
    else lines[lines.length - 1].push(point);
  });

  return (
    <MapContainer center={MAP_CENTER} zoom={MAP_ZOOM} className="h-full w-full">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <Follow lat={last?.lat} lng={last?.lng} />
      <Polyline
        positions={lines}
        pathOptions={{ color: "#2563eb", weight: 4, opacity: 0.7 }}
      />
      {last && (
        <CircleMarker
          center={[last.lat!, last.lng!]}
          radius={7}
          pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }}
        />
      )}
      {track
        .map((f) => {
          const defects = f.defects ?? [];
          const worst = SEVERITY_ORDER.find((s) => defects.some((d) => d.severity === s));
          if (!worst) return null;
          return (
            <CircleMarker
              key={f.id}
              center={[f.lat!, f.lng!]}
              radius={9}
              pathOptions={{
                color: "#ffffff",
                weight: 2,
                fillColor: SEVERITY_COLORS[worst],
                fillOpacity: 1,
              }}
            >
              <Tooltip>{defects.map((d) => t(TYPE_LABELS[d.type])).join(", ")}</Tooltip>
            </CircleMarker>
          );
        })}
    </MapContainer>
  );
}
