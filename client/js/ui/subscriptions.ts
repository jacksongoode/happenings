import { icsFeedUrl } from "../../../common/utils/url";
import { API, type Subscription } from "../api";
import {
	$hiddenSources,
	$localEntries,
	mergeInitialEntries,
	setLocalEntries,
} from "../state";
import { getRequiredElement, syncTheme } from "../utils";
import { UI } from "./index";
import { Icon } from "./templates";

/** Display name, also the `via` its events carry; set by the first check. */
const labelOf = (s: Subscription) =>
	s.label ?? s.url.replace(/^https:\/\/instagram\.com\/(.+)\/$/, "@$1");

const UNITS = [
	["day", 864e5],
	["hour", 36e5],
	["minute", 6e4],
] as const;

/** "4 hours ago"; D1 timestamps are UTC without a zone marker. */
const ago = (timestamp: string) => {
	const ms = Date.now() - Date.parse(`${timestamp.replace(" ", "T")}Z`);
	if (ms < 6e4) return "just now";
	const [unit, size] = UNITS.find(([, s]) => ms >= s) ?? UNITS[2];
	return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(
		-Math.round(ms / size),
		unit,
	);
};

const TEXT_BTN =
	"shrink-0 cursor-pointer disabled:cursor-default disabled:opacity-50 text-xs text-neutral-500 dark:text-neutral-400 py-1 px-2 rounded hover:bg-black/5 dark:hover:bg-white/5";

/** An unsubscribed row, offering to delete the events it added. */
const Leftover = (s: Subscription, count: number) => `
		<li class="flex justify-between items-center gap-4">
			<span class="min-w-0 grow text-sm text-neutral-600 dark:text-neutral-400"><span class="block">Unsubscribed from ${labelOf(s)}</span><span class="block">Delete its ${count} ${count === 1 ? "event" : "events"}?</span></span>
			<button class="drop-events-btn ${TEXT_BTN}" data-id="${s.id}">Delete</button>
			<button class="keep-events-btn ${TEXT_BTN}" data-id="${s.id}">Keep</button>
		</li>`;

const Row = (s: Subscription) => {
	const label = labelOf(s);
	const hidden = $hiddenSources.get().includes(label);
	const checked = s.last_run_at
		? `${s.last_error ? "Failed" : "Checked"} ${ago(s.last_run_at)}`
		: "Checking...";
	return `
		<li class="flex justify-between items-center gap-4">
			<div class="min-w-0 grow ${hidden ? "opacity-50" : ""}">
				<a href="${s.url}" target="_blank" rel="noopener noreferrer" class="text-sm text-blue-600 dark:text-blue-400 hover:underline">${label}</a>
				${icsFeedUrl(s.url) ? `<span class="text-[10px] font-medium px-1 rounded bg-neutral-200 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-300">ICS</span>` : ""}
				<div class="text-xs text-neutral-500 dark:text-neutral-400">
					<span class="whitespace-nowrap">${s.event_count} ${s.event_count === 1 ? "event" : "events"} •</span> <span class="whitespace-nowrap">${checked}</span>
				</div>
			</div>
			<div class="flex shrink-0">
				<button class="refresh-btn icon-button disabled:cursor-default ${s.last_run_at ? "" : "invisible"}" data-id="${s.id}" aria-label="Check now" title="Check now">${Icon("refresh-cw")}</button>
				<button class="visibility-btn icon-button" data-id="${s.id}" aria-pressed="${!hidden}" aria-label="${hidden ? "Show" : "Hide"} events" title="${hidden ? "Show" : "Hide"} events">${Icon(hidden ? "eye-off" : "eye")}</button>
				<button class="unsubscribe-btn icon-button disabled:cursor-default disabled:opacity-50" data-id="${s.id}" aria-label="Unsubscribe" title="Unsubscribe">${Icon("x")}</button>
			</div>
		</li>`;
};

const EMPTY = `
	<li class="text-sm text-neutral-600 dark:text-neutral-400 space-y-2">
		<p>Paste an Instagram profile link, like instagram.com/yourfavoritevenue, a Luma calendar, or a calendar feed (.ics or webcal://) to subscribe.</p>
		<p>Its posts are checked daily, and any events are added to your list automatically.</p>
	</li>`;

export function showSubscriptionsDialog(
	subscriptions: Subscription[],
	onChange: (subscriptions: Subscription[]) => void,
) {
	const dialog = getRequiredElement<HTMLDialogElement>("subscriptionsDialog");
	const list = getRequiredElement<HTMLUListElement>("subscriptionsList");
	const restoreBtn = getRequiredElement<HTMLButtonElement>(
		"restoreSubscriptionEventsBtn",
	);
	// Unsubscribed ids, with their events' ids, until deleted or kept.
	const leftovers = new Map<string, string[]>();
	const render = () => {
		list.innerHTML =
			subscriptions
				.map((s) =>
					leftovers.has(s.id)
						? Leftover(s, leftovers.get(s.id)!.length)
						: Row(s),
				)
				.join("") || EMPTY;
		restoreBtn.hidden = !subscriptions.length;
	};

	syncTheme(dialog);
	render();
	dialog.showModal();

	const toggle = (label: string, hide: boolean) =>
		$hiddenSources.set([
			...$hiddenSources.get().filter((l) => l !== label),
			...(hide ? [label] : []),
		]);
	const byId = (id?: string) => subscriptions.find((s) => s.id === id);

	list.onclick = async (e) => {
		const target = e.target as HTMLElement;
		const shown = byId(
			target.closest<HTMLElement>(".visibility-btn")?.dataset.id,
		);
		if (shown) {
			const label = labelOf(shown);
			toggle(label, !$hiddenSources.get().includes(label));
			return render();
		}
		const refresh = target.closest<HTMLButtonElement>(".refresh-btn");
		if (refresh) {
			refresh.disabled = true;
			refresh.firstElementChild!.classList.add("animate-spin");
			try {
				await API.refreshSubscription(refresh.dataset.id!);
				mergeInitialEntries(await API.get());
			} catch {
				UI.emit("statusUpdate", {
					message: "Failed to check for events",
					isError: true,
				});
			}
			const fresh = await API.getSubscriptions().catch(() => []);
			subscriptions = subscriptions.map(
				(s) => fresh.find((n) => n.id === s.id) ?? s,
			);
			onChange(subscriptions.filter((s) => !leftovers.has(s.id)));
			return render();
		}
		const choice = target.closest<HTMLButtonElement>(
			".drop-events-btn, .keep-events-btn",
		);
		if (choice) {
			const id = choice.dataset.id!;
			const ids = new Set(leftovers.get(id));
			if (choice.matches(".drop-events-btn")) {
				choice.disabled = true;
				try {
					await API.delete([...ids]);
				} catch {
					choice.disabled = false;
					return UI.emit("statusUpdate", {
						message: "Failed to delete events",
						isError: true,
					});
				}
				setLocalEntries(
					$localEntries.get().filter((entry) => !ids.has(entry.id)),
				);
			}
			leftovers.delete(id);
			subscriptions = subscriptions.filter((s) => s.id !== id);
			return render();
		}
		const button = target.closest<HTMLButtonElement>(".unsubscribe-btn");
		if (!button) return;
		button.disabled = true;
		try {
			await API.unsubscribe(button.dataset.id!);
			const sub = byId(button.dataset.id)!;
			// Its events stay in the list, so they must not stay hidden without a toggle.
			toggle(labelOf(sub), false);
			const ids = $localEntries
				.get()
				.filter((entry) => entry.details?.via === labelOf(sub))
				.map((entry) => entry.id);
			if (ids.length) leftovers.set(sub.id, ids);
			else subscriptions = subscriptions.filter((s) => s !== sub);
			onChange(subscriptions.filter((s) => !leftovers.has(s.id)));
			render();
		} catch {
			button.disabled = false;
			UI.emit("statusUpdate", {
				message: "Failed to unsubscribe",
				isError: true,
			});
		}
	};
	restoreBtn.onclick = async () => {
		restoreBtn.disabled = true;
		UI.emit("statusUpdate", { message: "Restoring events", pending: true });
		try {
			const local = new Set($localEntries.get().map((e) => e.id));
			const entries = await API.restoreSubscriptionEvents();
			const restored = entries.filter((e) => !local.has(e.id)).length;
			setLocalEntries([...entries, ...$localEntries.get()]);
			UI.emit("statusUpdate", {
				message: restored
					? `Restored ${restored} ${restored === 1 ? "event" : "events"}`
					: "No events to restore",
			});
		} catch {
			UI.emit("statusUpdate", {
				message: "Failed to restore events",
				isError: true,
			});
		}
		restoreBtn.disabled = false;
	};
}
