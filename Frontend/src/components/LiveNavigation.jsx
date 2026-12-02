import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import L from 'leaflet';
import { Play, Pause, RotateCcw, Navigation, MapPin, Clock, Route, Gauge } from 'lucide-react';

// Calculate compass bearing between two GPS points
function getBearing(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// Haversine distance in kilometers
function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Classifies each edge along the route into 'smooth' (blue), 'moderate' (orange),
 * or 'heavy' (red) using:
 *  1. Real OSRM per-segment road speeds (when available)
 *  2. Road geometry turn/junction bottlenecks
 *  3. Proximity to DBSCAN accident hotspots along the corridor
 *  4. Overall ML congestion index calibration + spatial smoothing
 */
function analyzeRouteTraffic(route, hotspots = []) {
  const coords = route?.coordinates || [];
  if (coords.length < 2) {
    return {
      edgeLevels: [],
      edgeSpeedsKmh: [],
      spans: [],
      breakdown: { smoothPct: 100, moderatePct: 0, heavyPct: 0 }
    };
  }

  const edges = coords.length - 1;
  const segmentSpeeds = route?.segmentSpeeds || [];
  const segmentDistances = route?.segmentDistances || [];
  const hasOsrmSpeeds = segmentSpeeds.length >= edges;
  const mlCongestion = Number(route?.congestionIndex ?? 45);

  // Compute edge lengths in km and bearings
  const edgeLensKm = new Array(edges);
  const bearings = new Array(edges);
  let totalKm = 0;

  for (let i = 0; i < edges; i++) {
    const [lat1, lon1] = coords[i];
    const [lat2, lon2] = coords[i + 1];
    const distKm =
      segmentDistances[i] > 0
        ? segmentDistances[i] / 1000
        : haversineKm(lat1, lon1, lat2, lon2);
    edgeLensKm[i] = Math.max(0.001, distKm);
    totalKm += edgeLensKm[i];
    bearings[i] = getBearing(lat1, lon1, lat2, lon2);
  }

  // Baseline cruising speed (75th percentile of OSRM speeds)
  let cruiseKmh = 55;
  if (hasOsrmSpeeds) {
    const validKmh = segmentSpeeds
      .slice(0, edges)
      .map((s) => s * 3.6)
      .filter((k) => k > 2)
      .sort((a, b) => a - b);
    if (validKmh.length > 0) {
      cruiseKmh = validKmh[Math.floor(validKmh.length * 0.75)] || 55;
    }
  }

  const hotspotRadiusKm = Math.max(0.45, Math.min(2.5, totalKm * 0.04));
  const rawScores = new Array(edges);
  const rawSpeedsKmh = new Array(edges);

  for (let i = 0; i < edges; i++) {
    const midLat = (coords[i][0] + coords[i + 1][0]) / 2;
    const midLon = (coords[i][1] + coords[i + 1][1]) / 2;

    // 1. Speed signal
    let speedRisk = 0.2;
    let estKmh = 48;
    if (hasOsrmSpeeds && segmentSpeeds[i] > 0) {
      estKmh = segmentSpeeds[i] * 3.6;
      const ratio = estKmh / Math.max(cruiseKmh, 20);
      if (estKmh <= 18 || ratio <= 0.42) {
        speedRisk = 0.88;
      } else if (estKmh <= 34 || ratio <= 0.68) {
        speedRisk = 0.56;
      } else {
        speedRisk = Math.max(0.05, (1 - Math.min(1, ratio)) * 0.45);
      }
    }
    rawSpeedsKmh[i] = estKmh;

    // 2. Turn / intersection deceleration signal
    let turnRisk = 0;
    if (i > 0) {
      const diff = Math.abs(((bearings[i] - bearings[i - 1] + 540) % 360) - 180);
      if (diff > 20) {
        turnRisk = Math.min(0.65, (diff - 15) / 110);
      }
    }

    // 3. Accident hotspot proximity signal
    let hotspotRisk = 0;
    if (hotspots && hotspots.length > 0) {
      let minDist = Infinity;
      for (const hs of hotspots) {
        if (hs.center_lat != null && hs.center_lon != null) {
          const d = haversineKm(midLat, midLon, hs.center_lat, hs.center_lon);
          if (d < minDist) minDist = d;
        }
      }
      if (minDist <= hotspotRadiusKm * 0.45) {
        hotspotRisk = 0.78;
      } else if (minDist <= hotspotRadiusKm) {
        hotspotRisk = 0.45;
      }
    }

    // 4. Urban approach / destination density signal (realistic city entry/exit traffic)
    const t = i / Math.max(1, edges - 1);
    const endpointFactor = Math.exp(-Math.pow(t / 0.14, 2)) + Math.exp(-Math.pow((1 - t) / 0.14, 2));
    const urbanApproachRisk = Math.min(0.45, endpointFactor * 0.22);

    const mlBias = (mlCongestion - 40) / 240;

    if (hasOsrmSpeeds) {
      rawScores[i] =
        0.52 * speedRisk +
        0.25 * hotspotRisk +
        0.15 * turnRisk +
        0.08 * urbanApproachRisk +
        mlBias;
    } else {
      rawScores[i] =
        0.42 * hotspotRisk +
        0.33 * turnRisk +
        0.25 * urbanApproachRisk +
        mlBias;
    }
  }

  // Spatial smoothing so corridors appear as realistic contiguous stretches (Blue -> Orange -> Red -> Orange -> Blue)
  const windowHalf = Math.max(1, Math.min(10, Math.round(edges * 0.02)));
  const smoothed = new Array(edges);
  for (let i = 0; i < edges; i++) {
    let sum = 0;
    let count = 0;
    const start = Math.max(0, i - windowHalf);
    const end = Math.min(edges - 1, i + windowHalf);
    for (let j = start; j <= end; j++) {
      sum += rawScores[j];
      count++;
    }
    smoothed[i] = sum / count;
  }

  // Calibrate heavy & moderate share dynamically from ML congestionIndex while preserving real spatial hotspots
  const sortedScores = [...smoothed].sort((a, b) => a - b);
  const targetHeavyShare =
    mlCongestion >= 70 ? 0.22 : mlCongestion >= 45 ? 0.12 : mlCongestion >= 25 ? 0.06 : 0.02;
  const targetModShare =
    mlCongestion >= 70 ? 0.34 : mlCongestion >= 45 ? 0.26 : mlCongestion >= 25 ? 0.16 : 0.08;

  const heavyIdx = Math.min(edges - 1, Math.max(0, Math.floor(edges * (1 - targetHeavyShare))));
  const modIdx = Math.min(edges - 1, Math.max(0, Math.floor(edges * (1 - targetHeavyShare - targetModShare))));

  const heavyCut = Math.max(0.36, sortedScores[heavyIdx]);
  const modCut = Math.max(0.22, sortedScores[modIdx]);

  const edgeLevels = new Array(edges);
  const edgeSpeedsKmh = new Array(edges);
  let smoothKm = 0;
  let modKm = 0;
  let heavyKm = 0;

  for (let i = 0; i < edges; i++) {
    const score = smoothed[i];
    let level = 'smooth';
    if (score >= heavyCut || score >= 0.62) {
      level = 'heavy';
      heavyKm += edgeLensKm[i];
      edgeSpeedsKmh[i] = Math.round(Math.min(rawSpeedsKmh[i], 18));
    } else if (score >= modCut || score >= 0.38) {
      level = 'moderate';
      modKm += edgeLensKm[i];
      edgeSpeedsKmh[i] = Math.round(Math.min(Math.max(rawSpeedsKmh[i], 20), 34));
    } else {
      smoothKm += edgeLensKm[i];
      edgeSpeedsKmh[i] = Math.round(Math.max(rawSpeedsKmh[i], 42));
    }
    edgeLevels[i] = level;
  }

  // Group contiguous edges of the same traffic level into gapless polylines
  const spans = [];
  let spanStart = 0;
  for (let i = 1; i <= edges; i++) {
    if (i === edges || edgeLevels[i] !== edgeLevels[spanStart]) {
      spans.push({
        level: edgeLevels[spanStart],
        coords: coords.slice(spanStart, i + 1)
      });
      spanStart = i;
    }
  }

  const safeTotal = Math.max(0.001, totalKm);
  const heavyPct = Math.round((heavyKm / safeTotal) * 100);
  const moderatePct = Math.round((modKm / safeTotal) * 100);
  const smoothPct = Math.max(0, 100 - heavyPct - moderatePct);

  return {
    edgeLevels,
    edgeSpeedsKmh,
    spans,
    breakdown: { smoothPct, moderatePct, heavyPct }
  };
}

export default function LiveNavigation({
  routes,
  selectedRouteId = 0,
  setSelectedRouteId,
  startQuery,
  destQuery,
  hotspots = [],
  autoPlay = false,
  onAutoPlayConsumed
}) {
  const mapRef      = useRef(null);
  const mapInst     = useRef(null);
  const routeLayer  = useRef(null);
  const markerLayer = useRef(null);
  const vehicleMark = useRef(null);
  const timeoutRef  = useRef(null);

  const [playing,   setPlaying]   = useState(false);
  const [stepIdx,   setStepIdx]   = useState(0);
  const [finished,  setFinished]  = useState(false);

  const speed = 1;

  // Determine the active route based on selectedRouteId
  const currentRoute = (routes && routes.find((r) => r.id === selectedRouteId)) || routes?.[0];
  const coords = currentRoute?.coordinates || [];
  const hasRoute = coords.length > 1;

  const trafficAnalysis = useMemo(
    () => analyzeRouteTraffic(currentRoute, hotspots),
    [currentRoute, hotspots]
  );

  const totalKm     = currentRoute?.distanceKm ? parseFloat(currentRoute.distanceKm) : 0;
  const progressPct = hasRoute ? (stepIdx / (coords.length - 1)) : 0;
  const coveredKm   = totalKm * progressPct;
  const remainKm    = Math.max(0, totalKm - coveredKm).toFixed(1);

  const baseDuration = currentRoute?.durationMins || Math.ceil((totalKm / 45) * 60);
  const etaMins = Math.max(0, Math.ceil(baseDuration * (1 - progressPct)));

  const currentEdgeIdx = Math.min(stepIdx, Math.max(0, trafficAnalysis.edgeLevels.length - 1));
  const currentLevel = trafficAnalysis.edgeLevels[currentEdgeIdx] || 'smooth';
  const currentSpeedKmh = trafficAnalysis.edgeSpeedsKmh[currentEdgeIdx] || 50;

  // ── Initialise Leaflet map once ─────────────────────────────────────────
  useEffect(() => {
    if (!mapRef.current || mapInst.current) return;
    const map = L.map(mapRef.current, { zoomControl: false }).setView([20, 78], 5);
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 18, attribution: 'Tiles © Esri' }
    ).addTo(map);
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 18 }
    ).addTo(map);
    mapInst.current = map;
    routeLayer.current = L.layerGroup().addTo(map);
    markerLayer.current = L.layerGroup().addTo(map);
  }, []);

  // ── Draw traffic-colored route segments whenever route or hotspots change ─
  useEffect(() => {
    const map = mapInst.current;
    const rl  = routeLayer.current;
    if (!map || !rl) return;

    rl.clearLayers();
    if (!hasRoute) return;

    // Dark outer casing for crisp GPS contrast
    L.polyline(coords, {
      color: '#0f172a',
      weight: 9,
      opacity: 0.85,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(rl);

    const drawOrder = ['smooth', 'moderate', 'heavy'];
    const styleByLevel = {
      smooth:   { color: '#3b82f6', weight: 5,   opacity: 0.92, label: null },
      moderate: { color: '#f97316', weight: 6,   opacity: 0.96, label: '🟠 Moderate Traffic Slowdown' },
      heavy:    { color: '#ef4444', weight: 6.5, opacity: 1.0,  label: '🔴 Heavy Traffic Congestion' },
    };

    drawOrder.forEach((lvl) => {
      const style = styleByLevel[lvl];
      trafficAnalysis.spans
        .filter((s) => s.level === lvl)
        .forEach((span) => {
          const line = L.polyline(span.coords, {
            color: style.color,
            weight: style.weight,
            opacity: style.opacity,
            lineCap: 'round',
            lineJoin: 'round',
          }).addTo(rl);
          if (style.label) {
            line.bindTooltip(style.label, { sticky: true });
          }
        });
    });
  }, [trafficAnalysis, hasRoute, coords]);

  // ── Reset pins & vehicle marker when selected route changes ─────────────
  useEffect(() => {
    const map = mapInst.current;
    const ml  = markerLayer.current;
    if (!map || !ml) return;

    ml.clearLayers();
    vehicleMark.current = null;
    setStepIdx(0);
    setPlaying(false);
    setFinished(false);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);

    if (!hasRoute) return;

    // Start pin
    L.circleMarker(coords[0], {
      radius: 9, fillColor: '#10b981', color: '#fff', weight: 2, fillOpacity: 1,
    }).addTo(ml).bindPopup('🟢 Start');

    // End pin
    L.circleMarker(coords[coords.length - 1], {
      radius: 9, fillColor: '#ef4444', color: '#fff', weight: 2, fillOpacity: 1,
    }).addTo(ml).bindPopup('🔴 Destination');

    // Fit map to route
    map.fitBounds(L.polyline(coords).getBounds(), { padding: [50, 50] });

    // Initial vehicle marker at start
    const bearing = getBearing(coords[0][0], coords[0][1], coords[1][0], coords[1][1]);
    const icon = makeIcon(bearing);
    vehicleMark.current = L.marker(coords[0], { icon, zIndexOffset: 1000 }).addTo(ml);

    if (autoPlay) {
      setPlaying(true);
      if (onAutoPlayConsumed) onAutoPlayConsumed();
    }
  }, [currentRoute, selectedRouteId]);

  // ── Animation tick ──────────────────────────────────────────────────────
  const tick = useCallback(() => {
    setStepIdx((prev) => {
      const next = prev + 1;
      if (next >= coords.length) {
        setPlaying(false);
        setFinished(true);
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        return coords.length - 1;
      }

      const pos = coords[next];
      const bearing =
        next < coords.length - 1
          ? getBearing(pos[0], pos[1], coords[next + 1][0], coords[next + 1][1])
          : 0;

      if (vehicleMark.current) {
        vehicleMark.current.setLatLng(pos);
        vehicleMark.current.setIcon(makeIcon(bearing));
        mapInst.current?.panTo(pos, { animate: true, duration: 0.25 });
      }
      return next;
    });
  }, [coords]);

  // ── Traffic-aware adaptive simulation speed (slows on orange & red) ─────
  useEffect(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (!playing || !hasRoute || finished) return;

    const baseMs = Math.max(25, Math.min(400, Math.round(35000 / coords.length)));
    const trafficMultiplier =
      currentLevel === 'heavy' ? 4.5 : currentLevel === 'moderate' ? 2.4 : 1.0;
    const ms = Math.round((baseMs * trafficMultiplier) / speed);

    timeoutRef.current = setTimeout(() => {
      tick();
    }, ms);

    return () => clearTimeout(timeoutRef.current);
  }, [playing, stepIdx, finished, tick, hasRoute, coords.length, currentLevel]);

  // ── Helpers ─────────────────────────────────────────────────────────────
  function makeIcon(bearing) {
    return L.divIcon({
      html: `<div style="
        transform: rotate(${bearing}deg);
        transition: transform 0.2s ease;
        display: flex;
        align-items: center;
        justify-content: center;
      ">
        <svg viewBox="0 0 24 24" width="28" height="28" stroke="white" stroke-width="2.5" fill="#3b82f6" style="filter: drop-shadow(0px 3px 5px rgba(0,0,0,0.6));">
          <path d="M12 2L3 21L12 17L21 21L12 2Z" stroke-linejoin="round" stroke-linecap="round"/>
        </svg>
      </div>`,
      className: '',
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
  }

  const handleReset = () => {
    setPlaying(false);
    setFinished(false);
    setStepIdx(0);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (vehicleMark.current && coords[0]) {
      vehicleMark.current.setLatLng(coords[0]);
      vehicleMark.current.setIcon(makeIcon(0));
      mapInst.current?.panTo(coords[0], { animate: true });
    }
  };

  const levelBadge = {
    smooth:   { label: 'Smooth Flow',      cls: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
    moderate: { label: 'Moderate Traffic', cls: 'bg-orange-500/15 text-orange-400 border-orange-500/30' },
    heavy:    { label: 'Heavy Congestion', cls: 'bg-red-500/15 text-red-400 border-red-500/30' },
  }[currentLevel];

  return (
    <div className="flex-1 h-full bg-[#0d121d] text-slate-200 flex overflow-hidden font-sans">

      {/* ── LEFT CONTROL PANEL ──────────────────────────── */}
      <div className="w-[340px] bg-[#0d121d] border-r border-slate-800 p-5 flex flex-col gap-4 overflow-y-auto select-none">

        {/* Header */}
        <div className="flex items-center gap-3 pb-4 border-b border-slate-800">
          <div className="p-2 bg-blue-500/10 text-blue-400 rounded-lg border border-blue-500/20">
            <Navigation className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
              Live Navigation
              {playing && <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />}
            </h2>
            <p className="text-[10px] text-slate-400">Real-Time Traffic-Aware GPS</p>
          </div>
        </div>

        {/* No Route State */}
        {!hasRoute && (
          <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-10">
            <div className="text-5xl">🗺️</div>
            <p className="text-sm font-semibold text-slate-400">No Route Planned</p>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Go to the <span className="text-blue-400 font-medium">Route Planner</span> tab, search a route first, then come back here to simulate GPS navigation.
            </p>
          </div>
        )}

        {/* Route Info */}
        {hasRoute && (
          <>
            <div className="bg-[#141b29] border border-slate-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                  {currentRoute?.name || 'Active Route'}
                </span>
                <span className={`text-[10px] px-2 py-0.5 rounded font-semibold ${
                  (currentRoute?.congestionIndex || 0) > 70
                    ? 'bg-red-500/20 text-red-400'
                    : (currentRoute?.congestionIndex || 0) > 45
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-emerald-500/20 text-emerald-400'
                }`}>
                  {currentRoute?.congestionIndex ? `${currentRoute.congestionIndex}% Congestion` : 'Optimal'}
                </span>
              </div>

              {/* Route Switching Tabs */}
              {routes && routes.length > 1 && setSelectedRouteId && (
                <div className="flex gap-1.5 p-1 bg-[#0d121d] rounded-lg border border-slate-800/80">
                  {routes.map((rt) => (
                    <button
                      key={rt.id}
                      onClick={() => setSelectedRouteId(rt.id)}
                      className={`flex-1 py-1.5 px-2 rounded-md text-[10px] font-semibold transition-all cursor-pointer ${
                        selectedRouteId === rt.id
                          ? 'bg-amber-500 text-slate-950 shadow-sm'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                      }`}
                    >
                      {rt.id === 0 ? 'Optimal' : `Alt ${rt.id}`}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-start gap-2 pt-1">
                <div className="w-2 h-2 rounded-full bg-emerald-400 mt-1.5 flex-shrink-0" />
                <div>
                  <p className="text-[9px] text-slate-500 uppercase font-bold">From</p>
                  <p className="text-[11px] text-slate-200 font-medium">{startQuery || 'Start Point'}</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <div className="w-2 h-2 rounded-full bg-rose-400 mt-1.5 flex-shrink-0" />
                <div>
                  <p className="text-[9px] text-slate-500 uppercase font-bold">To</p>
                  <p className="text-[11px] text-slate-200 font-medium">{destQuery || 'Destination'}</p>
                </div>
              </div>
            </div>

            {/* Live Segment Status */}
            <div className={`border rounded-xl p-3 flex items-center justify-between ${levelBadge.cls}`}>
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4" />
                <div>
                  <p className="text-[9px] uppercase font-bold opacity-80">Current Segment</p>
                  <p className="text-xs font-bold">{levelBadge.label}</p>
                </div>
              </div>
              <span className="text-sm font-mono font-bold">{currentSpeedKmh} km/h</span>
            </div>

            {/* Live Stats Grid */}
            <div className="grid grid-cols-2 gap-2">
              <div className="bg-[#141b29] border border-slate-800 rounded-xl p-3 text-center">
                <Route className="w-4 h-4 text-blue-400 mx-auto mb-1" />
                <p className="text-lg font-bold text-slate-100">{totalKm.toFixed(1)}</p>
                <p className="text-[9px] text-slate-500">Total km</p>
              </div>
              <div className="bg-[#141b29] border border-slate-800 rounded-xl p-3 text-center">
                <Clock className="w-4 h-4 text-amber-400 mx-auto mb-1" />
                <p className="text-lg font-bold text-slate-100">{finished ? '0' : etaMins}</p>
                <p className="text-[9px] text-slate-500">ETA (mins)</p>
              </div>
              <div className="bg-[#141b29] border border-slate-800 rounded-xl p-3 text-center col-span-2">
                <MapPin className="w-4 h-4 text-emerald-400 mx-auto mb-1" />
                <p className="text-lg font-bold text-slate-100">{remainKm}</p>
                <p className="text-[9px] text-slate-500">km remaining</p>
              </div>
            </div>

            {/* Finished Banner */}
            {finished && (
              <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3.5 text-center">
                <p className="text-2xl mb-1">🎉</p>
                <p className="text-sm font-bold text-emerald-400">Destination reached successfully</p>
              </div>
            )}

            {/* Playback Controls */}
            <div className="bg-[#141b29] border border-slate-800 rounded-xl p-4 space-y-3">
              <p className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Navigation Controls</p>

              <div className="flex gap-2">
                <button
                  onClick={() => { if (!finished) setPlaying((p) => !p); }}
                  disabled={finished}
                  className={`flex-1 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer
                    ${finished ? 'bg-slate-800 text-slate-600 cursor-not-allowed' :
                      playing ? 'bg-amber-500/20 border border-amber-500/40 text-amber-400 hover:bg-amber-500/30'
                              : 'bg-blue-500/20 border border-blue-500/40 text-blue-400 hover:bg-blue-500/30'}`}
                >
                  {playing
                    ? <><Pause className="w-3.5 h-3.5" /> Pause Tracking</>
                    : <><Play  className="w-3.5 h-3.5" /> {finished ? 'Done' : stepIdx === 0 ? 'Start Navigation' : 'Resume Tracking'}</>
                  }
                </button>
                <button
                  onClick={handleReset}
                  className="px-3.5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition cursor-pointer"
                  title="Reset to start"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── RIGHT MAP PANEL ─────────────────────────────── */}
      <div className="flex-1 h-full flex flex-col relative">

        {/* Top bar */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800 bg-[#0a0f18]">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-bold text-slate-100">
              {hasRoute ? `${startQuery?.split(',')[0] || 'Start'} → ${destQuery?.split(',')[0] || 'Destination'}` : 'Awaiting Route'}
            </h3>
            {hasRoute && currentRoute?.name && (
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-800 text-amber-400 border border-amber-500/30">
                {currentRoute.name}
              </span>
            )}
          </div>
          {playing && (
            <div className="flex items-center gap-2 bg-blue-500/10 border border-blue-500/20 px-3 py-1.5 rounded-lg">
              <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
              <span className="text-[11px] text-blue-300 font-medium">Tracking Active</span>
            </div>
          )}
          {finished && (
            <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1.5 rounded-lg">
              <span className="text-[11px] text-emerald-300 font-medium">✅ Arrived</span>
            </div>
          )}
        </div>

        {/* Leaflet Map */}
        <div ref={mapRef} className="flex-1" style={{ background: '#0a0f18' }} />

        {/* Traffic Legend Overlay */}
        {hasRoute && (
          <div className="absolute bottom-5 left-5 z-[1000] bg-[#0d121d]/90 backdrop-blur-md border border-slate-700/80 rounded-xl px-3.5 py-2.5 shadow-xl flex items-center gap-4 text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-blue-500 inline-block" />
              <span className="text-slate-300">Smooth</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-orange-500 inline-block" />
              <span className="text-slate-300">Moderate Traffic</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-1.5 rounded-full bg-red-500 inline-block" />
              <span className="text-slate-300">High Traffic</span>
            </div>
          </div>
        )}
      </div>

    </div>
  );
}
