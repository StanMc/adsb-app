// --------------------------------------------------------
//
// This file is to configure the configurable settings.
// Load this file before script.js file at gmap.html.
//
// --------------------------------------------------------

// -- Title Settings --------------------------------------
// Show number of aircraft and/or messages per second in the page title
PlaneCountInTitle = true;
MessageRateInTitle = false;

// -- Output Settings -------------------------------------
// Show metric values
// The Metric setting controls whether metric (m, km, km/h) or
// imperial (ft, NM, knots) units are used in the plane table
// and in the detailed plane info. If ShowOtherUnits is true,
// then the other unit will also be shown in the detailed plane
// info.
Metric = false;
ShowOtherUnits = true;

// -- Map settings ----------------------------------------
// These settings are overridden by any position information
// provided by dump1090 itself. All positions are in decimal
// degrees.

// Default center of the map.
DefaultCenterLat = 45.0;
DefaultCenterLon = 9.0;
// The google maps zoom level, 0 - 16, lower is further out
DefaultZoomLvl   = 7;

// Center marker. If dump1090 provides a receiver location,
// that location is used and these settings are ignored.

SiteShow    = false;           // true to show a center marker
SiteLat     = 45.0;            // position of the marker
SiteLon     = 9.0;
SiteName    = "My Radar Site"; // tooltip of the marker

// -- Marker settings -------------------------------------

// Aircraft marker coloring by category (Dec 19, 2026, Stan's choice;
// replaces the old altitude rainbow). Altitude is still shown in the
// table and selected-aircraft box. Colors are Hue/Saturation/Lightness.
// Palette is deliberately calm and colorblind-conscious (blue / orange /
// teal / purple / olive are separable for common color-vision types);
// emergency red and grays sit outside the category hues.
ColorByCategory = {
        airliner : { h: 210, s: 70, l: 45 },  // steel blue
        bizjet   : { h: 275, s: 45, l: 52 },  // purple (bizjet + turboprop)
        ga       : { h: 35,  s: 90, l: 48 },  // amber (light GA / piston)
        heli     : { h: 160, s: 75, l: 32 },  // teal green (rotorcraft)
        military : { h: 80,  s: 45, l: 35 },  // olive drab
        ground   : { h: 0,   s: 0,  l: 55 },  // muted gray
        unknown  : { h: 0,   s: 0,  l: 38 },  // darker gray
        emergency: { h: 0,   s: 85, l: 50 },  // red (7500/7600/7700)
        plusone  : { h: 0,   s: 100, l: 52 },  // vivid pure red #ff1a1a-ish (Plus One Flyers, plusone.js); must not read as amber GA

        // Changes added to the color of the currently selected plane
        selected : { h: 0, s: -5,  l: +18 },

        // Changes added to the color of planes that have stale position info
        stale :    { h: 0, s: -15, l: +25 },

        // Changes added to the color of planes that have positions from mlat
        mlat :     { h: 0, s: -10, l: -10 }
};

// Outline color for aircraft icons with an ADS-B position
OutlineADSBColor = '#000000';

// Outline color for aircraft icons with a mlat position
OutlineMlatColor = '#4040FF';

SiteCircles = true; // true to show circles (only shown if the center marker is shown)
// In nautical miles or km (depending settings value 'Metric')
SiteCirclesDistances = new Array(100,150,200);

// Show the clocks at the top of the righthand pane? You can disable the clocks if you want here
ShowClocks = true;

// Controls page title, righthand pane when nothing is selected
PageName = "DUMP1090";

// Show country flags by ICAO addresses?
ShowFlags = true;

// Path to country flags (can be a relative or absolute URL; include a trailing /)
FlagPath = "flags-tiny/";

// Set to true to enable the ChartBundle base layers (US coverage only)
ChartBundleLayers = true;

// Provide a Bing Maps API key here to enable the Bing imagery layer.
// You can obtain a free key (with usage limits) at
// https://www.bingmapsportal.com/ (you need a "basic key")
//
// Be sure to quote your key:
//   BingMapsAPIKey = "your key here";
//
BingMapsAPIKey = null;

// Provide a Mapzen API key here to enable the Mapzen vector tile layer.
// You can obtain a free key at https://mapzen.com/developers/
// (you need a "vector tiles" key)
//
// Be sure to quote your key:
//   MapzenAPIKey = "your key here";
//
MapzenAPIKey = null;
