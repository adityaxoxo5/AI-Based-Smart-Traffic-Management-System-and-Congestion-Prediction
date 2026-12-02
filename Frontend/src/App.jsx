import React, { useState, useEffect } from 'react';
import { API_BASE } from './config';
import Sidebar from './components/Sidebar';
import MapView from './components/MapView';
import RoutePlanner from './components/RoutePlanner';
import AnalyticsDashboard from './components/AnalyticsDashboard';
import AccidentHotspots from './components/AccidentHotspots';
import AITrafficAssistant from './components/AITrafficAssistant';
import EmergencyDispatch from './components/EmergencyDispatch';
import SignalController from './components/SignalController';
import VehicleDetection from './components/VehicleDetection';
import LiveNavigation from './components/LiveNavigation';

export default function App() {
  const [activeTab, setActiveTab] = useState('route');
  
  const [startQuery, setStartQuery] = useState('');
  const [destQuery, setDestQuery] = useState('');
  const [startCoords, setStartCoords] = useState(null);

  const [destCoords, setDestCoords] = useState(null);
  const [routes, setRoutes] = useState([]);
  const [selectedRouteId, setSelectedRouteId] = useState(0);

  const [hotspots, setHotspots] = useState([]);

  // Auto-fetch default regional hotspots on initial load
  useEffect(() => {
    fetch(`${API_BASE}/api/hotspots`)
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setHotspots(data);
        }
      })
      .catch((err) => console.warn("Could not pre-fetch default hotspots:", err));
  }, []);

  const handleRoutesFound = (foundRoutes, start, dest) => {
    setRoutes(foundRoutes);
    setSelectedRouteId(0);
    setStartCoords(start);
    setDestCoords(dest);

    fetch(`${API_BASE}/api/hotspots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        start_lat: start.lat,
        start_lon: start.lon,
        dest_lat: dest.lat,
        dest_lon: dest.lon,
        route_coords: foundRoutes[0]?.coordinates || []
      })
    })
      .then((res) => res.json())
      .then((data) => setHotspots(data))
      .catch((err) => console.error("Error fetching route hotspots:", err));
  };

  // Tabs that render their own full-screen map (hide the main MapView)
  const fullScreenTabs = ['signals', 'detection', 'navigate'];

  const [autoStartNav, setAutoStartNav] = useState(false);

  const handleStartNavigation = () => {
    setAutoStartNav(true);
    setActiveTab('navigate');
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0d121d]">
      <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} />

      {activeTab === 'route' && (
        <RoutePlanner 
          startQuery={startQuery}
          setStartQuery={setStartQuery}
          destQuery={destQuery}
          setDestQuery={setDestQuery}
          startCoords={startCoords}
          setStartCoords={setStartCoords}
          destCoords={destCoords}
          setDestCoords={setDestCoords}
          routes={routes}
          setRoutes={setRoutes}
          selectedRouteId={selectedRouteId}
          setSelectedRouteId={setSelectedRouteId}
          onRoutesFound={handleRoutesFound}
          onStartNavigation={handleStartNavigation}
        />
      )}
      {activeTab === 'navigate' && (
        <LiveNavigation
          routes={routes}
          selectedRouteId={selectedRouteId}
          setSelectedRouteId={setSelectedRouteId}
          startQuery={startQuery}
          destQuery={destQuery}
          hotspots={hotspots}
          autoPlay={autoStartNav}
          onAutoPlayConsumed={() => setAutoStartNav(false)}
        />
      )}
      {activeTab === 'analytics' && <AnalyticsDashboard startCoords={startCoords} destCoords={destCoords} />}
      {activeTab === 'signals'   && <SignalController />}
      {activeTab === 'detection' && <VehicleDetection />}
      {activeTab === 'hotspots'  && <AccidentHotspots hotspots={hotspots} />}
      {activeTab === 'insights'  && <AITrafficAssistant />}
      {activeTab === 'dispatch'  && (
        <EmergencyDispatch 
          startCoords={startCoords}
          destCoords={destCoords}
          startQuery={startQuery}
          destQuery={destQuery}
        />
      )}

      {!fullScreenTabs.includes(activeTab) && (
        <div className="flex-1 h-full relative">
          <MapView
            routes={routes}
            selectedRouteId={selectedRouteId}
            startCoords={startCoords}
            destCoords={destCoords}
            hotspots={hotspots}
            activeTab={activeTab}
          />
        </div>
      )}
    </div>
  );
}
