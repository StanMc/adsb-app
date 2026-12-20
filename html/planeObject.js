"use strict";


// ---- Aircraft category classification (Dec 19, 2026, Stan's choice) ----
// Pure function: maps feed fields to a display category for marker color.
// Order matters: emergency > ground > military > helicopter > airliner >
// bizjet/turboprop > light GA > unknown. Military identification is
// conservative (known military types/descriptions/callsign prefixes);
// anything ambiguous falls back to its size category, never military.
var MilitaryTypes = {
        'C17':1,'C5M':1,'C130':1,'C30J':1,'C295':1,'K35R':1,'KC10':1,
        'KC46':1,'F15':1,'F16':1,'F18':1,'FA18':1,'F22':1,'F35':1,
        'A10':1,'B52':1,'B1':1,'B2':1,'E3TF':1,'E3CF':1,'E6':1,'E2':1,
        'P8':1,'P3':1,'C40':1,'C32':1,'C2':1,'H60':1,'UH60':1,'H47':1,
        'CH47':1,'AH64':1,'V22':1,'T38':1,'MQ9':1,'RQ4':1,'U2':1,
        'C37':1
};
var HelicopterTypes = {
        'EC30':1,'EC35':1,'EC45':1,'EC55':1,'AS32':1,'AS50':1,'AS55':1,
        'AS65':1,'B06':1,'B212':1,'B407':1,'B412':1,'B429':1,'B505':1,
        'R22':1,'R44':1,'R66':1,'S76':1,'S92':1,'A109':1,'A139':1,
        'A169':1,'A189':1,'MD52':1,'MD60':1,'H500':1,'UH1':1,'H125':1,
        'H130':1,'H145':1,'H160':1,'H175':1,'H215':1,'H225':1
};
var BizjetTurbopropTypes = {
        'GLF2':1,'GLF3':1,'GLF4':1,'GLF5':1,'GLF6':1,'GLEX':1,'GL5T':1,
        'GL7T':1,'GA5C':1,'G280':1,'CL30':1,'CL35':1,'CL60':1,'C25A':1,
        'C25B':1,'C25C':1,'C510':1,'C525':1,'C550':1,'C560':1,'C56X':1,
        'C650':1,'C68A':1,'C700':1,'C750':1,'E50P':1,'E545':1,'E550':1,
        'F2TH':1,'F900':1,'FA50':1,'FA7X':1,'FA8X':1,'H25B':1,'LJ31':1,
        'LJ35':1,'LJ40':1,'LJ45':1,'LJ55':1,'LJ60':1,'LJ70':1,'LJ75':1,
        'PRM1':1,'BE40':1,'SF50':1,'EA50':1,'PC24':1,
        // turboprops
        'PC12':1,'C208':1,'C408':1,'B190':1,'BE99':1,'BE20':1,'B350':1,
        'BE9L':1,'DHC6':1,'SW4':1,'F406':1,'P46T':1,'TBM7':1,'TBM8':1,
        'TBM9':1,'AT43':1,'AT45':1,'AT72':1,'AT75':1,'AT76':1,'DH8A':1,
        'DH8B':1,'DH8C':1,'DH8D':1,'SF34':1,'JS32':1,'JS41':1,'E120':1
};
function classifyAircraft(a) {
        a = a || {};
        var t = (a.t || a.icaotype || '').toUpperCase();
        var desc = (a.desc || '').toLowerCase();
        var flight = (a.flight || '').trim().toUpperCase();
        var cat = (a.category || '').toUpperCase();
        var squawk = String(a.squawk || '');

        if (squawk === '7500' || squawk === '7600' || squawk === '7700')
                return 'emergency';

        // Bridge writes altitude 0 for "ground"; a fast roll is airborne
        // business, so only treat 0 as ground at taxi-like speeds.
        if (a.altitude === 'ground' ||
            (a.altitude === 0 && (a.speed == null || a.speed < 80)))
                return 'ground';
        if (cat === 'C1' || cat === 'C2')
                return 'ground';

        if ((MilitaryTypes[t] === 1) ||
            /c-17|c-5 |c-130|c-30j|kc-135|kc-46|uh-60|black hawk|ch-47|chinook|ah-64|apache|f-16|f-18|f-22|f-35|b-52|p-8 poseidon|e-3 sentry|v-22|osprey/.test(desc) ||
            /^(RCH|SAM|PAT|EVAC|CNV|GOLD|REACH|VV|VMFA|VMM|HMLA|AF1|AF2)\d/.test(flight))
                return 'military';

        if (t === 'BALL' || t === 'SERV' || t === 'ZZZZ')
                return 'unknown';
        if (HelicopterTypes[t] === 1 || cat === 'A7' ||
            /helicopter|ec135|ec145|h125|h130|h145|as350|bell 4|bell 2|sikorsky s-76/.test(desc))
                return 'heli';

        // Airliner types first, then known bizjet/turboprop types (a
        // Challenger may broadcast category A3), then size category.
        if (/^(B73|B74|B75|B76|B77|B78|B38M|B39M|A31|A32|A33|A34|A35|A38|A20N|A21N|BCS1|BCS3|CRJ|E135|E145|E170|E190|E195|E75L|MD11|DC10|B712|A306|A310)/.test(t))
                return 'airliner';

        if (BizjetTurbopropTypes[t] === 1 ||
            /gulfstream|global express|challenger|citation|learjet|falcon|phenom|praetor|king air|pilatus pc-12|caravan|tbm/.test(desc))
                return 'bizjet';

        if (cat === 'A3' || cat === 'A4' || cat === 'A5')
                return 'airliner';

        // Known light-GA types beat a stray A2 emitter category.
        if (/^(C15|C17|C18|C20|C72|C82|P28|P32|PA1|PA2|PA3|SR2|DA4|M20|BE3|BE5|BE6|RV|COZY|PIAT)/.test(t))
                return 'ga';

        if (cat === 'A2')
                return 'bizjet';

        if (cat === 'A1' || t !== '' ||
            /cessna 1|cessna 2|piper|sr20|sr22|cirrus|diamond|mooney|beechcraft bonanza|beechcraft baron/.test(desc))
                return 'ga';

        return 'unknown';
}
if (typeof module !== 'undefined' && module.exports) {
        module.exports = { classifyAircraft: classifyAircraft };
}

function PlaneObject(icao) {
	// Info about the plane
        this.icao      = icao;
        this.icaorange = findICAORange(icao);
        this.flight    = null;
	this.squawk    = null;
	this.selected  = false;
        this.category  = null;

	// Basic location information
        this.altitude  = null;
        this.speed     = null;
        this.track     = null;
        this.prev_position = null;
        this.position  = null;
        this.position_from_mlat = false
        this.sitedist  = null;

	// Data packet numbers
	this.messages  = null;
        this.rssi      = null;

        // Track history as a series of line segments
        this.track_linesegs = [];
        this.history_size = 0;

	// When was this last updated (receiver timestamp)
        this.last_message_time = null;
        this.last_position_time = null;

        // When was this last updated (seconds before last update)
        this.seen = null;
        this.seen_pos = null;

        // Display info
        this.visible = true;
        this.marker = null;
        this.markerStyle = null;
        this.markerIcon = null;
        this.markerStaticStyle = null;
        this.markerStaticIcon = null;
        this.markerStyleKey = null;
        this.markerSvgKey = null;

        // start from a computed registration, let the DB override it
        // if it has something else.
        this.registration = registration_from_hexid(this.icao);
        this.icaotype = null;
        this.desc = null;       // make/model, e.g. "BOEING 737-800" (from feed)

        // request metadata
        getAircraftData(this.icao).done(function(data) {
                // Local DB is a fallback only; feed-provided t/r/desc
                // (set in updateData) take precedence.
                if ("r" in data && !this.feed_registration) {
                        this.registration = data.r;
                }

                if ("t" in data && this.icaotype === null) {
                        this.icaotype = data.t;
                }

                if (this.selected) {
		        refreshSelected();
                }
        }.bind(this));
}


// ---- Trail smoothing (Dec 19, 2026, Stan's request) ----
// The feed samples every ~20 s, so raw trails are a chain of straight
// chords with unnatural corners at every sample, plus position jitter.
// Rendering-only Chaikin corner-cutting: each iteration replaces every
// segment with points 1/4 and 3/4 along it, rounding corners while
// keeping both endpoints exactly where they were (the current aircraft
// position never moves). Two iterations. Real turns survive as turns
// (a 90-degree corner becomes a rounded turn, not a straight line);
// jitter on a straight course is roughly halved per iteration.
// Estimated (dashed, gap-interpolated) segments are NOT smoothed, so
// estimated track still reads as an estimate. Pure function of the
// coordinate list so it can be unit-tested with node.
// SMOOTH-BEGIN
function smoothTrailCoords(coords, iterations) {
        // Drop consecutive duplicates (the track builder appends some).
        var pts = [];
        for (var i = 0; i < coords.length; ++i) {
                var c = coords[i];
                if (pts.length === 0 ||
                    c[0] !== pts[pts.length-1][0] ||
                    c[1] !== pts[pts.length-1][1]) {
                        pts.push([c[0], c[1]]);
                }
        }
        if (pts.length < 3)
                return pts;
        for (var iter = 0; iter < iterations; ++iter) {
                var out = [pts[0]];
                for (var j = 0; j < pts.length - 1; ++j) {
                        var a = pts[j], b = pts[j+1];
                        out.push([a[0] + 0.25 * (b[0] - a[0]),
                                  a[1] + 0.25 * (b[1] - a[1])]);
                        out.push([a[0] + 0.75 * (b[0] - a[0]),
                                  a[1] + 0.75 * (b[1] - a[1])]);
                }
                out.push(pts[pts.length-1]);
                pts = out;
        }
        return pts;
}
// SMOOTH-END

// Appends data to the running track so we can get a visual tail on the plane
// Only useful for a long running browser session.
PlaneObject.prototype.updateTrack = function(estimate_time) {
        if (!this.position)
                return false;
        if (this.position == this.prev_position)
                return false;

        var projHere = ol.proj.fromLonLat(this.position);
        var projPrev;
        if (this.prev_position === null) {
                projPrev = projHere;
        } else {
                projPrev = ol.proj.fromLonLat(this.prev_position);
        }

        this.prev_position = this.position;

        if (this.track_linesegs.length == 0) {
                // Brand new track
                //console.log(this.icao + " new track");
                var newseg = { fixed: new ol.geom.LineString([projHere]),
                               feature: null,
                               head_update: this.last_position_time,
                               tail_update: this.last_position_time,
                               estimated: false,
                               ground: (this.altitude === "ground")
                             };
                this.track_linesegs.push(newseg);
                this.history_size ++;
                return;
        }

        var lastseg = this.track_linesegs[this.track_linesegs.length - 1];
        var elapsed = (this.last_position_time - lastseg.head_update);
        
        // Long gap or implausible jump (hex reuse, bad position spike,
        // history replay across an outage): break the trail instead of
        // drawing a straight line across it. Projected coords are
        // metres; 1000 kt is faster than anything we track.
        var jump_nm = Math.sqrt(Math.pow(projHere[0] - projPrev[0], 2) +
                                Math.pow(projHere[1] - projPrev[1], 2)) / 1852;
        if (elapsed > 180 ||
            (elapsed > 0 && jump_nm / (elapsed / 3600) > 1000)) {
                this.track_linesegs.push({
                        fixed: new ol.geom.LineString([projHere]),
                        feature: null,
                        head_update: this.last_position_time,
                        tail_update: this.last_position_time,
                        estimated: false,
                        ground: (this.altitude === "ground") });
                this.history_size ++;
                return true;
        }

        var est_track = (elapsed > estimate_time);
        var ground_track = (this.altitude === "ground");
        
        if (est_track) {

                if (!lastseg.estimated) {
                        // >5s gap in data, create a new estimated segment
                        //console.log(this.icao + " switching to estimated");
                        lastseg.fixed.appendCoordinate(projPrev);
                        this.track_linesegs.push({ fixed: new ol.geom.LineString([projPrev, projHere]),
                                                   feature: null,
                                                   head_update: this.last_position_time,
                                                   estimated: true });
                        this.history_size += 2;
                } else {
                        // Keep appending to the existing dashed line; keep every point
                        lastseg.fixed.appendCoordinate(projPrev);
                        lastseg.head_update = this.last_position_time;
                        this.history_size++;
                }

                return true;
        }
        
        if (lastseg.estimated) {
                // We are back to good data (we got two points close in time), switch back to
                // solid lines.
                lastseg = { fixed: new ol.geom.LineString([projPrev]),
                            feature: null,
                            head_update: this.last_position_time,
                            tail_update: this.last_position_time,
                            estimated: false,
                            ground: (this.altitude === "ground") };
                this.track_linesegs.push(lastseg);
                this.history_size ++;
                // continue
        }
        
        if ( (lastseg.ground && this.altitude !== "ground") ||
             (!lastseg.ground && this.altitude === "ground") ) {
                //console.log(this.icao + " ground state changed");
                // Create a new segment as the ground state changed.
                // assume the state changed halfway between the two points
                // FIXME needs reimplementing post-google

                lastseg.fixed.appendCoordinate(projPrev);
                this.track_linesegs.push({ fixed: new ol.geom.LineString([projPrev, projHere]),
                                           feature: null,
                                           head_update: this.last_position_time,
                                           tail_update: this.last_position_time,
                                           estimated: false,
                                           ground: (this.altitude === "ground") });
                this.history_size += 3;
                return true;
        }
        
        // Add more data to the existing track.
        // We only retain some historical points, at 5+ second intervals,
        // plus the most recent point
        if (this.last_position_time - lastseg.tail_update >= 5) {
                // enough time has elapsed; retain the last point and add a new one
                //console.log(this.icao + " retain last point");
                lastseg.fixed.appendCoordinate(projHere);
                lastseg.tail_update = lastseg.head_update;
                this.history_size ++;
        }

        lastseg.head_update = this.last_position_time;
        return true;
};

// This is to remove the line from the screen if we deselect the plane
PlaneObject.prototype.clearLines = function() {
        for (var i = this.track_linesegs.length - 1; i >= 0 ; --i) {
                var seg = this.track_linesegs[i];
                if (seg.feature !== null) {
                        PlaneTrailFeatures.remove(seg.feature);
                        seg.feature = null;
                }
        }
};

PlaneObject.prototype.getMarkerColor = function() {
        // Color by aircraft category (Dec 19, 2026), not altitude.
        var category = classifyAircraft({
                t: this.icaotype, desc: this.desc, category: this.category,
                flight: this.flight, squawk: this.squawk,
                altitude: this.altitude, speed: this.speed
        });
        // Plus One Flyers fleet aircraft are red, overriding category
        // color (shared list in plusone.js, Dec 20 2026). Emergency
        // squawk stays emergency (also red); selected brightening and
        // stale paling below still apply.
        if (category !== 'emergency' &&
            typeof isPlusOneTail === 'function' &&
            isPlusOneTail({ registration: this.registration,
                            flight: this.flight })) {
                category = 'plusone';
        }
        var base = ColorByCategory[category] || ColorByCategory.unknown;
        var h = base.h, s = base.s, l = base.l;

        // If we have not seen a recent position update, pale it out
        if (this.seen_pos > 15) {
                h += ColorByCategory.stale.h;
                s += ColorByCategory.stale.s;
                l += ColorByCategory.stale.l;
        }

        // If this marker is selected, brighten it (outline also thickens)
        if (this.selected) {
                h += ColorByCategory.selected.h;
                s += ColorByCategory.selected.s;
                l += ColorByCategory.selected.l;
        }

        // If this is a mlat position, darken it
        if (this.position_from_mlat) {
                h += ColorByCategory.mlat.h;
                s += ColorByCategory.mlat.s;
                l += ColorByCategory.mlat.l;
        }

        if (h < 0) h = (h % 360) + 360;
        else if (h >= 360) h = h % 360;
        if (s < 0) s = 0;
        else if (s > 95) s = 95;
        if (l < 5) l = 5;
        else if (l > 92) l = 92;

        return 'hsl(' + h + ',' + s + '%,' + l + '%)';
};

PlaneObject.prototype.updateIcon = function() {
        var col = this.getMarkerColor();
        var opacity = (this.position_from_mlat ? 0.75 : 1.0);
        var outline = (this.position_from_mlat ? OutlineMlatColor : OutlineADSBColor);
        var baseMarker = getBaseMarker(this.category, this.icaotype);
        // Plus One: thick white halo + 1.3x scale so the vivid red
        // cannot be confused with amber GA (Stan, Dec 20 2026).
        var plusOne = (typeof isPlusOneTail === 'function' &&
            isPlusOneTail({ registration: this.registration,
                            flight: this.flight }));
        if (plusOne) outline = '#ffffff';
        var scaleFactor = plusOne ? 1.3 : 1.0;
        var weight = (((this.selected || plusOne) ? 2.6 : 1) /
                      baseMarker.scale).toFixed(1);
        var rotation = (this.track === null ? 0 : this.track);

        var svgKey = col + '!' + outline + '!' + baseMarker.key + '!' + weight + '!' + scaleFactor;
        var styleKey = opacity + '!' + rotation;

        if (this.markerStyle === null || this.markerIcon === null || this.markerSvgKey != svgKey) {
                //console.log(this.icao + " new icon and style " + this.markerSvgKey + " -> " + svgKey);

                var icon = new ol.style.Icon({
                        anchor: baseMarker.anchor,
                        anchorXUnits: 'pixels',
                        anchorYUnits: 'pixels',
                        scale: baseMarker.scale * scaleFactor,
                        imgSize: baseMarker.size,
                        src: svgPathToURI(baseMarker.path, baseMarker.size, outline, weight, col),
                        rotation: (baseMarker.noRotate ? 0 : rotation * Math.PI / 180.0),
                        opacity: opacity,
                        rotateWithView: (baseMarker.noRotate ? false : true)
                });

                if (baseMarker.noRotate) {
                        // the base marker won't be rotated
                        this.markerStaticIcon = icon;
                        this.markerStaticStyle = new ol.style.Style({
                                image: this.markerStaticIcon
                        });

                        // create an arrow that we will rotate around the base marker
                        // to indicate heading

                        var offset = baseMarker.markerRadius * baseMarker.scale + 6;
                        var size = offset * 2;

                        var arrowPath = "M " + offset + ",0 m 4,4 -8,0 4,-4 z";
                        this.markerIcon = new ol.style.Icon({
                                anchor: [offset, offset],
                                anchorXUnits: 'pixels',
                                anchorYUnits: 'pixels',
                                scale: 1.0,
                                imgSize: [size, size],
                                src: svgPathToURI(arrowPath, [size, size], outline, 1, outline),
                                rotation: rotation * Math.PI / 180.0,
                                opacity: opacity,
                                rotateWithView: true
                        });
                        this.markerStyle = new ol.style.Style({
                                image: this.markerIcon
                        });
                } else {
                        this.markerIcon = icon;
                        this.markerStyle = new ol.style.Style({
                                image: this.markerIcon
                        });
                        this.markerStaticIcon = null;
                        this.markerStaticStyle = new ol.style.Style({});
                }

                this.markerStyleKey = styleKey;
                this.markerSvgKey = svgKey;

                if (this.marker !== null) {
                        this.marker.setStyle(this.markerStyle);
                        this.markerStatic.setStyle(this.markerStaticStyle);
                }
        }

        if (this.markerStyleKey != styleKey) {
                //console.log(this.icao + " new rotation");
                this.markerIcon.setRotation(rotation * Math.PI / 180.0);
                this.markerIcon.setOpacity(opacity);
                if (this.staticIcon) {
                        this.staticIcon.setOpacity(opacity);
                }
                this.markerStyleKey = styleKey;
        }

        return true;
};

// Update our data
PlaneObject.prototype.updateData = function(receiver_timestamp, data) {
	// Update all of our data
	this.messages	= data.messages;
        this.rssi       = data.rssi;
	this.last_message_time = receiver_timestamp - data.seen;
        
        if (typeof data.altitude !== "undefined")
		this.altitude	= data.altitude;
        if (typeof data.vert_rate !== "undefined")
		this.vert_rate	= data.vert_rate;
        if (typeof data.speed !== "undefined")
		this.speed	= data.speed;
        if (typeof data.track !== "undefined")
                this.track	= data.track;
        if (typeof data.lat !== "undefined") {
                this.position   = [data.lon, data.lat];
                this.last_position_time = receiver_timestamp - data.seen_pos;

                if (SitePosition !== null) {
                        var WGS84 = new ol.Sphere(6378137);
                        this.sitedist = WGS84.haversineDistance(SitePosition, this.position);
                }

                this.position_from_mlat = false;
                if (typeof data.mlat !== "undefined") {
                        for (var i = 0; i < data.mlat.length; ++i) {
                                if (data.mlat[i] === "lat" || data.mlat[i] == "lon") {
                                        this.position_from_mlat = true;
                                        break;
                                }
                        }
                }
        }
        if (typeof data.flight !== "undefined")
		this.flight	= data.flight;
        if (typeof data.squawk !== "undefined")
		this.squawk	= data.squawk;
        if (typeof data.category !== "undefined")
                this.category	= data.category;
        if (typeof data.t !== "undefined" && data.t)
                this.icaotype	= data.t;
        if (typeof data.r !== "undefined" && data.r) {
                this.registration = data.r;
                this.feed_registration = true;
        }
        if (typeof data.desc !== "undefined" && data.desc)
                this.desc	= data.desc;
};

PlaneObject.prototype.updateTick = function(receiver_timestamp, last_timestamp) {
        // recompute seen and seen_pos
        this.seen = receiver_timestamp - this.last_message_time;
        this.seen_pos = (this.last_position_time === null ? null : receiver_timestamp - this.last_position_time);
        
	// If no packet in over 58 seconds, clear the plane.
	if (this.seen > 58) {
                if (this.visible) {
                        //console.log("hiding " + this.icao);
                        this.clearMarker();
                        this.visible = false;
			if (SelectedPlane == this.icao)
                                selectPlaneByHex(null,false);
                }
	} else {
                this.visible = true;
                if (this.position !== null && (this.selected || this.seen_pos < 60)) {
			if (this.updateTrack(receiver_timestamp - last_timestamp + (this.position_from_mlat ? 30 : 5))) {
                                this.updateLines();
                                this.updateMarker(true);
                        } else { 
                                this.updateMarker(false); // didn't move
                        }
                } else {
			this.clearMarker();
		}
	}
};

PlaneObject.prototype.clearMarker = function() {
	if (this.marker) {
                PlaneIconFeatures.remove(this.marker);
                PlaneIconFeatures.remove(this.markerStatic);
                /* FIXME google.maps.event.clearListeners(this.marker, 'click'); */
                this.marker = this.markerStatic = null;
	}
};

// Update our marker on the map
PlaneObject.prototype.updateMarker = function(moved) {
        if (!this.visible || this.position == null) {
                this.clearMarker();
                return;
        }
        
        this.updateIcon();
        if (this.marker) {
                if (moved) {
                        this.marker.setGeometry(new ol.geom.Point(ol.proj.fromLonLat(this.position)));
                        this.markerStatic.setGeometry(new ol.geom.Point(ol.proj.fromLonLat(this.position)));
                }
        } else {
                this.marker = new ol.Feature(new ol.geom.Point(ol.proj.fromLonLat(this.position)));
                this.marker.hex = this.icao;
                this.marker.setStyle(this.markerStyle);
                PlaneIconFeatures.push(this.marker);

                this.markerStatic = new ol.Feature(new ol.geom.Point(ol.proj.fromLonLat(this.position)));
                this.markerStatic.hex = this.icao;
                this.markerStatic.setStyle(this.markerStaticStyle);
                PlaneIconFeatures.push(this.markerStatic);
	}
};

// Update our planes tail line,
PlaneObject.prototype.updateLines = function() {
        if (!this.selected)
                return;

        if (this.track_linesegs.length == 0)
                return;

        var estimateStyle = new ol.style.Style({
                stroke: new ol.style.Stroke({
                        color: '#a08080',
                        width: 1.5,
                        lineDash: [3, 3]
                })
        });

        var airStyle = new ol.style.Style({
                stroke: new ol.style.Stroke({
                        color: '#000000',
                        width: 2
                })
        });

        var groundStyle = new ol.style.Style({
                stroke: new ol.style.Stroke({
                        color: '#408040',
                        width: 2
                })
        });

        // create the new latest-position line: smooth the last few
        // fixed points into the current position so the head of the
        // trail joins the smoothed body without a kink. The final
        // point is the aircraft's actual position, unmoved.
        var lastseg = this.track_linesegs[this.track_linesegs.length - 1];
        var tail = lastseg.fixed.getCoordinates().slice(-4);
        tail.push(ol.proj.fromLonLat(this.position));
        var geom = new ol.geom.LineString(
                lastseg.estimated ? tail : smoothTrailCoords(tail, 2));
        var feature = new ol.Feature(geom);
        feature.setStyle(this.altitude === 'ground' ? groundStyle : airStyle);

        if (PlaneTrailFeatures.length == 0) {
                PlaneTrailFeatures.push(feature);
        } else {
                PlaneTrailFeatures.setAt(0, feature);
        }

        // create any missing fixed line features, and re-smooth any
        // segment that has grown since it was last rendered
        for (var i = 0; i < this.track_linesegs.length; ++i) {
                var seg = this.track_linesegs[i];
                var npts = seg.fixed.getCoordinates().length;
                if (seg.feature !== null && seg.rendered_points !== npts) {
                        seg.feature.setGeometry(new ol.geom.LineString(
                                seg.estimated ? seg.fixed.getCoordinates()
                                              : smoothTrailCoords(
                                                    seg.fixed.getCoordinates(), 2)));
                        seg.rendered_points = npts;
                }
                if (seg.feature === null) {
                        seg.feature = new ol.Feature(new ol.geom.LineString(
                                seg.estimated ? seg.fixed.getCoordinates()
                                              : smoothTrailCoords(
                                                    seg.fixed.getCoordinates(), 2)));
                        seg.rendered_points = npts;
                        if (seg.estimated) {
                                seg.feature.setStyle(estimateStyle);
                        } else if (seg.ground) {
                                seg.feature.setStyle(groundStyle);
                        } else {
                                seg.feature.setStyle(airStyle);
                        }

                        PlaneTrailFeatures.push(seg.feature);
                }
        }
};

PlaneObject.prototype.destroy = function() {
        this.clearLines();
        this.clearMarker();
};
