/* T1M3ZØN3D — /building/timezoned/ */
(function () {
	"use strict";

	const TITLE = "T1M3ZØN3D";

	/* ---------- Map ---------- */

	// Land and coordinates are in map-data.js.
	const MAP = window.TIMEZONED_MAP;
	// Extra rows of sea above and below the land data, 1.125° each. Even numbers, as small screens halve the rows.
	const ROWS_ABOVE = 0;
	const ROWS_BELOW = 8;
	const MAP_TOP = 85.5 + ROWS_ABOVE * 1.125;
	const MAP_BOTTOM = -58.5 - ROWS_BELOW * 1.125;
	// The longitude at the left edge. Pacific splits the map down the Atlantic, just west of Iceland.
	const MAP_WEST = { atlantic: -180, pacific: -25 };

	/** How far across the map a longitude is, 0 to 1. */
	function mapAcross(lon, west) {
		return ((((lon - west) / 360) % 1) + 1) % 1;
	}

	// A character covers two rows of land data, so its shape can follow the coast.
	// Night uses lighter characters, and an empty sea.
	// G switches between these. bars: work, awake, night. day and night: land filling the whole
	// character, its top half, its bottom half, then sea. Whole land matches work and night.
	const GLYPH_SETS = [
		{ bars: "$~z", day: '$",·', night: "z'. ", dimNight: true, isTight: true },
		{ bars: "▓▒░", day: "▓▀▄·", night: "░░░ " },
		{ bars: "█▄▁", day: "█▀▄·", night: "▁▔▁ " },
		{ bars: "#+:", day: '#",·', night: ":'. ", isTight: true },
		{ bars: "=-·", day: '="_·', night: "·'. " },
		{ bars: "■-·", day: "■▀▄·", night: "·'. " },
	];
	let glyphSet = GLYPH_SETS[0]; // every visit starts here

	function useGlyphSet(set) {
		glyphSet = set;
		applyGlyphSet();
		render();
	}

	function nextGlyphSet() {
		useGlyphSet(GLYPH_SETS[(GLYPH_SETS.indexOf(glyphSet) + 1) % GLYPH_SETS.length]);
	}

	/** One button per set in Info / Settings, showing its characters. */
	function buildGlyphButtons() {
		els.glyphs = GLYPH_SETS.map((set, i) => {
			const btn = document.createElement("button");
			btn.type = "button";
			btn.textContent = set.bars;
			btn.setAttribute("aria-label", `Set ${i + 1}`);
			btn.addEventListener("click", () => useGlyphSet(set));
			return btn;
		});
		const list = document.getElementById("timezoned-glyph-sets");
		els.glyphs.forEach((btn, i) => list.append(...(i ? [" ", span("opacity-15", "/"), " "] : []), btn));
	}

	/** Updates the key and makes the next render() redraw the map and bars. */
	function applyGlyphSet() {
		const [work, awake, night] = glyphSet.bars;
		const shown = { work, awake, night };
		document.querySelectorAll("[data-glyph]").forEach((el) => (el.textContent = shown[el.dataset.glyph]));
		els.glyphs.forEach((btn, i) => btn.setAttribute("aria-pressed", String(GLYPH_SETS[i] === glyphSet)));
		mapKey = null;
		barsKey = "";
	}
	const RAD = Math.PI / 180;
	let mapKey = null;

	/** Where the sun is directly overhead, in degrees. Accurate to well under one map character. */
	function sunPosition(ms) {
		const d = (ms - Date.UTC(2000, 0, 1, 12)) / 86400000;
		const anomaly = (357.529 + 0.98560028 * d) * RAD;
		const long = (280.459 + 0.98564736 * d + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
		const tilt = 23.439 * RAD;
		const ascension = Math.atan2(Math.cos(tilt) * Math.sin(long), Math.cos(long)) / RAD;
		const sidereal = (18.697374558 + 24.06570982441908 * d) * 15;
		return {
			lat: Math.asin(Math.sin(tilt) * Math.sin(long)) / RAD,
			lon: ((((ascension - sidereal + 180) % 360) + 360) % 360) - 180,
		};
	}

	const SUNSET = Math.sin(-0.83 * RAD); // 0.83° below the horizon, the usual sunset allowance

	/** How high the sun is above sunset (below 0 is night), and how fast that changes per degree east and north. */
	function sunAt(lat, lon, sun) {
		const [sinLat, cosLat] = [Math.sin(lat * RAD), Math.cos(lat * RAD)];
		const [sinSun, cosSun] = [Math.sin(sun.lat * RAD), Math.cos(sun.lat * RAD)];
		const around = (lon - sun.lon) * RAD;
		return {
			height: sinLat * sinSun + cosLat * cosSun * Math.cos(around) - SUNSET,
			east: -cosLat * cosSun * Math.sin(around) * RAD,
			north: (cosLat * sinSun - sinLat * cosSun * Math.cos(around)) * RAD,
		};
	}

	const landGrids = {};

	/** Rows of true / false for land. Step 2 halves the detail, for small screens. */
	function landGrid(step) {
		if (landGrids[step]) return landGrids[step];
		const sea = (count) => Array(count).fill(".".repeat(MAP.land[0].length));
		const rows = [...sea(ROWS_ABOVE), ...MAP.land, ...sea(ROWS_BELOW)];
		const grid = [];
		for (let row = 0; row < rows.length; row += step) {
			const cells = [];
			for (let col = 0; col < rows[0].length; col += step) {
				let count = 0;
				for (let y = 0; y < step; y++) {
					for (let x = 0; x < step; x++) if (rows[row + y][col + x] === "#") count++;
				}
				cells.push(count >= (step * step) / 2);
			}
			grid.push(cells);
		}
		return (landGrids[step] = grid);
	}

	/** Draws the map for a moment. Redraws every 4 minutes of map time: less than one character's move. */
	function renderMap(ms) {
		const grid = landGrid(state.mapStep);
		// Characters are a whole number of screen pixels wide and tall. Otherwise they blur and
		// sharpen by turns, which shows as bands. The map then takes as many as fit.
		const pixels = window.devicePixelRatio || 1;
		const { width, height } = els.map.parentNode.getBoundingClientRect();
		const cell = Math.max(1, Math.round((width / grid[0].length) * pixels)) / pixels;
		const line = Math.round(cell * (glyphSet.isTight ? 5 / 3 : 2) * pixels) / pixels;
		const cols = Math.floor(width / cell);
		const rowCount = Math.floor(height / line);
		const west = MAP_WEST[settings.map];
		const key = `${west} ${state.mapStep} ${cell} ${line} ${cols} ${rowCount} ${Math.floor(ms / 240000)}`;
		if (!cols || !rowCount || key === mapKey) return;
		mapKey = key;
		const sun = sunPosition(ms);
		const down = (row) => (row * line) / height; // how far down the map, 0 to 1
		const half = (i) => grid[Math.min(grid.length - 1, Math.floor(down((i + 0.5) / 2) * grid.length))];
		const across = Array.from({ length: cols }, (_, col) => west + (((col + 0.5) * cell) / width) * 360); // longitudes
		const source = across.map((lon) => Math.floor(mapAcross(lon, -180) * grid[0].length));
		const eastward = 360 / width; // degrees per pixel
		const northward = (MAP_TOP - MAP_BOTTOM) / height;
		const nodes = [];
		for (let row = 0; row < rowCount; row++) {
			const upper = half(row * 2);
			const lower = half(row * 2 + 1);
			const lat = Math.min(90, MAP_TOP - down(row + 0.5) * (MAP_TOP - MAP_BOTTOM)); // the margin runs past the pole
			let type = "";
			let text = "";
			for (let col = 0; col < cols; col++) {
				const at = sunAt(lat, across[col], sun);
				const night = at.height < 0;
				// A gap one line wide, whichever way the edge runs, keeps day and night apart
				const isEdge = Math.abs(at.height) < (Math.hypot(at.east * eastward, at.north * northward) * line) / 2;
				const from = source[col];
				const land = upper[from] ? (lower[from] ? 0 : 1) : lower[from] ? 2 : 3; // whole, top, bottom, sea
				const next = land === 3 ? "is-sea" : night ? "is-night" : "is-land";
				if (next !== type) {
					if (text) nodes.push(span(type, text));
					type = next;
					text = "";
				}
				text += isEdge ? " " : (night ? glyphSet.night : glyphSet.day)[land];
			}
			nodes.push(span(type, text), "\n");
		}
		nodes.pop();
		// Berkeley Mono characters are 0.6em wide, but browsers round that slightly, so make up the difference.
		els.map.style.fontSize = `${cell / 0.6}px`;
		els.map.style.letterSpacing = "0px";
		const probe = span("timezoned-probe", "$".repeat(1000));
		els.map.replaceChildren(probe);
		els.map.style.letterSpacing = `${(cell - probe.getBoundingClientRect().width / 1000).toFixed(6)}px`;
		els.map.style.lineHeight = `${line}px`;
		els.map.classList.toggle("is-dim-night", Boolean(glyphSet.dimNight)); // z is as heavy as $
		els.map.replaceChildren(...nodes);
	}

	/** Where a place sits on the map, as fractions of its width and height. Null if unknown, like UTC. */
	function mapPosition(zone) {
		const city = zone.name === zoneName(zone.tz) ? null : MAP.cities[zone.name];
		const found = city || MAP.zones[zone.tz];
		if (!found) return null;
		const [lat, lon] = found;
		return { x: mapAcross(lon, MAP_WEST[settings.map]), y: (MAP_TOP - lat) / (MAP_TOP - MAP_BOTTOM) };
	}

	// Places whose label faces right even if it hangs off the map, where the page margin has room.
	const FACES_RIGHT = ["Sydney"];

	function buildMarker(zone) {
		const at = mapPosition(zone);
		if (!at) return null;
		const el = span(`timezoned-marker${zone.isLocal ? " is-local" : ""}`);
		const time = span("timezoned-marker-time");
		const label = span("timezoned-marker-label");
		label.append(span("timezoned-marker-point", zone.isLocal ? "*" : "+"), span("timezoned-marker-name", displayName(zone)), time);
		el.append(label);
		el.style.left = `${(at.x * 100).toFixed(2)}%`;
		el.style.top = `${(at.y * 100).toFixed(2)}%`;
		return { el, label, time, at, isLocal: !!zone.isLocal, facesRight: FACES_RIGHT.includes(zone.name), length: displayName(zone).length + (settings.time === "24h" ? 9 : 12) };
	}

	/**
	 * Gives each place a label that starts on its spot, facing right or left, and up to a line higher
	 * or lower where that keeps it clear of the others. With no room at all it's a small pin.
	 */
	function layoutMarkers() {
		const width = els.markers.clientWidth;
		const height = els.markers.clientHeight;
		const char = state.charWidth;
		if (!width || !char) return;
		const H = 16;
		const SPACE = 2; // between labels
		// Room to the right of the map: the page margin, or the gap before the times when they're alongside.
		const mapRight = els.markers.getBoundingClientRect().right;
		const timesLeft = document.querySelector(".timezoned-times").getBoundingClientRect().left;
		const room = (timesLeft > mapRight ? timesLeft : document.documentElement.clientWidth) - mapRight;
		const hang = Math.max(char, Math.min(room - 8, char * 8));
		const SHIFTS = [0, 3, -3, 6, -6, 9, -9, 12, -12, 15, -15, 18, -18];
		const items = rows
			.filter((r) => r.marker)
			.map(({ marker }) => ({
				marker,
				x: marker.at.x * width,
				y: marker.at.y * height,
				w: Math.ceil(marker.length * char),
				isLocal: marker.isLocal,
				facesRight: marker.facesRight,
				isKept: marker.isLocal || marker.isPicked,
			}));

		/** The space a label takes up. Its "*" or "+" is always the end nearest the spot. */
		const box = (item, isLeft, shift) => ({
			isLeft,
			shift,
			x: isLeft ? item.x + char - item.w : item.x - char,
			y: item.y - H / 2 + shift,
			w: item.w,
			h: H,
		});
		const overlaps = (a, b) =>
			a.x < b.x + b.w + SPACE && b.x < a.x + a.w + SPACE && a.y < b.y + b.h + SPACE && b.y < a.y + a.h + SPACE;

		items.forEach((item) => {
			item.options = [false, true]
				.flatMap((isLeft) => SHIFTS.map((shift) => box(item, isLeft, shift)))
				.filter((o) => o.x >= 0 && o.x + o.w <= width + (item.facesRight ? hang : char) && o.y >= 0 && o.y + o.h <= height + H); // may hang just below the map
			// Small screens only label your own place and any picked ones. The list below has the rest.
			item.isLabelled = (width >= 640 || item.isKept) && item.options.length > 0;
			item.box = item.isLabelled ? item.options[0] : { ...box(item, false, 0), w: char * 2 };
		});

		// Let each label in turn take its tidiest free position, until they settle.
		const clashes = (item, b) => items.filter((other) => other !== item && overlaps(b, other.box)).length;
		const cost = (item, b) => clashes(item, b) * 1000 + Math.abs(b.shift) + (b.isLeft ? (item.facesRight ? 40 : 4) : 0);
		for (let pass = 0, moved = true; moved && pass < 12; pass++) {
			moved = false;
			items.forEach((item) => {
				if (!item.isLabelled) return;
				const best = item.options.reduce((a, b) => (cost(item, b) < cost(item, a) ? b : a), item.box);
				if (best !== item.box) moved = true;
				item.box = best;
			});
		}
		// Anything still in the way loses its time, last in the list first. Picked places only
		// give way to each other, and your own place never does.
		const dropTimes = (isInTheWay) =>
			items
				.slice()
				.reverse()
				.forEach((item) => {
					if (!item.isLabelled || item.isLocal || !isInTheWay(item)) return;
					item.isLabelled = false;
					item.box = { ...box(item, false, 0), w: char * 2 };
				});
		dropTimes((item) => !item.isKept && clashes(item, item.box) > 0);
		dropTimes((item) => items.some((other) => other !== item && other.isLabelled && overlaps(item.box, other.box)));

		items.forEach((item) => {
			const { el, label } = item.marker;
			el.classList.toggle("is-crowded", !item.isLabelled);
			// A pin's label opens to the left if it would run off the page, which would let the page slide sideways.
			const isLeft = item.isLabelled ? item.box.isLeft : item.x - char + item.w > width + hang;
			el.classList.toggle("is-left", isLeft);
			label.style.left = isLeft ? "auto" : "";
			label.style.right = isLeft ? "-0.5ch" : "";
			label.style.top = `${item.box.shift}px`;
		});
	}


	/* ---------- Places ---------- */

	// Keep the key and shape stable, so saved lists still load: [{ tz: "Europe/London", name: "London" }]
	const ZONES_KEY = "timezoned_zones_v6";

	// The list before anyone changes it, east to west.
	const STARTING_ZONES = [
		["Australia/Sydney", "Sydney"],
		["Australia/Brisbane", "Brisbane"],
		["Asia/Tokyo", "Tokyo"],
		["Asia/Shanghai", "Shanghai"],
		["Asia/Singapore", "Singapore"],
		["Asia/Bangkok", "Bangkok"],
		["Asia/Dubai", "Dubai"],
		["Africa/Johannesburg", "Cape Town"],
		["Europe/Paris", "Paris"],
		["Europe/London", "London"],
		["America/Argentina/Buenos_Aires", "Buenos Aires"],
		["America/New_York", "New York"],
		["America/Denver", "Denver"],
		["America/Los_Angeles", "San Francisco"],
	];

	// Offered by [+] before anyone types, after any of the starting places they've removed.
	const SUGGESTED_ZONES = [
		["Pacific/Honolulu", "Honolulu"],
		["America/Mexico_City", "Mexico City"],
		["Asia/Kolkata", "Delhi"],
		["Europe/Berlin", "Berlin"],
		["Asia/Seoul", "Seoul"],
		["Australia/Melbourne", "Melbourne"],
		["America/Toronto", "Toronto"],
		["Africa/Nairobi", "Nairobi"],
	];

	// The browser still uses some old names.
	const RENAMED = {
		"Asia/Calcutta": "Kolkata",
		"Asia/Katmandu": "Kathmandu",
		"Asia/Rangoon": "Yangon",
		"Asia/Saigon": "Ho Chi Minh City",
		"Atlantic/Faeroe": "Faroe",
		"America/Godthab": "Nuuk",
		"Europe/Kiev": "Kyiv",
	};

	// Cities people search for that aren't time zone names.
	const EXTRA_CITIES = {
		"Pacific/Auckland": "Wellington, Christchurch, Dunedin, Hamilton, Queenstown",
		"Australia/Sydney": "Canberra",
		"Australia/Brisbane": "Gold Coast",
		"America/Los_Angeles": "San Francisco, Seattle, San Diego, Portland, Las Vegas",
		"America/Denver": "Salt Lake City",
		"America/Chicago": "Austin, Dallas, Houston, Minneapolis, Nashville, New Orleans",
		"America/New_York": "Atlanta, Boston, Miami, Philadelphia, Washington DC",
		"America/Toronto": "Montreal, Ottawa",
		"America/Edmonton": "Calgary",
		"America/Sao_Paulo": "Rio de Janeiro",
		"Europe/London": "Bristol, Cardiff, Edinburgh, Glasgow, Manchester, Nottingham",
		"Europe/Berlin": "Cologne, Frankfurt, Hamburg, Munich",
		"Europe/Madrid": "Barcelona",
		"Europe/Rome": "Florence, Milan",
		"Europe/Paris": "Lyon",
		"Europe/Zurich": "Geneva",
		"Europe/Vienna": "Linz, Salzburg",
		"Asia/Calcutta": "Bangalore, Chennai, Delhi, Mumbai",
		"Asia/Shanghai": "Beijing, Shenzhen",
		"Asia/Tokyo": "Kyoto, Osaka",
		"Asia/Jerusalem": "Tel Aviv",
		"Asia/Dubai": "Abu Dhabi",
		"Africa/Johannesburg": "Cape Town, Durban",
	};

	/** The browser's own name for a zone, or "" if it doesn't know it. */
	function canonicalZone(tz) {
		try {
			return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
		} catch (_) {
			return "";
		}
	}

	/** "America/New_York" → "New York" */
	function zoneName(tz) {
		return RENAMED[tz] || tz.split("/").pop().replace(/_/g, " ");
	}

	const localTz = canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone) || "UTC";
	// Browsers only know the zone, not the city, so NZ time starts as Wellington.
	const LOCAL_NAMES = { "Pacific/Auckland": "Wellington" };
	const browserZone = { tz: localTz, name: LOCAL_NAMES[localTz] || zoneName(localTz), isLocal: true };
	// Your own location: the browser's, unless you've chosen another with [@].
	const HOME_KEY = "timezoned_home_v1";
	let localZone = loadHome();
	// Fills the gap when a visitor's own city is one of the starting ones
	const STAND_IN = { tz: canonicalZone("Pacific/Auckland"), name: "Wellington" };
	let added = loadAdded();

	function isSamePlace(a, b) {
		return a.tz === b.tz && a.name === b.name;
	}

	function loadHome() {
		try {
			const saved = JSON.parse(localStorage.getItem(HOME_KEY));
			const tz = canonicalZone(String((saved && saved.tz) || ""));
			if (tz && saved.name) return { tz, name: String(saved.name), isLocal: true };
		} catch (_) {
			/* use the browser's */
		}
		return browserZone;
	}

	/** Makes a place your own. The old one takes its spot in the list, so choosing it again swaps them back. */
	function setHome(zone) {
		if (isSamePlace(zone, localZone)) return;
		const old = { tz: localZone.tz, name: localZone.name };
		added = added.filter((z) => !isSamePlace(z, old));
		const index = added.findIndex((z) => isSamePlace(z, zone));
		if (index < 0) added.unshift(old);
		else added[index] = old;
		localZone = { tz: zone.tz, name: zone.name, isLocal: true };
		if (isOwnAuto) {
			picked.delete(zoneKey(old));
			picked.add(zoneKey(zone));
			tidyPicked();
		}
		saveAdded();
		try {
			if (isSamePlace(zone, browserZone)) localStorage.removeItem(HOME_KEY);
			else localStorage.setItem(HOME_KEY, JSON.stringify({ tz: zone.tz, name: zone.name }));
		} catch (_) {
			/* still applies until the page closes */
		}
		renderZones();
	}

	/** What [+] offers before anything is typed. */
	function addSuggestions(limit) {
		return STARTING_ZONES.concat(SUGGESTED_ZONES)
			.map(([tz, name]) => ({ tz: canonicalZone(tz), name }))
			.filter((z) => z.tz && !hasZone(z))
			.slice(0, limit);
	}

	/** Places to offer before anything is typed: the browser's own, then your list. */
	function homeSuggestions() {
		const places = [browserZone, ...added.filter((z) => !isSamePlace(z, browserZone))];
		return places.filter((z) => !isSamePlace(z, localZone));
	}

	function startingZones() {
		const zones = STARTING_ZONES.map(([tz, name]) => ({ tz: canonicalZone(tz), name })).filter((z) => z.tz);
		const others = zones.filter((z) => !isSamePlace(z, localZone));
		return others.length < zones.length ? [{ ...STAND_IN }, ...others] : zones;
	}

	function loadAdded() {
		try {
			const saved = JSON.parse(localStorage.getItem(ZONES_KEY));
			if (!Array.isArray(saved)) return startingZones();
			return saved
				.map((z) => ({ tz: canonicalZone(String((z && z.tz) || "")), name: String((z && z.name) || "") }))
				.filter((z) => z.tz && z.name);
		} catch (_) {
			return startingZones();
		}
	}

	function saveAdded() {
		try {
			localStorage.setItem(ZONES_KEY, JSON.stringify(added));
		} catch (_) {
			/* private window or full storage: the list still works until the page closes */
		}
	}

	/** Your own timezone first, then the places you've added. */
	function allZones() {
		return [localZone, ...added.filter((z) => !isSamePlace(z, localZone))];
	}

	function hasZone(zone) {
		return allZones().some((z) => isSamePlace(z, zone));
	}

	// "city" or "airport": Wellington or WLG
	// The switches in Info / Settings. The first value is the default.
	const SETTINGS = {
		names: { key: "timezoned_names_v1", values: ["city", "airport"] },
		time: { key: "timezoned_time_v1", values: ["12h", "24h"] },
		date: { key: "timezoned_date_v1", values: ["day", "month"] }, // which comes first
		map: { key: "timezoned_map_v1", values: ["atlantic", "pacific"] },
	};
	const settings = {};
	loadSettings();

	function loadSettings() {
		Object.keys(SETTINGS).forEach((name) => {
			const { key, values } = SETTINGS[name];
			settings[name] = values[0];
			try {
				const saved = localStorage.getItem(key);
				if (values.includes(saved)) settings[name] = saved;
			} catch (_) {
				/* use the default */
			}
		});
	}

	function changeSetting(name, value) {
		settings[name] = value;
		try {
			localStorage.setItem(SETTINGS[name].key, value);
		} catch (_) {
			/* still applies until the page closes */
		}
		renderZones();
	}


	/** The name to show. Places without an airport code keep their city name. */
	let countryCodes = null;

	/** "New Zealand" for Pacific/Auckland. Empty for UTC, and where it would repeat the city. */
	function countryName(zone) {
		if (!countryCodes) {
			countryCodes = {};
			Object.keys(MAP.countries).forEach((code) => {
				MAP.countries[code].split(" ").forEach((tz) => (countryCodes[tz] = code));
			});
		}
		const code = countryCodes[zone.tz];
		if (!code || typeof Intl.DisplayNames !== "function") return "";
		const name = new Intl.DisplayNames("en", { type: "region" }).of(code).replace(" SAR China", "");
		return name === zone.name ? "" : name;
	}

	function displayName(zone) {
		return (settings.names === "airport" && MAP.airports[zone.name]) || zone.name;
	}

	let catalogue = null;

	/** Every place that can be added, built on the first search. */
	function getCatalogue() {
		if (catalogue) return catalogue;
		const ids = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
		const seen = new Set();
		catalogue = [];
		const add = (id, name) => {
			const tz = canonicalZone(id);
			const key = `${tz} ${name}`;
			if (!tz || seen.has(key)) return;
			seen.add(key);
			catalogue.push({ tz, name });
		};
		ids.forEach((id) => add(id, zoneName(id)));
		add("UTC", "UTC");
		Object.keys(EXTRA_CITIES).forEach((id) => {
			add(id, zoneName(id));
			EXTRA_CITIES[id].split(", ").forEach((name) => add(id, name));
		});
		catalogue.sort((a, b) => a.name.localeCompare(b.name));
		return catalogue;
	}

	/** Lower case, without accents or underscores. */
	function searchable(text) {
		return text
			.normalize("NFD")
			.replace(/[\u0300-\u036f]/g, "")
			.replace(/_/g, " ")
			.toLowerCase()
			.trim();
	}

	/** An exact airport code, then names that start with the query, then names or regions that contain it. */
	function searchZones(query, limit, isLeftOut = hasZone) {
		const q = searchable(query);
		if (!q) return [];
		const codes = [];
		const starts = [];
		const contains = [];
		getCatalogue().forEach((z) => {
			if (isLeftOut(z)) return;
			const name = searchable(z.name);
			if ((MAP.airports[z.name] || "").toLowerCase() === q) codes.push(z);
			else if (name.startsWith(q)) starts.push(z);
			else if (name.includes(q) || searchable(z.tz).includes(q)) contains.push(z);
		});
		return codes.concat(starts, contains).slice(0, limit);
	}

	/* ---------- Time ---------- */

	const MINUTE = 60000;
	const HOUR = 60 * MINUTE;
	const DAY = 24 * HOUR;
	const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
	const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	const formats = {};

	/** How far a zone is ahead of UTC at a moment, in ms. Includes daylight saving. */
	function offsetAt(tz, ms) {
		if (!formats[tz]) {
			formats[tz] = new Intl.DateTimeFormat("en-US", {
				timeZone: tz,
				hourCycle: "h23",
				year: "numeric",
				month: "numeric",
				day: "numeric",
				hour: "numeric",
				minute: "numeric",
				second: "numeric",
			});
		}
		const p = {};
		formats[tz].formatToParts(ms).forEach((part) => {
			p[part.type] = Number(part.value);
		});
		const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
		return wall - Math.floor(ms / 1000) * 1000;
	}

	/** A Date whose UTC fields read as the local time in that zone. */
	function wallTime(tz, ms) {
		return new Date(ms + offsetAt(tz, ms));
	}

	function pad(n) {
		return String(n).padStart(2, "0");
	}

	/** 06:13 PM: two digits, so every time is the same width. */
	function formatTime(wall) {
		const hour = wall.getUTCHours();
		if (settings.time === "24h") return `${pad(hour)}:${pad(wall.getUTCMinutes())}`;
		return `${pad(hour % 12 || 12)}:${pad(wall.getUTCMinutes())} ${hour < 12 ? "AM" : "PM"}`;
	}

	function formatDate(wall) {
		const day = pad(wall.getUTCDate());
		const month = MONTHS[wall.getUTCMonth()];
		return `${DAYS[wall.getUTCDay()]} ${settings.date === "month" ? `${month} ${day}` : `${day} ${month}`}`;
	}

	/** Difference from your timezone: "-13h", "+5h 30m", "same time" */
	function formatDifference(tz, ms) {
		const mins = Math.round((offsetAt(tz, ms) - offsetAt(localZone.tz, ms)) / MINUTE);
		if (!mins) return "same time";
		const abs = Math.abs(mins);
		const h = Math.floor(abs / 60);
		const m = abs % 60;
		return (mins < 0 ? "-" : "+") + [h ? `${h}h` : "", m ? `${m}m` : ""].filter(Boolean).join(" ");
	}

	// Short names the browser leaves as offsets: "standard" or "standard/daylight".
	const SHORT_NAMES = {
		"America/Argentina/Buenos_Aires": "ART",
		"America/Bogota": "COT",
		"America/Buenos_Aires": "ART",
		"America/Havana": "CST/CDT",
		"America/Hermosillo": "MST",
		"America/Lima": "PET",
		"America/Mazatlan": "MST",
		"America/Montevideo": "UYT",
		"America/Santiago": "CLT/CLST",
		"America/Sao_Paulo": "BRT",
		"America/Whitehorse": "MST",
		"Asia/Bangkok": "ICT",
		"Asia/Dhaka": "BST",
		"Asia/Ho_Chi_Minh": "ICT",
		"Asia/Hong_Kong": "HKT",
		"Asia/Jakarta": "WIB",
		"Asia/Jayapura": "WIT",
		"Asia/Jerusalem": "IST/IDT",
		"Asia/Karachi": "PKT",
		"Asia/Kathmandu": "NPT",
		"Asia/Katmandu": "NPT",
		"Asia/Kuala_Lumpur": "MYT",
		"Asia/Macau": "CST",
		"Asia/Makassar": "WITA",
		"Asia/Manila": "PST",
		"Asia/Pyongyang": "KST",
		"Asia/Saigon": "ICT",
		"Asia/Seoul": "KST",
		"Asia/Shanghai": "CST",
		"Asia/Singapore": "SGT",
		"Asia/Taipei": "CST",
		"Asia/Tokyo": "JST",
		"Europe/Dublin": "GMT/IST",
		"Europe/Istanbul": "TRT",
		"Europe/Moscow": "MSK",
		"Pacific/Fiji": "FJT",
		"Pacific/Guam": "ChST",
		"Pacific/Pago_Pago": "SST",
	};
	const shortNames = {};

	/** "NZDT", "EST" and so on, for the moment shown. Falls back to an offset like "GMT+4". */
	function shortName(tz, ms) {
		const offset = offsetAt(tz, ms);
		const key = `${tz} ${offset}`;
		if (shortNames[key]) return shortNames[key];
		if (SHORT_NAMES[tz]) {
			const [standard, daylight] = SHORT_NAMES[tz].split("/");
			const year = new Date(ms).getUTCFullYear();
			const usual = Math.min(offsetAt(tz, Date.UTC(year, 0, 1)), offsetAt(tz, Date.UTC(year, 6, 1)));
			return (shortNames[key] = daylight && offset > usual ? daylight : standard);
		}
		// Each English locale only knows its own region's names, so try them in turn.
		let found = "";
		for (const locale of ["en-NZ", "en-AU", "en-GB", "en-US", "en-CA", "en-IN", "en-ZA"]) {
			const format = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: "short" });
			const part = format.formatToParts(ms).find((p) => p.type === "timeZoneName");
			found = part ? part.value : "";
			if (found && !/^(GMT|UTC)[+-]/.test(found)) break;
		}
		return (shortNames[key] = found.replace(/^(GMT|UTC)[+-]0$/, "$1")); // Safari says GMT+0
	}

	/* ---------- Timeline ---------- */

	// Every row covers the same stretch of time, so one vertical line is one moment everywhere.
	// A character is worth whatever fits just over a day across the page, up to half an hour (phones).
	const VIEW = 30 * HOUR;
	const DATE_LENGTH = 11; // "Fri 01 Jan "
	const CELL_SIZES = [5, 6, 7.5, 10, 12, 15, 20, 30].map((mins) => mins * MINUTE);
	const SNAP = 15 * MINUTE;
	const WAKE = 7;
	const SLEEP = 22;
	const WORK_START = 9;
	const WORK_END = 17;

	const els = {};
	const state = {
		at: null, // chosen moment in ms, or null to follow the clock
		start: 0, // moment at the left edge
		cols: 0,
		cell: 30 * MINUTE, // time covered by one character
		charWidth: 0,
		barLeft: 0, // width of the place names column
		mapStep: 1, // 2 = half the detail
	};
	let rows = [];
	let barsKey = "";

	function selectedTime() {
		return state.at == null ? Date.now() : state.at;
	}

	/** Cells kept to the left of the line: a third of the view, or less on phones to leave room for names. */
	function leadCells() {
		return Math.round(state.cols / (state.cols < 80 ? 4 : 3));
	}

	function placeWindow(at) {
		state.start = (Math.floor(at / state.cell) - leadCells()) * state.cell;
	}

	/** Shifts the view just enough to keep the line off the edges. */
	function keepInView(at) {
		const margin = Math.min(4, Math.floor(state.cols / 4)) * state.cell;
		const end = state.start + state.cols * state.cell;
		const left = Math.min(DATE_LENGTH + 1, Math.floor(state.cols / 3)) * state.cell; // clear of the first date
		if (at < state.start + left) state.start = Math.floor((at - left) / state.cell) * state.cell;
		else if (at > end - margin) state.start += Math.ceil((at + margin - end) / state.cell) * state.cell;
	}

	/** One row's characters, as runs of { type, text }. */
	function barRuns(tz, start, cols) {
		// Only look up the offset per cell if the clocks change somewhere in view.
		const first = offsetAt(tz, start);
		const steady = first === offsetAt(tz, start + cols * state.cell);
		const cells = [];
		for (let i = 0; i < cols; i++) {
			const mid = start + i * state.cell + state.cell / 2;
			const wall = new Date(mid + (steady ? first : offsetAt(tz, mid)));
			const hour = wall.getUTCHours();
			const weekday = wall.getUTCDay() % 6 !== 0;
			let type = "night";
			if (hour >= WORK_START && hour < WORK_END) type = weekday ? "work" : "weekend";
			else if (hour >= WAKE && hour < SLEEP) type = "awake";
			cells.push({ type, date: formatDate(wall) });
		}
		const runs = [];
		const push = (type, length, text) => {
			const last = runs[runs.length - 1];
			if (!text && last && last.type === type) last.length += length;
			else runs.push({ type, length, text });
		};
		// Every row opens with a date: the day that carries on straight after it. Later dates start
		// at their midnight, and one that doesn't fit on the end is left out. Dates never move for the
		// line: only the other characters beside it are left blank.
		const isGap = (i) => i === state.lineCell - 1 || i === state.lineCell;
		let shown = null;
		let i = 0;
		while (i < cols) {
			const date = shown ? cells[i].date : cells[Math.min(DATE_LENGTH, cols - 1)].date;
			if (date !== shown) {
				shown = date;
				const text = `${i ? " " : ""}${date} `;
				if (i + text.length + 2 <= cols) {
					push("date", text.length, text);
					i += text.length;
					continue;
				}
			}
			if (isGap(i)) push("gap", 1, " ");
			else push(cells[i].type, 1);
			i++;
		}
		return runs;
	}


	function buildBar(bar, tz) {
		const runs = barRuns(tz, state.start, state.cols);
		const [work, awake, night] = glyphSet.bars;
		const glyphs = { work, awake, weekend: awake, night };
		bar.replaceChildren(...runs.map((run) => span(`is-${run.type}`, run.text || glyphs[run.type].repeat(run.length))));
	}


	function span(className, text) {
		const el = document.createElement("span");
		el.className = className;
		el.textContent = text || "";
		return el;
	}

	/** Rebuilds the rows. Call when the list of places changes. */
	/* ---------- Clocks ---------- */

	/* These have a clock to start with (all of them do when there's room), and so does anything you add. [/] on each row turns them on and off. */
	const MAIN_CITIES = ["Sydney", "Tokyo", "London", "New York", "San Francisco", "Singapore", "Dubai", "Paris", "Shanghai"];
	const CLOCK_WIDTH = 96; // narrowest, in px: fits "San Francisco"
	const CLOCK_GAP = 16;
	const MAX_CLOCKS = 15; // in view at once. More than this looks packed, however wide the window
	let clocks = [];
	let clocksKey = "";

	// Your own choices, as { "Asia/Tokyo Tokyo": true }. Anywhere else uses the default.
	const CLOCKS_KEY = "timezoned_clocks_v1";
	let clockChoices = loadClockChoices();

	function loadClockChoices() {
		try {
			const saved = JSON.parse(localStorage.getItem(CLOCKS_KEY));
			if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
		} catch (_) {
			/* use the defaults */
		}
		return {};
	}

	function chooseClock(zone, isOn) {
		if (isOn == null) delete clockChoices[zoneKey(zone)];
		else clockChoices[zoneKey(zone)] = isOn;
		try {
			localStorage.setItem(CLOCKS_KEY, JSON.stringify(clockChoices));
		} catch (_) {
			/* still applies until the page closes */
		}
	}

	/** Turns a place's clock on or off. The row can change height a little, so the button is kept where it was. */
	function toggleClock(zone, button) {
		const root = document.documentElement;
		const top = button.getBoundingClientRect().top;
		root.style.overflowAnchor = "none"; // or the browser moves the page as well
		chooseClock(zone, button.getAttribute("aria-pressed") !== "true");
		renderClocks();
		render();
		revealClock(zone);
		window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: "instant" });
		requestAnimationFrame(() => requestAnimationFrame(() => (root.style.overflowAnchor = "")));
	}

	/** A plain version of the site's clock (clock.js): hour marks, two hands and the centre. */
	function buildClock(zone) {
		const make = (name, attrs) => {
			const el = document.createElementNS("http://www.w3.org/2000/svg", name);
			Object.keys(attrs).forEach((key) => el.setAttribute(key, attrs[key]));
			return el;
		};
		const svg = make("svg", { viewBox: "10 10 180 180", "aria-hidden": "true" });
		for (let i = 0; i < 12; i++) {
			svg.append(make("line", { class: "timezoned-clock-mark", x1: 100, y1: 22, x2: 100, y2: 12, transform: `rotate(${i * 30} 100 100)` }));
		}
		const hour = make("line", { class: "timezoned-clock-hour", x1: 100, y1: 100, x2: 100, y2: 52 });
		const minute = make("line", { class: "timezoned-clock-minute", x1: 100, y1: 100, x2: 100, y2: 30 });
		svg.append(hour, minute, make("circle", { class: "timezoned-clock-cap", cx: 100, cy: 100, r: 5 }));
		const time = span("opacity-50");
		const li = document.createElement("li");
		// The name is a button for keyboards, but a click anywhere on the clock picks the place.
		const name = document.createElement("button");
		name.type = "button";
		name.className = "timezoned-clock-name";
		name.textContent = displayName(zone);
		li.append(svg, name, time);
		li.addEventListener("click", () => pickZone(zone));
		return { zone, li, name, hour, minute, time };
	}

	/** Scrolls the row to a place's clock, if it's out of view. */
	function revealClock(zone) {
		const clock = clocks.find((c) => zoneKey(c.zone) === zoneKey(zone));
		if (!clock) return;
		const list = document.getElementById("timezoned-clocks");
		const view = list.getBoundingClientRect();
		const box = clock.li.getBoundingClientRect();
		if (box.left < view.left || box.right > view.right) list.scrollLeft += box.left - view.left - (view.width - box.width) / 2;
	}

	/** Fades whichever ends of the row have more to scroll to. */
	function fadeClocks() {
		const list = document.getElementById("timezoned-clocks");
		const hidden = list.scrollWidth - list.clientWidth;
		list.classList.toggle("has-more-left", list.scrollLeft > 1);
		list.classList.toggle("has-more-right", hidden - list.scrollLeft > 1);
	}

	/** One row of the places with a clock, in list order. It scrolls sideways when they don't all fit. */
	function renderClocks() {
		const list = document.getElementById("timezoned-clocks");
		const fit = Math.min(MAX_CLOCKS, Math.floor((list.clientWidth + CLOCK_GAP) / (CLOCK_WIDTH + CLOCK_GAP)));
		const starting = STARTING_ZONES.map(([, name]) => name);
		const main = fit > starting.length ? starting : MAIN_CITIES;
		const hasClock = (zone) => {
			const choice = clockChoices[zoneKey(zone)];
			if (choice != null) return !!choice;
			// Wellington standing in for a city gets a clock only if that city would have
			const isStandIn = isSamePlace(zone, STAND_IN) && !isSamePlace(browserZone, STAND_IN);
			const name = isStandIn ? localZone.name : zone.name;
			return !!zone.isLocal || !starting.includes(name) || main.includes(name);
		};
		const shown = allZones().filter(hasClock);
		rows.forEach((r) => {
			const isOn = hasClock(r.zone);
			r.clock.setAttribute("aria-pressed", String(isOn));
			r.clock.childNodes[1].textContent = isOn ? "/" : "\\"; // between the brackets
			r.clock.dataset.tip = isOn ? "Hide clock" : "Show clock";
		});
		const isScrolling = shown.length > fit;
		// The last clock in view is cut in half, so it's clear there are more.
		const inView = Math.max(fit, 4) - 0.5;
		const size = isScrolling ? `${((list.clientWidth + CLOCK_GAP) / inView - CLOCK_GAP).toFixed(2)}px` : "minmax(0, 7rem)";
		const key = [settings.names, size, ...shown.map(zoneKey)].join("|");
		if (key === clocksKey) return;
		clocksKey = key;
		const scrolled = list.scrollLeft;
		clocks = shown.map(buildClock);
		list.style.gridTemplateColumns = `repeat(${shown.length || 1}, ${size})`;
		list.classList.toggle("is-scrolling", isScrolling);
		list.replaceChildren(...clocks.map((c) => c.li));
		list.scrollLeft = scrolled;
		fadeClocks();
		showPicked();
	}

	function setClocks(at) {
		clocks.forEach((c) => {
			const wall = wallTime(c.zone.tz, at);
			const minutes = wall.getUTCHours() * 60 + wall.getUTCMinutes();
			c.hour.setAttribute("transform", `rotate(${(minutes % 720) / 2} 100 100)`);
			c.minute.setAttribute("transform", `rotate(${(minutes % 60) * 6} 100 100)`);
			c.time.textContent = formatTime(wall);
		});
	}

	/** Lists the hours each glyph covers in the key. Weekends have no work hours. */
	function renderHours() {
		const at = (hour) => (settings.time === "24h" ? `${pad(hour)}:00` : `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`);
		const hours = {
			work: `Mon–Fri ${at(WORK_START)}–${at(WORK_END)}`,
			awake: `${at(WAKE)}–${at(SLEEP)}`,
			night: `${at(SLEEP)}–${at(WAKE)}`,
		};
		document.querySelectorAll("[data-hours]").forEach((el) => (el.textContent = `(${hours[el.dataset.hours]})`));
	}

	function renderZones() {
		renderHours();
		els.settings.forEach((btn) => btn.setAttribute("aria-pressed", String(settings[btn.dataset.setting] === btn.value)));
		rows = allZones().map((zone) => {
			const li = document.createElement("li");
			li.className = `timezoned-zone${zone.isLocal ? " is-local" : ""}`;
			const head = document.createElement("div");
			head.className = "timezoned-zone-head";
			const label = span("timezoned-zone-label");
			const time = span("timezoned-zone-time");
			const diff = span("timezoned-zone-diff");
			const short = span("timezoned-zone-short");
			label.append(time);
			// Name, time and difference stay put on the left, so the list reads straight down.
			const place = document.createElement("div");
			place.className = "timezoned-zone-place";
			const detail = span("timezoned-zone-detail");
			detail.append(diff);
			// The name is a button for keyboards, but a click anywhere up to the bar picks the place.
			const name = document.createElement("button");
			name.type = "button";
			name.className = "timezoned-zone-name";
			name.textContent = displayName(zone);
			place.addEventListener("click", () => pickZone(zone));
			const title = span("timezoned-zone-title");
			title.append(name, " ", short);
			place.append(title, " ", label, " ", detail);
			const clock = document.createElement("button");
			clock.type = "button";
			clock.className = "timezoned-zone-clock";
			clock.setAttribute("aria-label", `Clock for ${zone.name}`);
			clock.append(span("timezoned-bracket", "["), "/", span("timezoned-bracket", "]"));
			clock.addEventListener("click", () => toggleClock(zone, clock));
			head.append(clock);
			if (!zone.isLocal) {
				const remove = document.createElement("button");
				remove.type = "button";
				remove.className = "timezoned-zone-remove";
				remove.setAttribute("aria-label", `Remove ${zone.name}`);
				remove.dataset.tip = "Remove timezone";
				remove.append(span("timezoned-bracket", "["), "×", span("timezoned-bracket", "]"));
				remove.addEventListener("click", () => removeZone(zone));
				head.append(remove);
			} else {
				const change = document.createElement("button");
				change.type = "button";
				change.className = "timezoned-zone-home timezoned-dropdown-button";
				change.setAttribute("aria-label", "Change location");
				change.dataset.tip = "Change location";
				change.setAttribute("aria-expanded", "false");
				change.append(span("timezoned-bracket", "["), "@", span("timezoned-bracket", "]"));
				change.addEventListener("mousedown", (e) => e.preventDefault()); // keeps focus in the field, so a second click closes it
				change.addEventListener("click", () => toggleHome(els.home.hidden));
				head.append(change);
				els.homeButton = change;
				li.append(els.home);
			}
			const bar = document.createElement("div");
			bar.className = "timezoned-bar";
			bar.setAttribute("aria-hidden", "true");
			li.prepend(place, head, bar);
			const marker = buildMarker(zone);
			if (marker) {
				li.addEventListener("pointerenter", () => marker.el.classList.add("is-active"));
				li.addEventListener("pointerleave", () => marker.el.classList.remove("is-active"));
				marker.el.addEventListener("click", (e) => {
					e.stopPropagation(); // the map itself clears the pick
					pickZone(zone);
				});
			}
			return { zone, li, name, time, short, diff, bar, marker, clock };
		});
		els.markers.replaceChildren(...rows.filter((r) => r.marker).map((r) => r.marker.el));
		els.zones.replaceChildren(...rows.map((r) => r.li));
		els.removeAll.hidden = !added.length;
		barsKey = "";
		showPicked();
		measure();
	}

	/** Your own time, in Info. Always the current one, wherever the line is. */
	function renderLocal() {
		const at = Date.now();
		const wall = wallTime(localZone.tz, at);
		const text = `${formatDate(wall)} ${wall.getUTCFullYear()}, ${formatTime(wall)}`;
		const country = countryName(localZone);
		const when = span("no-wrap", `${text} `);
		when.append(span("opacity-25", `(${shortName(localZone.tz, at)})`));
		els.current.replaceChildren(
			span("timezoned-key-bright no-wrap", displayName(localZone) + (country && `, ${country}`)),
			" ",
			span("opacity-15 timezoned-key-slash", "/"),
			" ",
			when,
		);
	}

	/** Draws the chosen moment: bars if the view moved, then the line and the times. */
	function render() {
		const at = selectedTime();
		renderMap(at);
		if (!state.cols) return;
		const live = state.at == null;
		if (live) placeWindow(at);
		setClocks(at);

		// The line sits between two characters, with both left blank so it has room either side.
		state.lineCell = Math.round((at - state.start) / state.cell);
		els.timeline.style.setProperty("--line-x", `${(state.lineCell * state.charWidth).toFixed(2)}px`);

		const key = `${state.start} ${state.cols} ${state.cell} ${state.lineCell}`;
		if (key !== barsKey) {
			barsKey = key;
			rows.forEach((r) => buildBar(r.bar, r.zone.tz));
		}

		rows.forEach((r) => {
			const wall = wallTime(r.zone.tz, at);
			r.time.replaceChildren(`${formatTime(wall)} `, span("opacity-50", DAYS[wall.getUTCDay()]));
			r.short.textContent = `(${shortName(r.zone.tz, at)})`;
			if (r.marker) r.marker.time.textContent = formatTime(wall);
			r.diff.textContent = r.zone.isLocal ? "(you)" : formatDifference(r.zone.tz, at);
		});

		renderLocal();
		const wall = wallTime(localZone.tz, at);
		els.now.setAttribute("aria-disabled", String(live)); // stays in place, muted while live
		els.line.setAttribute("aria-valuemax", state.cols);
		els.line.setAttribute("aria-valuenow", Math.round((at - state.start) / state.cell));
		els.line.setAttribute("aria-valuetext", `${formatDate(wall)} ${wall.getUTCFullYear()}, ${formatTime(wall)}`);
	}

	function setTime(ms) {
		// Landing back on the current minute is the same as going back to now.
		state.at = Math.floor(ms / MINUTE) === Math.floor(Date.now() / MINUTE) ? null : ms;
		keepInView(ms);
		render();
	}

	function goToNow() {
		state.at = null;
		render();
	}

	/** Steps to the next whole hour in your timezone, then an hour at a time. */
	function stepHour(direction) {
		const at = selectedTime();
		const offset = offsetAt(localZone.tz, at);
		const hours = (at + offset) / HOUR;
		const next = direction > 0 ? Math.floor(hours) + 1 : Math.ceil(hours) - 1;
		setTime(next * HOUR - offset);
	}

	function stepDay(direction) {
		setTime(Math.floor(selectedTime() / MINUTE) * MINUTE + direction * DAY);
	}

	/**
	 * Airport codes are short, so the name column closes up to fit the longest. It allows for
	 * both halves of the year, so it doesn't shift when the clocks change.
	 */
	function fitNames() {
		let width = 22;
		if (settings.names === "airport") {
			const now = Date.now();
			const longest = (zone) =>
				displayName(zone).length + 5 + Math.max(...[now, now + 182 * DAY].map((at) => shortName(zone.tz, at).length));
			width = Math.min(width, Math.max(...rows.map((r) => longest(r.zone))));
		}
		els.timeline.style.setProperty("--name-col", `${width}ch`);
		els.timeline.style.setProperty("--time-col", settings.time === "24h" ? "9ch" : "12ch");
	}

	function measure() {
		fitNames();
		renderClocks();
		const probe = span("timezoned-bar timezoned-probe", "░".repeat(100));
		els.timeline.append(probe);
		state.charWidth = probe.getBoundingClientRect().width / 100;
		probe.remove();
		const style = getComputedStyle(els.timeline);
		state.barLeft = parseFloat(style.paddingLeft) || 0;
		const barRight = parseFloat(style.paddingRight) || 0; // the [/] [×] column
		state.cols = state.charWidth ? Math.floor((els.timeline.clientWidth - state.barLeft - barRight) / state.charWidth) : 0;
		const ideal = VIEW / (state.cols || 1);
		state.cell = CELL_SIZES.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a));
		state.start = Math.floor(state.start / state.cell) * state.cell;
		state.mapStep = els.markers.clientWidth < 900 ? 2 : 1;
		if (state.at != null) keepInView(state.at);
		layoutMarkers();
		render();
	}

	/** Mouse: the line follows the pointer. Touch: the line stays put and the bars slide under it. */
	function wireDrag() {
		let drag = null;

		// The line is as tall as the list, so a browser can scroll the page when a click focuses it.
		// Clicks don't focus it; they only leave the search field, so the arrow keys work straight away.
		els.timeline.addEventListener("mousedown", (e) => {
			if (e.button !== 0 || e.target.closest("button, .timezoned-zone-place")) return;
			e.preventDefault();
			if (document.activeElement) document.activeElement.blur();
		});

		const timeAt = (clientX) => {
			const left = els.timeline.getBoundingClientRect().left + state.barLeft;
			const width = state.cols * state.charWidth;
			const x = Math.max(0, Math.min(width, clientX - left));
			return Math.round((state.start + (x / state.charWidth) * state.cell) / SNAP) * SNAP;
		};

		els.timeline.addEventListener("pointerdown", (e) => {
			if (e.button !== 0 || !e.isPrimary || e.target.closest("button:not(.timezoned-zone-name)")) return;
			if (e.pointerType !== "touch" && e.target.closest(".timezoned-zone-place")) return;
			drag = { touch: e.pointerType === "touch", x: e.clientX, at: selectedTime() };
			if (drag.touch) return; // could still be a tap on a name
			els.timeline.setPointerCapture(e.pointerId);
			els.timeline.classList.add("is-dragging");
			state.at = timeAt(e.clientX);
			render();
		});

		els.timeline.addEventListener("pointermove", (e) => {
			if (!drag || !e.isPrimary) return;
			if (drag.touch) {
				// The line slides with the finger from wherever it was. Past either end, the bars move instead.
				const moved = (e.clientX - drag.x) / state.charWidth;
				if (Math.abs(moved) < 0.5 && !drag.moved) return;
				if (!drag.moved) els.timeline.setPointerCapture(e.pointerId);
				drag.moved = true;
				state.at = Math.round((drag.at + moved * state.cell) / SNAP) * SNAP;
				keepInView(state.at);
			} else {
				state.at = timeAt(e.clientX);
			}
			render();
		});

		const end = () => {
			if (!drag) return;
			drag = null;
			els.timeline.classList.remove("is-dragging");
			if (state.at != null) setTime(state.at);
		};
		els.timeline.addEventListener("pointerup", end);
		els.timeline.addEventListener("pointercancel", end);
	}

	/** Puts everything back to how a first visit starts. The site's colour mode isn't part of the app, so it stays. */
	function resetAll() {
		[ZONES_KEY, HOME_KEY, CLOCKS_KEY, ...Object.values(SETTINGS).map((setting) => setting.key)].forEach((key) => {
			try {
				localStorage.removeItem(key);
			} catch (_) {
				/* nothing was saved */
			}
		});
		loadSettings();
		localZone = loadHome();
		added = loadAdded();
		clockChoices = loadClockChoices();
		picked.clear();
		tidyPicked();
		glyphSet = GLYPH_SETS[0];
		applyGlyphSet();
		goToNow();
		renderZones();
	}

	function wireKeys() {
		document.addEventListener("keydown", (e) => {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			if (e.target.closest && e.target.closest("input, textarea, select, [contenteditable]")) return;
			if (document.querySelector("#clock-overlay.is-open")) return;
			if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
				const direction = e.key === "ArrowRight" ? 1 : -1;
				e.preventDefault();
				if (e.shiftKey) stepDay(direction);
				else stepHour(direction);
			} else if ((e.key === "t" || e.key === "T") && !e.repeat) {
				goToNow();
			} else if ((e.key === "g" || e.key === "G") && !e.repeat) {
				nextGlyphSet();
			} else if ((e.key === "r" || e.key === "R") && !e.repeat) {
				resetAll();
			}
		});
	}

	/** Redraws on each new minute. */
	function tick() {
		if (state.at == null) render();
		else renderLocal();
		setTimeout(tick, MINUTE - (Date.now() % MINUTE));
	}

	/* ---------- Add and remove ---------- */

	function addZone(zone) {
		if (hasZone(zone)) return;
		added.push({ tz: zone.tz, name: zone.name });
		chooseClock(zone, true);
		saveAdded();
		renderZones();
		revealClock(zone);
	}

	/* Places picked on the clocks, the map or in the list, to compare. Your own can be picked like any other, and the first
	   pick of somewhere else brings it along, until that's cleared again. */
	const picked = new Set();
	let isOwnAuto = false;
	const zoneKey = (zone) => `${zone.tz} ${zone.name}`;

	function pickZone(zone) {
		if (!zone) {
			picked.clear();
		} else if (!picked.delete(zoneKey(zone))) {
			if (!zone.isLocal && !picked.size) {
				picked.add(zoneKey(localZone));
				isOwnAuto = true;
			}
			picked.add(zoneKey(zone));
		}
		if (zone && zone.isLocal) isOwnAuto = false;
		tidyPicked();
		showPicked();
		layoutMarkers();
	}

	/** Your own place doesn't stay lit by itself if it only came along with another. */
	function tidyPicked() {
		if (isOwnAuto && picked.size === 1 && picked.has(zoneKey(localZone))) picked.clear();
		if (!picked.size) isOwnAuto = false;
	}

	function showPicked() {
		clocks.forEach((c) => {
			const isPicked = picked.has(zoneKey(c.zone));
			c.li.classList.toggle("is-picked", isPicked);
			c.name.setAttribute("aria-pressed", String(isPicked));
		});
		rows.forEach((r) => {
			const isPicked = picked.has(zoneKey(r.zone));
			r.li.classList.toggle("is-picked", isPicked);
			r.name.setAttribute("aria-pressed", String(isPicked));
			if (!r.marker) return;
			r.marker.el.classList.toggle("is-picked", isPicked);
			r.marker.isPicked = isPicked;
		});
	}

	function removeZone(zone) {
		picked.delete(zoneKey(zone));
		tidyPicked();
		chooseClock(zone, null);
		added = added.filter((z) => !isSamePlace(z, zone));
		saveAdded();
		renderZones();
		els.addButton.focus({ preventScroll: true });
	}

	/** Clears the list, leaving only your own place. */
	function removeAllZones() {
		const before = els.addButton.getBoundingClientRect().top;
		added.forEach((zone) => {
			picked.delete(zoneKey(zone));
			chooseClock(zone, null);
		});
		tidyPicked();
		added = [];
		saveAdded();
		renderZones();
		// The list gets much shorter, so the buttons are kept where they were.
		window.scrollBy({ top: els.addButton.getBoundingClientRect().top - before, behavior: "instant" });
		els.addButton.focus({ preventScroll: true });
	}

	function toggleDropdown(panel, button, input, isOpen) {
		panel.hidden = !isOpen;
		button.setAttribute("aria-expanded", String(isOpen));
		if (!isOpen) {
			input.value = "";
			return;
		}
		input.focus({ preventScroll: true });
		input.dispatchEvent(new Event("input")); // lists the suggestions
	}

	const toggleHome = (isOpen) => toggleDropdown(els.home, els.homeButton, els.homeSearch, isOpen);

	/** A [+] button and its dropdown: one under the list, one in the toolbar. */
	function wireAdd(button, panel) {
		const input = panel.querySelector("input");
		const toggle = (isOpen) => toggleDropdown(panel, button, input, isOpen);
		wireSearch({
			input,
			list: panel.querySelector("ul"),
			find: (query) => (query.trim() ? searchZones(query, 8) : addSuggestions(8)),
			onChoose: (zone) => {
				toggle(false);
				addZone(zone);
				button.focus({ preventScroll: true });
			},
			onLeave: () => toggle(false),
		});
		button.addEventListener("mousedown", (e) => e.preventDefault()); // keeps focus in the field, so a second click closes it
		button.addEventListener("click", () => toggle(panel.hidden));
	}

	/** A field with a list of places under it. `find` gives the places, `onChoose` gets the chosen one. */
	function wireSearch({ input, list, find, onChoose, onLeave }) {
		let results = [];
		let current = 0;

		const close = () => {
			results = [];
			list.hidden = true;
			list.replaceChildren();
			input.setAttribute("aria-expanded", "false");
			input.removeAttribute("aria-activedescendant");
		};

		const choose = (zone) => {
			input.value = "";
			close();
			onChoose(zone);
		};

		const mark = (index) => {
			current = index;
			Array.from(list.children).forEach((li, i) => {
				li.classList.toggle("is-current", i === index);
				li.setAttribute("aria-selected", String(i === index));
			});
			input.setAttribute("aria-activedescendant", `${list.id}-${index}`);
		};

		const open = () => {
			results = find(input.value);
			if (!results.length) {
				close();
				if (!input.value.trim()) return;
				const empty = document.createElement("li");
				empty.className = "timezoned-result is-empty";
				empty.textContent = "No matches";
				list.append(empty);
				list.hidden = false;
				return;
			}
			const at = selectedTime();
			list.replaceChildren(
				...results.map((zone, i) => {
					const li = document.createElement("li");
					li.className = "timezoned-result";
					li.id = `${list.id}-${i}`;
					li.setAttribute("role", "option");
					li.append(
						span("timezoned-result-name", settings.names === "airport" && MAP.airports[zone.name] ? `${zone.name} (${MAP.airports[zone.name]})` : zone.name),
						" ",
						span("timezoned-result-time", `${formatTime(wallTime(zone.tz, at))} ${formatDifference(zone.tz, at)}`),
					);
					// Keep focus in the field, so the list doesn't close before the click lands.
					li.addEventListener("mousedown", (e) => e.preventDefault());
					li.addEventListener("click", () => choose(zone));
					return li;
				}),
			);
			list.hidden = false;
			input.setAttribute("aria-expanded", "true");
			mark(0);
		};

		input.addEventListener("input", open);
		input.addEventListener("focus", open);
		input.addEventListener("blur", () => {
			close();
			if (onLeave) onLeave();
		});
		input.addEventListener("keydown", (e) => {
			if (e.key === "Escape") {
				if (input.value && !onLeave) input.value = "";
				else input.blur();
				close();
			} else if (results.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
				e.preventDefault();
				mark((current + (e.key === "ArrowDown" ? 1 : results.length - 1)) % results.length);
			} else if (results.length && e.key === "Enter") {
				e.preventDefault();
				choose(results[current]);
			}
		});
	}

	/** iPhones and iPads zoom into fields under 16px. Same fix as ABC.PDF: iOS still allows pinch zoom. */
	function preventIosFieldZoom() {
		const isIos =
			/iPhone|iPad|iPod/.test(navigator.userAgent) ||
			(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
		const viewport = document.querySelector('meta[name="viewport"]');
		if (isIos && viewport) viewport.content += ", maximum-scale=1";
	}

	function initTimes() {
		els.timeline = document.getElementById("timezoned-timeline");
		els.map = document.getElementById("timezoned-map");
		els.markers = document.getElementById("timezoned-markers");
		els.markers.addEventListener("click", () => pickZone(null));
		els.zones = document.getElementById("timezoned-zones");
		els.line = document.getElementById("timezoned-line");
		els.current = document.getElementById("timezoned-current");
		els.now = document.getElementById("btn-now");
		els.settings = Array.from(document.querySelectorAll("[data-setting]"));
		els.settings.forEach((btn) => btn.addEventListener("click", () => changeSetting(btn.dataset.setting, btn.value)));
		buildGlyphButtons();
		els.addPanel = document.getElementById("timezoned-add-panel");
		els.addButton = document.getElementById("btn-add");
		els.removeAll = document.getElementById("btn-remove-all");
		els.removeAll.addEventListener("click", removeAllZones);
		els.home = document.getElementById("timezoned-home");
		els.homeSearch = document.getElementById("timezoned-home-search");

		applyGlyphSet();
		renderZones();
		measure();
		wireDrag();
		wireKeys();
		wireAdd(els.addButton, els.addPanel);
		wireAdd(document.getElementById("btn-toolbar-add"), document.getElementById("toolbar-add-panel"));
		wireSearch({
			input: els.homeSearch,
			list: document.getElementById("timezoned-home-results"),
			find: (query) => (query.trim() ? searchZones(query, 8, (z) => isSamePlace(z, localZone)) : homeSuggestions()),
			onChoose: (zone) => {
				toggleHome(false);
				setHome(zone);
				els.homeButton.focus({ preventScroll: true });
			},
			onLeave: () => toggleHome(false),
		});
		// The dropdown sits inside the bars' drag area, so keep its presses to itself.
		["pointerdown", "mousedown"].forEach((type) => els.home.addEventListener(type, (e) => e.stopPropagation()));
		preventIosFieldZoom();
		els.now.addEventListener("click", goToNow);
		document.getElementById("timezoned-clocks").addEventListener("scroll", fadeClocks, { passive: true });
		document.getElementById("timezoned-reset").addEventListener("click", resetAll);
		tick();

		if (typeof ResizeObserver !== "undefined") new ResizeObserver(measure).observe(els.timeline);
		else window.addEventListener("resize", measure);
		if (document.fonts) document.fonts.ready.then(measure);
		// Timers stop while a laptop sleeps, so catch up on return.
		document.addEventListener("visibilitychange", () => {
			if (!document.hidden) render();
		});
		// Changed in another tab
		window.addEventListener("storage", (e) => {
			if (![ZONES_KEY, HOME_KEY, CLOCKS_KEY, ...Object.values(SETTINGS).map((setting) => setting.key)].includes(e.key)) return;
			loadSettings();
			localZone = loadHome();
			added = loadAdded();
			clockChoices = loadClockChoices();
			renderZones();
		});
	}

	/* ---------- Title ---------- */

	/** Letters settle once through random glyphs, like ABC.PDF and danscii. */
	function startTitleGlitch() {
		const el = document.getElementById("timezoned-title");
		if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const POOL = "@#%*+=-:.,;'\"^~<>[]{}()/\\|ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
		const FRAME_MS = 1000 / 30;
		const letters = Array.from(TITLE, (char, i) => {
			const start = i * 110 + Math.random() * 60;
			return { char, start, end: start + (10 + Math.random() * 12) * FRAME_MS, shown: " " };
		});
		const began = performance.now();
		let last = -Infinity;

		function frame(now) {
			const t = now - began;
			if (now - last >= FRAME_MS) {
				last = now;
				letters.forEach((l) => {
					if (t >= l.end) l.shown = l.char;
					else if (t >= l.start && (l.shown === " " || Math.random() < 0.55)) {
						l.shown = POOL.charAt((Math.random() * POOL.length) | 0);
					}
				});
				el.textContent = letters.map((l) => l.shown).join("");
			}
			if (el.textContent !== TITLE) requestAnimationFrame(frame);
		}

		el.textContent = " ".repeat(TITLE.length);
		requestAnimationFrame(frame);
	}

	/* ---------- Toolbar ---------- */

	/** Adds .is-stuck to the toolbar while it's pinned to the top. */
	function wireToolbar() {
		const bar = document.getElementById("timezoned-toolbar");
		const update = () => bar.classList.toggle("is-stuck", bar.getBoundingClientRect().top <= 1);
		window.addEventListener("scroll", update, { passive: true });
		window.addEventListener("resize", update);
		update();
	}

	function init() {
		initTimes();
		wireToolbar();
		startTitleGlitch();
	}

	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
	else init();
})();
