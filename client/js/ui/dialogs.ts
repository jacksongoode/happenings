const DIALOGS = `
<dialog id="infoDialog" class="p-6">
	<h2>What is this?</h2>
	<div class="space-y-4 text-sm text-neutral-600 dark:text-neutral-400">
		<p>It's easy to lose track of what's happening.</p>
		<p>
			Events might be scattered across chats,
			a photo taken of a flier somewhere in your gallery,
			that often never make it into a calendar.
		</p>
		<p>
			Drop those links & photos in Happenings, get their details at a
			glance and have them added automatically to your calendar.
		</p>
		<p>
			<a href="https://github.com/jacksongoode/happenings" target="_blank" rel="noopener noreferrer" class="text-blue-600 dark:text-blue-400 hover:underline">Contributions welcome!</a>
		</p>
	</div>
	<button
		class="dialog-btn dialog-btn-primary w-full mt-6 text-center text-sm rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
		onclick="this.closest('dialog').close()"
	>
		Got it
	</button>
</dialog>

<dialog id="subscriptionsDialog" class="p-6">
	<h2>Subscriptions</h2>
	<ul id="subscriptionsList" class="space-y-3 max-h-80 overflow-y-auto"></ul>
	<div class="flex flex-col sm:flex-row gap-2 mt-6">
		<button
			id="restoreSubscriptionEventsBtn"
			title="Re-add upcoming events you deleted"
			class="dialog-btn dialog-btn-secondary text-sm flex-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
		>
			Restore events
		</button>
		<button
			class="dialog-btn dialog-btn-primary text-sm flex-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
			onclick="this.closest('dialog').close()"
		>
			Close
		</button>
	</div>
</dialog>

<dialog id="authDialog" class="overflow-visible p-6">
	<h2 id="authTitle">Sign In</h2>

	<form id="authForm" class="space-y-4 mt-4">
		<div class="flex items-end gap-3">
			<div class="flex-1">
				<input
					type="text"
					id="username"
					class="w-full h-[38px] p-2 border border-neutral-200 dark:border-neutral-700 rounded bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100"
					placeholder="Username"
					pattern="[a-z0-9_\\-]{3,20}"
					title="Username (3-20 lowercase letters, numbers, hyphens, or underscores)"
					aria-label="Username"
					required
				/>
			</div>
			<div class="relative flex justify-end">
				<button
					type="button"
					id="emojiPickerBtn"
					class="h-[38px] min-w-[38px] px-2 flex items-center justify-center border border-neutral-200 dark:border-neutral-700 rounded bg-white dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
					title="Choose an emoji password"
					aria-label="Emoji password"
				>
					😀
				</button>
				<div
					id="emojiPickerContainer"
					class="hidden absolute z-50 top-full right-0 mt-1"
				></div>
				<input type="hidden" id="password" required />
			</div>
		</div>

		<div
			id="passwordConfirm"
			class="hidden rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
		>
			<p>
				<strong class="text-amber-900 dark:text-amber-200">
					Don't forget your password!
				</strong>
			</p>
			<p class="mt-1">
				To remember <span id="passwordConfirmEmoji" class="text-lg"></span>
				think of a <span id="passwordMnemonic" class="font-medium"></span>.
			</p>
		</div>

		<div class="flex flex-col gap-4">
			<button
				type="submit"
				id="submitAuthBtn"
				class="dialog-btn dialog-btn-primary w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
			>
				Login
			</button>

			<div class="relative text-center">
				<div class="absolute inset-0 flex items-center">
					<div
						class="w-full border-t border-neutral-200 dark:border-neutral-700"
					></div>
				</div>
			</div>

			<button
				type="button"
				id="authToggleBtn"
				class="text-link-button py-0 px-0"
			>
				New user? Create account
			</button>
		</div>
	</form>
</dialog>

<dialog id="userDialog" class="p-6">
	<h2>Account</h2>
	<div class="mb-4 mt-2 text-sm text-neutral-600 dark:text-neutral-400">
		<span>Signed in as </span>
		<span
			id="accountUsername"
			class="font-medium text-neutral-800 dark:text-neutral-200"
		></span>
	</div>
	<div class="space-y-2">
		<button
			id="logoutBtn"
			class="dialog-btn dialog-btn-secondary text-sm w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
		>
			Sign Out
		</button>
		<button
			id="clearAllEventsBtn"
			class="dialog-btn bg-red-100 hover:bg-red-200 dark:bg-red-900/30 dark:hover:bg-red-900/50 text-red-800 dark:text-red-300 w-full focus:outline-none focus:bg-red-200 dark:focus:bg-red-900/50 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-red-400 dark:focus-visible:ring-red-500 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
			disabled
		>
			Clear Events
		</button>
		<button
			id="deleteAccountBtn"
			class="dialog-btn bg-red-100 hover:bg-red-200 dark:bg-red-900/30 dark:hover:bg-red-900/50 text-red-800 dark:text-red-300 w-full focus:outline-none focus:bg-red-200 dark:focus:bg-red-900/50 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-red-400 dark:focus-visible:ring-red-500 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
		>
			Delete Account
		</button>
	</div>
</dialog>

<dialog id="calendarDialog" class="p-6">
	<h2>Calendar Subscription</h2>
	<p class="text-sm text-neutral-600 dark:text-neutral-400 mt-2 mb-4">
		Copy this URL and add it to your calendar app (e.g., via "Add Calendar
		from URL" or "Subscribe"). Keep this URL private.
	</p>
	<div
		class="flex items-center border border-neutral-200 dark:border-neutral-700 rounded-t bg-white dark:bg-neutral-800 overflow-hidden"
	>
		<input
			type="text"
			id="calendarUrlInput"
			class="flex-1 px-3 py-2 bg-transparent border-0 focus:ring-0 focus:outline-none text-sm text-neutral-700 dark:text-neutral-300 truncate"
			readonly
			placeholder="Loading URL..."
		/>
		<button
			type="button"
			id="copyCalendarUrlBtn"
			class="form-adjacent-button px-3 py-2 hover:bg-neutral-200 dark:hover:bg-neutral-700 focus:bg-neutral-200 dark:focus:bg-neutral-700"
			title="Copy URL"
		>
			📋
		</button>
	</div>
	<button
		type="button"
		id="openInCalendarAppBtn"
		class="dialog-btn dialog-btn-primary text-sm w-full rounded-b rounded-t-none focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
		title="Open in your default calendar app"
	>
		Subscribe in Calendar
	</button>
	<div class="flex flex-col sm:flex-row gap-2 mt-6">
		<button
			id="regenerateTokenBtn"
			class="dialog-btn dialog-btn-secondary text-sm flex-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
		>
			Regenerate URL
		</button>
		<button
			id="closeCalendarDialogBtn"
			class="dialog-btn dialog-btn-primary text-sm flex-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-neutral-400 dark:focus-visible:ring-neutral-500"
		>
			Close
		</button>
	</div>
</dialog>
`;

let injected = false;

export function injectDialogs() {
	if (injected) return;
	injected = true;
	document.body.insertAdjacentHTML("beforeend", DIALOGS);
}
