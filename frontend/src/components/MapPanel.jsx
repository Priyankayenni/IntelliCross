/**
 * IntelliCross - MapPanel Component (Clean WunderUI Card + CARTO Tiles)
 * =====================================================================
 * Interactive Leaflet corridor & hospital map using CARTO CDN basemaps
 * (Voyager Streets in light mode, Dark Matter in dark mode — never blocked 403).
 */

import React, { useEffect, useRef, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Circle, Polyline } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const createNodeIcon = (isEVNode, isActiveWave) => {
  const baseSize = isEVNode ? 26 : 20;
  return L.divIcon({
    html: `
      <div style="
        width: ${baseSize}px;
        height: ${baseSize}px;
        border-radius: 50%;
        background: ${isEVNode ? '#4f46e5' : isActiveWave ? '#10b981' : '#64748b'};
        border: 3px solid #ffffff;
        box-shadow: 0 2px 10px rgba(15,23,42,0.28);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 11px;
        font-weight: 700;
        color: #ffffff;
      ">
        ${isEVNode ? '!' : isActiveWave ? '✓' : ''}
      </div>
    `,
    className: '',
    iconSize: [baseSize, baseSize],
    iconAnchor: [baseSize / 2, baseSize / 2],
  });
};

const createEVIcon = (vehicleType, rank) => {
  const emoji = vehicleType === 'fire_truck' ? '🚒' : vehicleType === 'police' ? '🚓' : '🚑';
  return L.divIcon({
    html: `
      <div style="
        width: 38px; height: 38px;
        border-radius: 50%;
        background: #4f46e5;
        border: 3px solid #ffffff;
        box-shadow: 0 4px 16px rgba(79,70,229,0.45);
        display: flex; align-items: center; justify-content: center;
        font-size: 17px; position: relative;
      ">
        ${emoji}
        ${rank ? `<span style="position:absolute;top:-5px;right:-5px;background:#dc2626;color:#fff;font-size:10px;font-weight:800;width:19px;height:19px;border-radius:999px;display:flex;align-items:center;justify-content:center;border:2px solid #fff;">${rank}</span>` : ''}
      </div>
    `,
    className: '',
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
};

const createHospitalIcon = (hasBeds) =>
  L.divIcon({
    html: `
      <div style="
        width: 30px; height: 30px;
        border-radius: 50%;
        background: ${hasBeds ? '#dc2626' : '#64748b'};
        border: 2.5px solid #ffffff;
        box-shadow: 0 3px 10px rgba(220,38,38,0.35);
        display: flex; align-items: center; justify-content: center;
        font-size: 14px;
      ">
        🏥
      </div>
    `,
    className: '',
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });

const MapPanel = ({
  nodeStates = {},
  evState = {},
  greenWave = {},
  corridorData = {},
  heatScore = 0,
  hospitals = [],
  vehicles = [],
  theme = 'light',
}) => {
  const mapRef = useRef(null);
  const [mapStyle, setMapStyle] = useState(theme === 'dark' ? 'dark' : 'streets');
  const nodes = useMemo(() => Object.values(nodeStates), [nodeStates]);

  useEffect(() => {
    setMapStyle(theme === 'dark' ? 'dark' : 'streets');
  }, [theme]);

  const tileUrl =
    mapStyle === 'streets'
      ? 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
      : 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

  const mapCenter = useMemo(() => {
    if (nodes.length === 0) return [28.6279, 77.2124];
    const avgLat = nodes.reduce((sum, n) => sum + (n.latitude || 0), 0) / nodes.length;
    const avgLon = nodes.reduce((sum, n) => sum + (n.longitude || 0), 0) / nodes.length;
    return [avgLat, avgLon];
  }, [nodes]);

  const corridorCoords = useMemo(
    () =>
      nodes
        .filter((n) => n.latitude && n.longitude)
        .sort((a, b) => (a.node_order ?? 0) - (b.node_order ?? 0))
        .map((n) => [n.latitude, n.longitude]),
    [nodes]
  );

  const activeVehicles = useMemo(
    () => vehicles.filter((v) => v.status !== 'arrived' && v.latitude && v.longitude),
    [vehicles]
  );

  const activeWaveNodeId = useMemo(() => {
    if (!greenWave?.node_schedules) return null;
    const now = Date.now() / 1000;
    const scheduleTime = greenWave.computed_at || now;
    for (const [nodeId, sched] of Object.entries(greenWave.node_schedules)) {
      const absoluteTrigger = scheduleTime + sched.trigger_at_sec;
      const absoluteEnd = absoluteTrigger + sched.hold_sec;
      if (now >= absoluteTrigger && now <= absoluteEnd) return nodeId;
    }
    return null;
  }, [greenWave]);

  const heatColor = useMemo(() => {
    if (heatScore > 0.7) return '#dc2626';
    if (heatScore > 0.4) return '#d97706';
    return '#10b981';
  }, [heatScore]);

  return (
    <div className="ic-card rounded-2xl overflow-hidden flex flex-col h-full">
      {/* Clean WunderUI Card Header */}
      <div className="px-6 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Live Corridor &amp; Hospital Map
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {corridorData.name || 'Connaught Place Corridor'} · {nodes.length} Simulated Signals ·{' '}
            {activeVehicles.length} Active EV{activeVehicles.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300">
            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: heatColor }} />
            Traffic {(heatScore * 100).toFixed(0)}%
          </span>

          {/* Clean segmented style switch (matches WunderUI 12 months / 30 days tabs) */}
          <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setMapStyle('streets')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                mapStyle === 'streets'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
              }`}
            >
              Streets
            </button>
            <button
              type="button"
              onClick={() => setMapStyle('dark')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                mapStyle === 'dark'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
              }`}
            >
              Dark
            </button>
          </div>
        </div>
      </div>

      {/* Map Viewport */}
      <div className="h-[390px] sm:h-[440px] relative isolate z-0 flex-1">
        <MapContainer
          ref={mapRef}
          center={mapCenter}
          zoom={13}
          scrollWheelZoom={true}
          className="w-full h-full"
          style={{ zIndex: 1, backgroundColor: mapStyle === 'dark' ? '#0f172a' : '#f1f5f9' }}
        >
          <TileLayer
            key={mapStyle}
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
            url={tileUrl}
            subdomains="abcd"
            maxZoom={19}
          />

          {nodes.length > 0 && heatScore > 0.25 && (
            <Circle
              center={mapCenter}
              radius={700}
              pathOptions={{ stroke: false, fillColor: heatColor, fillOpacity: 0.1 }}
            />
          )}

          {corridorCoords.length >= 2 && (
            <Polyline
              positions={corridorCoords}
              pathOptions={{
                color: '#4f46e5',
                weight: 3,
                opacity: 0.55,
                dashArray: '8, 8',
              }}
            />
          )}

          {/* Active Vehicle Hospital Routes */}
          {activeVehicles.map((v, idx) =>
            v.routeCoords && v.routeCoords.length >= 2 ? (
              <Polyline
                key={`route-${v.id}`}
                positions={v.routeCoords}
                pathOptions={{
                  color: idx === 0 ? '#dc2626' : '#4f46e5',
                  weight: idx === 0 ? 4.5 : 3,
                  opacity: 0.9,
                }}
              />
            ) : null
          )}

          {/* Simulated Green Wave Rings */}
          {greenWave?.node_schedules &&
            Object.entries(greenWave.node_schedules).map(([nodeId, sched]) => {
              const node = nodes.find((n) => n.node_id === nodeId);
              if (!node || !node.latitude) return null;
              const now = Date.now() / 1000;
              const scheduleTime = greenWave.computed_at || now;
              const absoluteTrigger = scheduleTime + sched.trigger_at_sec;
              const absoluteEnd = absoluteTrigger + sched.hold_sec;
              const isActive = now >= absoluteTrigger && now <= absoluteEnd;
              const isPending = now < absoluteTrigger;
              if (!isActive && !isPending) return null;

              return (
                <Circle
                  key={`wave-${nodeId}`}
                  center={[node.latitude, node.longitude]}
                  radius={isActive ? 120 : 80}
                  pathOptions={{
                    stroke: true,
                    color: isActive ? '#10b981' : '#4f46e5',
                    weight: isActive ? 3 : 2,
                    opacity: isActive ? 0.85 : 0.45,
                    fill: false,
                    dashArray: isPending ? '5, 10' : undefined,
                  }}
                />
              );
            })}

          {/* Simulated Signal Nodes */}
          {nodes.map((node) => {
            const isEVNode =
              (evState.active && evState.node_id === node.node_id) ||
              activeVehicles.some((v) => v.currentNodeId === node.node_id);
            const isActiveWave = activeWaveNodeId === node.node_id;
            const activeGreen = node.active_green_lane ?? 0;

            return (
              <Marker
                key={node.node_id}
                position={[node.latitude, node.longitude]}
                icon={createNodeIcon(isEVNode, isActiveWave)}
                zIndexOffset={isEVNode ? 1000 : isActiveWave ? 500 : 0}
              >
                <Popup offset={[0, -14]}>
                  <div className="p-1 min-w-[190px]">
                    <div className="font-bold text-slate-900 dark:text-white text-sm">{node.name}</div>
                    <div className="text-xs text-slate-500 font-mono mb-2">
                      {node.node_id} · Simulated Signal
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-500">Green Lane</span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        Lane {activeGreen + 1}
                      </span>
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* Hospitals */}
          {hospitals.map((hospital) => (
            <Marker
              key={hospital.id}
              position={[hospital.latitude, hospital.longitude]}
              icon={createHospitalIcon((hospital.availableEmergencyBeds ?? 1) > 0)}
              zIndexOffset={500}
            >
              <Popup offset={[0, -14]}>
                <div className="p-1 min-w-[200px]">
                  <div className="font-bold text-red-600 dark:text-red-400 text-sm">
                    🏥 {hospital.name}
                  </div>
                  <div className="text-xs text-slate-500 mb-2">{hospital.address}</div>
                  <div className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Emergency Beds</span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        {hospital.availableEmergencyBeds ?? hospital.capacity}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Verification</span>
                      <span className={hospital.verified ? 'text-emerald-600' : 'text-amber-600'}>
                        {hospital.verified ? 'Verified ✓' : 'Unverified'}
                      </span>
                    </div>
                  </div>
                </div>
              </Popup>
            </Marker>
          ))}

          {/* All Active Emergency Vehicles */}
          {activeVehicles.map((v, idx) => (
            <Marker
              key={v.id}
              position={[v.latitude, v.longitude]}
              icon={createEVIcon(v.vehicleType, idx + 1)}
              zIndexOffset={2000 - idx * 10}
            >
              <Popup offset={[0, -16]}>
                <div className="p-1 min-w-[195px]">
                  <div className="font-bold text-indigo-600 dark:text-indigo-400 text-sm">
                    #{idx + 1} {v.callSign}
                  </div>
                  <div className="space-y-1 text-xs mt-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Hospital</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {v.assignedHospitalName || 'Routing'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">ETA</span>
                      <span className="font-mono font-bold text-emerald-600">
                        {Math.max(1, Math.ceil((v.etaSec || 60) / 60))} min
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Priority</span>
                      <span className="font-mono text-amber-600">
                        {v.priorityScore} (Sev {v.severity}/5)
                      </span>
                    </div>
                  </div>
                </div>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      </div>
    </div>
  );
};

export default MapPanel;
