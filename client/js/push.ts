import { API } from "./api";
import { UI } from "./ui/index";

/**
 * Morning summary of the day's events (src/services/push.ts). A subscription outlives
 * service worker updates, so each load only re-sends it when its endpoint or timezone
 * changed, and drops it when the server's key was rotated (the next tap resubscribes).
 */
const SENT_KEY = "happenings_push";

let ready: { reg: ServiceWorkerRegistration; key: string } | undefined;

const encode = (key: ArrayBuffer | null) =>
	btoa(String.fromCharCode(...new Uint8Array(key ?? new ArrayBuffer(0))))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");

const save = (sub: PushSubscription) => {
	const body = JSON.stringify({
		...sub.toJSON(),
		timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
	});
	if (localStorage.getItem(SENT_KEY) !== body)
		API.request("push", { method: "POST", body }).then(() =>
			localStorage.setItem(SENT_KEY, body),
		);
};

/** Runs on load and never prompts; the key is fetched now so the next tap can subscribe. */
export const initPush = async () => {
	if (!("PushManager" in window) || Notification.permission === "denied")
		return;
	const [reg, { key }] = await Promise.all([
		navigator.serviceWorker.ready,
		API.request("push"),
	]);
	ready = { reg, key };
	const sub = await reg.pushManager.getSubscription();
	if (sub && encode(sub.options.applicationServerKey) === key) return save(sub);
	await sub?.unsubscribe();
	document.addEventListener("click", askPush, { once: true });
};

/** From a tap: asks while permission is unset, and resubscribes silently once allowed. */
export const askPush = () => {
	if (!ready || Notification.permission === "denied") return;
	if (Notification.permission === "default") {
		UI.emit("statusUpdate", {
			message: "Allow notifications for a morning list of the day's events",
			info: true,
		});
	}
	ready.reg.pushManager
		.subscribe({ userVisibleOnly: true, applicationServerKey: ready.key })
		.then(save, () => {});
};

/** On logout, so this browser stops getting the account's summary. */
export const unsubscribePush = () => {
	localStorage.removeItem(SENT_KEY);
	navigator.serviceWorker
		?.getRegistration()
		.then((r) => r?.pushManager.getSubscription())
		.then((s) => s?.unsubscribe());
};

/** The badge and notification count today's events until the app is opened. */
export const clearToday = () => {
	if (document.visibilityState !== "visible") return;
	navigator.clearAppBadge?.().catch(() => {});
	navigator.serviceWorker
		?.getRegistration()
		.then((r) => r?.getNotifications({ tag: "today" }))
		.then((ns) => ns?.forEach((n) => n.close()));
};
