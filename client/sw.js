// App shell. build-client prepends `const BUILD = { version, files }`, so each
// deploy changes this file and the browser installs it in the background; the
// new build serves from the next load. JS is content-hashed, so any cached copy
// is valid; the previous build is kept for tabs still running it.
self.addEventListener("install", (e) => {
	self.skipWaiting();
	// Static routing (Chrome 123+): API and images never wake the worker.
	e.addRoutes?.(
		["/api/*", "/images/*"].map((pathname) => ({
			condition: { urlPattern: new URLPattern({ pathname }) },
			source: "network",
		})),
	).catch(() => {});
	e.waitUntil(
		caches.open(BUILD.version).then(async (c) => {
			await c.addAll(BUILD.files);
			// Right after a deploy the CDN can still serve the previous page; fail
			// so the browser retries the install on the next update check.
			const entry = BUILD.files.find((f) => f.startsWith("/app-"));
			if (!(await (await c.match("/")).text()).includes(entry))
				throw new Error("stale page");
		}),
	);
});

self.addEventListener("activate", (e) =>
	e.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.slice(0, -2).map((k) => caches.delete(k))),
			)
			.then(() => self.clients.claim()),
	),
);

self.addEventListener("fetch", (e) => {
	const { origin, pathname } = new URL(e.request.url);
	const page = e.request.mode === "navigate";
	if (e.request.method !== "GET" || origin !== location.origin) return;
	if (!page && !/^\/(app|chunk)-/.test(pathname)) return;
	const hit = page
		? caches.open(BUILD.version).then((c) => c.match("/"))
		: caches.match(pathname);
	e.respondWith(hit.then((r) => r || fetch(e.request)));
});

// Morning summary (src/services/push.ts) in the Declarative Web Push shape, which
// Safari and Firefox show themselves; other browsers show it from here.
self.addEventListener("push", (e) => {
	const { title, app_badge, ...options } = e.data.json().notification;
	e.waitUntil(
		Promise.all([
			self.registration.showNotification(title, {
				...options,
				icon: "/icons/icon-192.png",
			}),
			navigator.setAppBadge?.(Number(app_badge)),
		]),
	);
});

self.addEventListener("notificationclick", (e) => {
	e.notification.close();
	e.waitUntil(
		clients
			.matchAll({ type: "window" })
			.then(([c]) => (c ? c.focus() : clients.openWindow("/"))),
	);
});
