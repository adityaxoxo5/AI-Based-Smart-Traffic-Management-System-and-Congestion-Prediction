import React, { useState, useEffect } from 'react';
import { Ambulance, MapPin, Zap, Phone, PhoneCall, Shield, CheckCircle2 } from 'lucide-react';
import { API_BASE } from '../config';

// Loaded from Frontend/.env.local (VITE_EMERGENCY_PHONE), which is ignored by .gitignore
const FACILITY_PHONE_NUMBER = import.meta.env.VITE_EMERGENCY_PHONE || '+91 00000 00000';
const POLICE_HELPLINE = '100';
const AMBULANCE_HELPLINE = '101';

const toTelHref = (num) => `tel:${num.replace(/[^+\d]/g, '')}`;

export default function EmergencyDispatch({ startCoords, destCoords, startQuery, destQuery }) {
  const [incidentType, setIncidentType] = useState('Medical Emergency');
  const [dispatchResult, setDispatchResult] = useState(null);
  const [selectedHub, setSelectedHub] = useState(null);
  const [loading, setLoading] = useState(false);

  const activeLat = startCoords?.lat || 17.3850;
  const activeLon = startCoords?.lon || 78.4867;
  const routeLabel = startQuery && destQuery
    ? `${startQuery.split(',')[0]} → ${destQuery.split(',')[0]}`
    : 'Active Searched Route Corridor';

  const handleDispatch = async (currentIncidentType = incidentType) => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/emergency/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_lat: activeLat,
          incident_lon: activeLon,
          incident_type: currentIncidentType,
          route_hint: routeLabel
        }),
      });
      const data = await res.json();
      setDispatchResult(data);
      const defaultHub = data?.assigned_hub || data?.all_stations?.[0] || null;
      setSelectedHub(defaultHub);
    } catch (err) {
      console.error('Dispatch error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    handleDispatch(incidentType);
  }, [startCoords, destCoords]);

  const handleTypeChange = (e) => {
    const newType = e.target.value;
    setIncidentType(newType);
    handleDispatch(newType);
  };

  const showDualEmergencyButtons =
    incidentType === 'Fire Incident' || incidentType === 'Vehicle Collision';

  const activePlace = selectedHub || dispatchResult?.assigned_hub || null;

  return (
    <div className="w-[420px] h-full bg-[#0d121d]/95 border-r border-slate-800 p-5 z-10 flex flex-col justify-between select-none overflow-y-auto font-sans">
      <div className="space-y-4">
        {/* Title */}
        <div className="flex items-center space-x-3 pb-4 border-b border-slate-800">
          <div className="p-2 bg-rose-500/10 text-rose-400 rounded-lg border border-rose-500/20">
            <Ambulance className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-100">
              Emergency Vehicle Dispatch
            </h2>
            <p className="text-[10px] text-slate-400">Select any place below to call or dispatch</p>
          </div>
        </div>

        {/* Current Active Route Banner */}
        <div className="bg-[#141b29] border border-slate-800 p-3 rounded-xl">
          <span className="text-[10px] text-slate-400 font-mono uppercase block mb-1">Route Corridor:</span>
          <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-rose-400" />
            {routeLabel}
          </span>
        </div>

        {/* Incident Trigger Form (Dropdown + Dispatch Button) */}
        <div className="bg-[#141b29] border border-slate-800 p-4 rounded-xl space-y-3">
          <div>
            <label className="text-[11px] text-slate-400 block mb-1 font-medium">Select Incident Type</label>
            <select
              value={incidentType}
              onChange={handleTypeChange}
              className="w-full bg-[#0d121d] border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-rose-500 cursor-pointer"
            >
              <option value="Medical Emergency">🏥 Medical Emergency</option>
              <option value="Fire Incident">🚒 Fire Incident</option>
              <option value="Vehicle Collision">🚓 Vehicle Collision</option>
            </select>
          </div>

          <button
            onClick={() => handleDispatch(incidentType)}
            disabled={loading}
            className="w-full bg-rose-500 hover:bg-rose-400 text-slate-950 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition shadow-md shadow-rose-500/20 cursor-pointer uppercase tracking-wider"
          >
            <Zap className="w-3.5 h-3.5 fill-current" />
            {loading ? 'DISPATCHING NEAREST FACILITY...' : 'DISPATCH NEAREST UNIT'}
          </button>
        </div>

        {/* Selectable Emergency Facilities List */}
        {dispatchResult?.all_stations && (
          <div className="bg-[#141b29] border border-slate-800 p-4 rounded-xl">
            <div className="flex items-center justify-between mb-2.5">
              <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                Select a Place ({dispatchResult.all_stations.length})
              </h4>
              <span className="text-[10px] text-amber-400 font-mono">{FACILITY_PHONE_NUMBER}</span>
            </div>
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {dispatchResult.all_stations.map((hub) => {
                const isSelected = activePlace?.id === hub.id;
                const isNearest = dispatchResult.assigned_hub?.id === hub.id;
                return (
                  <button
                    key={hub.id}
                    type="button"
                    onClick={() => setSelectedHub(hub)}
                    className={`w-full text-left flex items-center justify-between gap-2 p-2.5 rounded-lg border transition cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500/15 border-amber-500 ring-1 ring-amber-500/40'
                        : 'bg-[#0d121d] border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <MapPin className={`w-3.5 h-3.5 flex-shrink-0 ${isSelected ? 'text-amber-400' : 'text-slate-500'}`} />
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-slate-200 truncate">{hub.name}</div>
                        <div className="text-[9px] text-slate-400 flex items-center gap-1.5">
                          <span>{hub.type}</span>
                          {isNearest && (
                            <span className="px-1.5 py-0.2 bg-emerald-500/15 text-emerald-400 rounded text-[8px] font-semibold">
                              Nearest
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    {isSelected && (
                      <CheckCircle2 className="w-4 h-4 text-amber-400 flex-shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Call Action Section */}
      <div className="pt-4 mt-4 border-t border-slate-800 space-y-2.5">
        {activePlace && (
          <div className="bg-[#141b29] border border-slate-800 rounded-xl px-3 py-2 flex items-center justify-between">
            <div className="min-w-0">
              <span className="text-[9px] uppercase tracking-wider text-slate-400 block">Selected Place</span>
              <span className="text-[11px] font-bold text-slate-100 truncate block">{activePlace.name}</span>
            </div>
            <span className="text-[11px] font-mono font-bold text-emerald-400 shrink-0 ml-2">
              {FACILITY_PHONE_NUMBER}
            </span>
          </div>
        )}

        {/* Primary Call Button for Selected Place (Medical, Fire, Vehicle Collision/Police) */}
        <a
          href={toTelHref(FACILITY_PHONE_NUMBER)}
          className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-slate-950 font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition cursor-pointer"
        >
          <PhoneCall className="w-4 h-4" />
          <span>
            Call {activePlace ? activePlace.name : 'Selected Place'} ({FACILITY_PHONE_NUMBER})
          </span>
        </a>

        {/* Direct Police (100) & Ambulance (101) Buttons for Fire Incident & Vehicle Collision */}
        {showDualEmergencyButtons && (
          <div className="grid grid-cols-2 gap-2">
            <a
              href={toTelHref(POLICE_HELPLINE)}
              className="py-2.5 px-3 rounded-xl bg-blue-500/20 hover:bg-blue-500/30 border border-blue-500/40 text-blue-300 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Call Police ({POLICE_HELPLINE})</span>
            </a>
            <a
              href={toTelHref(AMBULANCE_HELPLINE)}
              className="py-2.5 px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>Call Ambulance ({AMBULANCE_HELPLINE})</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
