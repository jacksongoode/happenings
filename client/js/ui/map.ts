import { safeJsonParse } from "../../../common/utils/url";

/**
 * A small interactive map of one address, with no map library: the address is geocoded
 * (cached on this device) and only the tiles in view are fetched, kept across pans and zooms.
 */

type Point = { lat: number; lon: number };
type View = Point & { zoom: number };

const TILE = 256;
const DEFAULT_ZOOM = 12;
const MIN_ZOOM = 4;
const MAX_ZOOM = 18;
const ZOOM_MS = 240;
const CACHE_KEY = "happenings_geocodes";

const geocodes = new Map<string, Point>(
	Object.entries(
		safeJsonParse<Record<string, Point>>(localStorage.getItem(CACHE_KEY)) ?? {},
	),
);
const lookups = new Map<string, Promise<Point | null>>();

const geocode = (address: string): Promise<Point | null> => {
	const known = geocodes.get(address);
	if (known) return Promise.resolve(known);
	let lookup = lookups.get(address);
	if (!lookup) {
		lookup = fetch(
			`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(address)}`,
		)
			.then((res) => (res.ok ? res.json() : null))
			.then((rows) => {
				const lat = Number(rows?.[0]?.lat);
				const lon = Number(rows?.[0]?.lon);
				if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
				geocodes.set(address, { lat, lon });
				try {
					localStorage.setItem(
						CACHE_KEY,
						JSON.stringify(Object.fromEntries([...geocodes].slice(-100))),
					);
				} catch {}
				return { lat, lon };
			})
			.catch(() => null)
			.finally(() => lookups.delete(address));
		lookups.set(address, lookup);
	}
	return lookup;
};

const clampLat = (lat: number) => Math.max(-85.0511, Math.min(85.0511, lat));
const projectX = (lon: number, zoom: number) => ((lon + 180) / 360) * 2 ** zoom;
const projectY = (lat: number, zoom: number) => {
	const sin = Math.sin((clampLat(lat) * Math.PI) / 180);
	return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * 2 ** zoom;
};
const unprojectX = (x: number, zoom: number) =>
	(((((x / 2 ** zoom) * 360) % 360) + 360) % 360) - 180;
const unprojectY = (y: number, zoom: number) =>
	clampLat(
		(Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** zoom))) * 180) / Math.PI,
	);

/** The map's element, to be mounted anywhere (it survives being moved); `set` picks the address, `paint` draws it. */
export const createMap = () => {
	const el = document.createElement("div");
	el.className = "map";
	el.setAttribute("role", "group");
	el.setAttribute("aria-label", "Map");
	el.innerHTML = `
		<div class="map-canvas" aria-hidden="true">
			<div class="map-tiles"></div>
			<span class="map-marker"></span>
		</div>
		<div class="map-controls">
			<button type="button" class="map-control" data-zoom="in" aria-label="Zoom in">+</button>
			<button type="button" class="map-control" data-zoom="out" aria-label="Zoom out">−</button>
		</div>
		<span class="map-attribution" aria-hidden="true">© Esri, HERE, Garmin, OSM</span>`;
	const canvas = el.querySelector<HTMLElement>(".map-canvas")!;
	const layer = el.querySelector<HTMLElement>(".map-tiles")!;
	const marker = el.querySelector<HTMLElement>(".map-marker")!;

	let address = "";
	let target: Point | null = null;
	let view: View | null = null;
	let zoomTimer: ReturnType<typeof setTimeout> | undefined;

	/** Once the current zoom has loaded, drops the tiles of other zooms that were scaled in as placeholders. */
	const sweep = () => {
		const tiles = [...layer.children] as HTMLElement[];
		const stale = tiles.filter((t) => +t.dataset.z! !== view?.zoom);
		if (tiles.every((t) => stale.includes(t) || t.dataset.done))
			stale.forEach((t) => t.remove());
	};

	/** Draws the map; resolves once the tiles for this view have loaded. */
	const paint = async () => {
		if (!view || !target) return;
		const n = 2 ** view.zoom;
		const wx = projectX(view.lon, view.zoom);
		const wy = projectY(view.lat, view.zoom);
		const { width, height } = el.getBoundingClientRect();
		const w = width || 288;
		const h = height || 216;
		const style = document.documentElement.classList.contains("dark")
			? "World_Dark_Gray_Base"
			: "World_Light_Gray_Base";
		if (layer.dataset.style !== style) {
			layer.replaceChildren();
			layer.dataset.style = style;
		}
		const wanted = new Set<string>();
		const lastX = Math.ceil(wx + w / 2 / TILE) - 1;
		const lastY = Math.ceil(wy + h / 2 / TILE) - 1;
		for (let y = Math.floor(wy - h / 2 / TILE); y <= lastY; y++) {
			if (y < 0 || y >= n) continue;
			for (let x = Math.floor(wx - w / 2 / TILE); x <= lastX; x++) {
				const key = `${view.zoom}/${x}/${y}`;
				wanted.add(key);
				if (layer.querySelector(`[data-k="${key}"]`)) continue;
				const tile = new Image();
				tile.className = "map-tile";
				tile.alt = "";
				tile.decoding = "async";
				tile.draggable = false;
				Object.assign(tile.dataset, { k: key, z: view.zoom, x, y });
				tile.onload = () => {
					tile.classList.add("loaded");
					tile.dataset.done = "1";
					sweep();
				};
				tile.onerror = () => {
					tile.dataset.done = "1";
					sweep();
				};
				tile.src = `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/${style}/MapServer/tile/${view.zoom}/${y}/${((x % n) + n) % n}`;
				layer.append(tile);
			}
		}
		// Every tile, whatever zoom it was fetched at, is placed (and scaled) for this view.
		for (const tile of [...layer.children] as HTMLElement[]) {
			const z = +tile.dataset.z!;
			if (z === view.zoom && !wanted.has(tile.dataset.k!)) {
				tile.remove();
				continue;
			}
			const scale = 2 ** (view.zoom - z);
			const left = (+tile.dataset.x! * scale - wx) * TILE + w / 2;
			const top = (+tile.dataset.y! * scale - wy) * TILE + h / 2;
			tile.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
			tile.style.zIndex = z === view.zoom ? "1" : "0";
		}
		sweep();
		marker.style.left = `${w / 2 + (projectX(target.lon, view.zoom) - wx) * TILE}px`;
		marker.style.top = `${h / 2 + (projectY(target.lat, view.zoom) - wy) * TILE}px`;
		const zoom = view.zoom;
		await Promise.all(
			([...layer.children] as HTMLElement[])
				.filter((t) => Number(t.dataset.z) === zoom && !t.dataset.done)
				.map(
					(t) =>
						new Promise((done) => {
							t.addEventListener("load", done, { once: true });
							t.addEventListener("error", done, { once: true });
						}),
				),
		);
	};

	/** Resolves false if the address cannot be found; a view the user has moved is kept for the same address. */
	const set = async (next: string) => {
		if (next !== address) {
			address = next;
			target = view = null;
			layer.replaceChildren();
			el.classList.add("loading");
		}
		const point = await geocode(next);
		if (next !== address) return true;
		el.classList.remove("loading");
		if (!point) return false;
		target ??= point;
		view ??= { ...point, zoom: DEFAULT_ZOOM };
		return true;
	};

	const shift = (from: View, dx: number, dy: number) => {
		view = {
			zoom: from.zoom,
			lon: unprojectX(projectX(from.lon, from.zoom) - dx / TILE, from.zoom),
			lat: unprojectY(projectY(from.lat, from.zoom) - dy / TILE, from.zoom),
		};
		paint();
	};

	/** Zooms keeping the point (px, py) from the centre where it is. */
	const zoomBy = (delta: number, px = 0, py = 0) => {
		if (!view) return;
		const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom + delta));
		if (zoom === view.zoom) return;
		const scale = 2 ** (zoom - view.zoom);
		const wx = projectX(view.lon, view.zoom) + px / TILE;
		const wy = projectY(view.lat, view.zoom) + py / TILE;
		view = {
			zoom,
			lon: unprojectX(wx * scale - px / TILE, zoom),
			lat: unprojectY(wy * scale - py / TILE, zoom),
		};
		// The new zoom is drawn at once, then the whole layer eases in from where it was (see main.css).
		const { width, height } = el.getBoundingClientRect();
		const fx = width / 2 + px;
		const fy = height / 2 + py;
		const from = new DOMMatrix(getComputedStyle(layer).transform);
		el.classList.add("zooming");
		clearTimeout(zoomTimer);
		zoomTimer = setTimeout(() => el.classList.remove("zooming"), ZOOM_MS);
		paint();
		layer.style.transition = "none";
		layer.style.transform = from
			.translate(fx, fy)
			.scale(1 / scale)
			.translate(-fx, -fy)
			.toString();
		void layer.offsetWidth;
		layer.style.transition = layer.style.transform = "";
	};

	let drag: {
		id: number;
		x: number;
		y: number;
		moved: boolean;
		from: View;
	} | null = null;
	el.addEventListener("pointerdown", (e) => {
		if (
			!view ||
			(e.target as HTMLElement).closest(".map-controls") ||
			(e.pointerType === "mouse" && e.button !== 0)
		)
			return;
		e.preventDefault();
		drag = {
			id: e.pointerId,
			x: e.clientX,
			y: e.clientY,
			moved: false,
			from: view,
		};
		el.setPointerCapture(e.pointerId);
		el.classList.add("dragging");
	});
	el.addEventListener("pointermove", (e) => {
		if (drag?.id !== e.pointerId) return;
		const dx = e.clientX - drag.x;
		const dy = e.clientY - drag.y;
		drag.moved ||= Math.hypot(dx, dy) > 3;
		if (drag.moved) canvas.style.transform = `translate(${dx}px, ${dy}px)`;
	});
	const release = (e: PointerEvent) => {
		if (drag?.id !== e.pointerId) return;
		const { x, y, moved, from } = drag;
		drag = null;
		el.classList.remove("dragging");
		canvas.style.transform = "";
		if (moved && e.type === "pointerup")
			shift(from, e.clientX - x, e.clientY - y);
	};
	el.addEventListener("pointerup", release);
	el.addEventListener("pointercancel", release);

	// A wheel or pinch zooms one level once enough has accumulated, not on every tick.
	let wheel = 0;
	let wheelAt = 0;
	let wheelTimer: ReturnType<typeof setTimeout> | undefined;
	el.addEventListener(
		"wheel",
		(e) => {
			if (!view) return;
			e.preventDefault();
			wheel += e.ctrlKey ? e.deltaY * 12 : e.deltaY;
			clearTimeout(wheelTimer);
			wheelTimer = setTimeout(() => (wheel = 0), 180);
			const now = performance.now();
			if (Math.abs(wheel) < 60 || now - wheelAt < 120) return;
			wheelAt = now;
			const dir = wheel < 0 ? 1 : -1;
			wheel = 0;
			const r = el.getBoundingClientRect();
			zoomBy(
				dir,
				e.clientX - (r.left + r.width / 2),
				e.clientY - (r.top + r.height / 2),
			);
		},
		{ passive: false },
	);

	el.addEventListener("click", (e) => {
		const zoom = (e.target as HTMLElement).closest<HTMLElement>("[data-zoom]")
			?.dataset.zoom;
		if (zoom) zoomBy(zoom === "in" ? 1 : -1);
	});

	return { el, set, paint };
};
