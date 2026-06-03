/**
 * MapComponent.web.jsx  — Leaflet + OSRM Directions (Web version)
 *
 * Expo automatically uses this file on web platform.
 * No API key needed.
 */

import React, { useMemo } from "react";

const safe = (coord) => {
  if (!coord) return null;
  const lat = Number(coord.latitude ?? coord.lat);
  const lng = Number(coord.longitude ?? coord.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
};

const buildHtml = (fromCoord, toCoord, busCoord, route) => {
  const from = safe(fromCoord);
  const to   = safe(toCoord);
  const bus  = safe(busCoord);

  const center = from ?? bus ?? to ?? [31.4504, 73.135];
  const zoom   = from && to ? 12 : 13;

  const fallbackPoly =
    route && route.length > 1
      ? JSON.stringify(route.map((p) => [Number(p.latitude), Number(p.longitude)]))
      : "null";

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"/>
  <style>
    *{margin:0;padding:0;box-sizing:border-box}
    html,body,#map{width:100%;height:100%;background:#dde8e4}
    #loader{
      position:absolute;top:0;left:0;right:0;bottom:0;
      background:rgba(255,255,255,0.78);
      display:flex;flex-direction:column;
      align-items:center;justify-content:center;
      z-index:9999;font-family:sans-serif;transition:opacity .4s;
    }
    #loader.hidden{opacity:0;pointer-events:none}
    .spinner{width:36px;height:36px;border:4px solid #e5e7eb;
      border-top-color:#3B82F6;border-radius:50%;
      animation:spin .8s linear infinite;margin-bottom:10px;}
    #loader p{color:#374151;font-size:13px;font-weight:600}
    .bus-wrap{position:relative;width:36px;height:36px}
    .bus-emoji{font-size:26px;line-height:36px;text-align:center;
      filter:drop-shadow(0 2px 4px rgba(0,0,0,.5));
      animation:busFloat 2s ease-in-out infinite}
    @keyframes busFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}
    @keyframes spin{to{transform:rotate(360deg)}}
    #infobar{
      position:absolute;bottom:10px;left:10px;right:10px;
      background:rgba(255,255,255,0.93);border-radius:12px;padding:8px 14px;
      display:flex;align-items:center;gap:10px;
      box-shadow:0 2px 10px rgba(0,0,0,.15);
      font-family:sans-serif;z-index:1000;transition:opacity .3s;
    }
    #infobar.hidden{opacity:0;pointer-events:none}
    .info-item{display:flex;flex-direction:column;align-items:center;flex:1}
    .info-label{font-size:10px;color:#6B7280;font-weight:600;text-transform:uppercase;letter-spacing:.5px}
    .info-value{font-size:15px;font-weight:800;color:#111827;margin-top:1px}
    .info-divider{width:1px;height:32px;background:#E5E7EB}
  </style>
</head>
<body>
<div id="loader"><div class="spinner"></div><p id="loader-text">Loading map…</p></div>
<div id="map"></div>
<div id="infobar" class="hidden">
  <div class="info-item"><span class="info-label">📍 Distance</span><span class="info-value" id="info-dist">--</span></div>
  <div class="info-divider"></div>
  <div class="info-item"><span class="info-label">⏱ Duration</span><span class="info-value" id="info-dur">--</span></div>
  <div class="info-divider"></div>
  <div class="info-item"><span class="info-label">🛣 Route</span><span class="info-value" id="info-turns">--</span></div>
</div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
(function(){
  var FROM=${JSON.stringify(from)};
  var TO=${JSON.stringify(to)};
  var BUS=${JSON.stringify(bus)};
  var FALLBACK=${fallbackPoly};

  var map=L.map('map',{center:${JSON.stringify(center)},zoom:${zoom},zoomControl:true,attributionControl:false});
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19}).addTo(map);

  function pinIcon(emoji,label){
    return L.divIcon({className:'',
      html:'<div style="display:flex;flex-direction:column;align-items:center">'
        +'<div style="background:#fff;border-radius:50%;width:34px;height:34px;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,.35);font-size:18px">'+emoji+'</div>'
        +'<div style="background:#1F2937;color:#fff;font-size:9px;font-weight:700;border-radius:4px;padding:2px 6px;margin-top:3px;white-space:nowrap">'+label+'</div>'
        +'<div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid #1F2937;margin-top:-1px"></div>'
        +'</div>',
      iconSize:[50,56],iconAnchor:[25,56]});
  }

  if(FROM) L.marker(FROM,{icon:pinIcon('📍','Start'),zIndexOffset:500}).addTo(map).bindPopup('<b>Start Location</b>');
  if(TO)   L.marker(TO,{icon:pinIcon('🏁','Destination'),zIndexOffset:500}).addTo(map).bindPopup('<b>Destination</b>');
  if(BUS){
    var bIcon=L.divIcon({className:'',html:'<div class="bus-wrap"><div class="bus-emoji">🚌</div></div>',iconSize:[36,36],iconAnchor:[18,18]});
    L.marker(BUS,{icon:bIcon,zIndexOffset:1000}).addTo(map).bindPopup('<b>🚌 Live Bus</b>');
  }

  var routeLayer=null;
  function drawRoute(coords,color,dashed){
    if(routeLayer) map.removeLayer(routeLayer);
    var opts={color:color||'#3B82F6',weight:5,opacity:.9};
    if(dashed) opts.dashArray='10,6';
    routeLayer=L.polyline(coords,opts).addTo(map);
    if(!dashed&&coords.length>2){
      for(var i=1;i<coords.length-1;i+=Math.max(1,Math.floor(coords.length/8))){
        var prev=coords[i-1],curr=coords[i];
        var angle=Math.atan2(curr[1]-prev[1],curr[0]-prev[0])*180/Math.PI-90;
        var ai=L.divIcon({className:'',html:'<div style="font-size:16px;transform:rotate('+angle+'deg);opacity:.8">➤</div>',iconSize:[20,20],iconAnchor:[10,10]});
        L.marker(curr,{icon:ai,interactive:false,zIndexOffset:-100}).addTo(map);
      }
    }
  }
  function fitAll(extra){
    var pts=extra||[];
    if(FROM) pts.push(FROM); if(TO) pts.push(TO); if(BUS) pts.push(BUS);
    if(pts.length>1) map.fitBounds(L.latLngBounds(pts),{padding:[40,40],maxZoom:14});
  }
  function fmtDist(m){return m<1000?Math.round(m)+'m':(m/1000).toFixed(1)+' km';}
  function fmtDur(s){var m=Math.round(s/60);return m<60?m+' min':Math.floor(m/60)+'h '+(m%60)+'m';}
  function showInfo(dist,dur,steps){
    document.getElementById('info-dist').textContent=fmtDist(dist);
    document.getElementById('info-dur').textContent=fmtDur(dur);
    document.getElementById('info-turns').textContent=steps+' turns';
    document.getElementById('infobar').classList.remove('hidden');
  }
  function hideLoader(){
    var el=document.getElementById('loader');
    el.classList.add('hidden');
    setTimeout(function(){el.style.display='none'},500);
  }
  function setLoaderText(t){var el=document.getElementById('loader-text');if(el)el.textContent=t;}

  function fetchOSRM(){
    if(!FROM||!TO){hideLoader();fitAll([]);return;}
    setLoaderText('Finding best route…');
    var url='https://router.project-osrm.org/route/v1/driving/'+FROM[1]+','+FROM[0]+';'+TO[1]+','+TO[0]+'?overview=full&geometries=geojson&steps=true';
    fetch(url).then(function(r){return r.json();}).then(function(data){
      if(!data.routes||!data.routes[0]) throw new Error('no route');
      var leg=data.routes[0].legs[0];
      var coords=data.routes[0].geometry.coordinates.map(function(c){return[c[1],c[0]];});
      drawRoute(coords,'#3B82F6',false);
      var turns=(leg.steps||[]).filter(function(s){return s.maneuver&&s.maneuver.type!=='depart'&&s.maneuver.type!=='arrive';}).length;
      showInfo(data.routes[0].distance,data.routes[0].duration,turns);
      fitAll(coords);hideLoader();
    }).catch(function(){
      if(FALLBACK&&FALLBACK.length>1){drawRoute(FALLBACK,'#3B82F6',false);fitAll(FALLBACK);}
      else if(FROM&&TO){drawRoute([FROM,TO],'#94A3B8',true);fitAll([]);}
      else fitAll([]);
      hideLoader();
    });
  }

  if(FALLBACK&&FALLBACK.length>1){drawRoute(FALLBACK,'#3B82F6',false);fitAll(FALLBACK);hideLoader();}
  else fetchOSRM();
})();
</script>
</body>
</html>`;
};

const MapComponent = ({ fromCoord, toCoord, busCoord, route = [], style }) => {
  const hasAny = fromCoord || toCoord || busCoord;

  const html = useMemo(
    () => buildHtml(fromCoord, toCoord, busCoord, route),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      fromCoord?.latitude, fromCoord?.longitude,
      toCoord?.latitude,   toCoord?.longitude,
      busCoord?.latitude,  busCoord?.longitude,
      route?.length,
    ]
  );

  const containerStyle = {
    width: "100%",
    height: "100%",
    minHeight: 260,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: "#dde8e4",
    position: "relative",
    ...(style || {}),
  };

  if (!hasAny) {
    return (
      <div style={{ ...containerStyle, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ textAlign: "center", color: "#6B7280" }}>
          <div style={{ fontSize: 36, marginBottom: 8 }}>🗺️</div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>Select locations to view route</div>
        </div>
      </div>
    );
  }

  return (
    <div style={containerStyle}>
      <iframe
        srcDoc={html}
        title="Route Map"
        style={{ width: "100%", height: "100%", border: "none" }}
        sandbox="allow-scripts allow-same-origin allow-popups"
      />
    </div>
  );
};

export default MapComponent;