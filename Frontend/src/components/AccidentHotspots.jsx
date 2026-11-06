import React from 'react';
import { MapPin, ShieldAlert } from 'lucide-react';

const AccidentHotspots = ({ hotspots }) => {
  return (
    <div className="w-[380px] bg-[#0d121d]/95 backdrop-blur-md border-r border-slate-800 p-5 z-10 overflow-y-auto text-slate-200">
      <div className="mb-6">
        <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-rose-500" />
          <span>Accident Hotspots</span>
        </h2>
        <p className="text-xs text-slate-400 mt-1">
          Identified Accident-Prone Zones Along Route
        </p>
      </div>

      <div className="space-y-3">
        {hotspots.length === 0 ? (
          <div className="p-4 bg-[#131a28] border border-slate-800 rounded-lg text-center">
            <p className="text-xs text-slate-400">No hotspots loaded</p>
            <p className="text-[10px] text-slate-500 mt-1">Search a route in Route Planner to detect corridor hotspots.</p>
          </div>
        ) : (
          hotspots.map((item, idx) => (
            <div
              key={idx}
              className="p-3.5 bg-[#131a28] border border-slate-800 rounded-lg hover:border-slate-700 transition flex items-center space-x-3"
            >
              <div className="p-2 bg-rose-500/10 text-rose-400 rounded-lg border border-rose-500/20 shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-100 font-sans leading-snug">
                  {item.area_name}
                </p>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default AccidentHotspots;
