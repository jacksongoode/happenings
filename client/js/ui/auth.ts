import { API } from "../api";
import { mnemonicFor } from "../mnemonic";
import { getRequiredElement } from "../utils";
import {
	$currentUser,
	USER_ENTRIES_STORAGE_KEY,
	setAuthenticatedUser,
	setLocalEntries,
	$localEntries,
} from "../state";
import { initializeData } from "../app";
import { unsubscribePush } from "../push";
import { UI } from "./index";

function syncUserUi(user: any) {
	const btn = document.getElementById("userButton");
	if (!btn) return;
	btn.style.setProperty("--initial", `"${user.username[0].toUpperCase()}"`);
	btn.title = user.isAuthenticated
		? `Signed in as ${user.username}`
		: "Sign In";
	if (user.isAuthenticated) {
		document.getElementById("linkInput")?.focus();
	}
}

export async function initializeAppAuth() {
	$currentUser.subscribe(syncUserUi);

	const localUser = $currentUser.get();
	if (localUser?.isAuthenticated) setAuthenticatedUser(localUser);

	try {
		// Force refresh to bypass cache and verify session with the server
		const serverUser = await API.getUser(true);
		if (serverUser?.isAuthenticated) {
			const prev = $currentUser.get();
			const sameUser =
				prev.isAuthenticated && prev.username === serverUser.username;

			if (!sameUser) {
				setLocalEntries([]);
				await initializeData();
			} else if (!localUser?.isAuthenticated) {
				// We weren't authed locally, but we are on the server
				await initializeData();
			}
			setAuthenticatedUser(serverUser);
		} else {
			clearClientSessionState();
		}
	} catch (error) {
		console.error("API auth verification failed:", error);
	}
}

export function clearClientSessionState() {
	setAuthenticatedUser(null);
	setLocalEntries([]);
	localStorage.removeItem(USER_ENTRIES_STORAGE_KEY);
	document.getElementById("linkList")?.classList.remove("list-visible");
}

export function setupAuthDialog() {
	const authDialog = getRequiredElement<HTMLDialogElement>("authDialog");
	const authForm = getRequiredElement<HTMLFormElement>("authForm");
	const authTitle = getRequiredElement("authTitle");
	const authToggleBtn = getRequiredElement("authToggleBtn");
	const submitAuthBtn = getRequiredElement<HTMLButtonElement>("submitAuthBtn");
	const emojiPickerBtn = getRequiredElement("emojiPickerBtn");
	const emojiPickerContainer = getRequiredElement("emojiPickerContainer");
	const passwordField = getRequiredElement<HTMLInputElement>("password");
	const usernameInput = getRequiredElement<HTMLInputElement>("username");
	const passwordConfirm = getRequiredElement("passwordConfirm");

	let passwordWord = "";
	let picker: any;

	const isRegister = () => authForm.dataset.mode === "register";
	/** Shows the login or register form, without the password confirmation or an error. */
	const setMode = (register = isRegister()) => {
		authForm.dataset.mode = register ? "register" : "login";
		authTitle.textContent = register ? "Create Account" : "Sign In";
		authToggleBtn.textContent = register
			? "Already have an account? Sign in"
			: "New user? Create account";
		submitAuthBtn.textContent = register ? "Register" : "Login";
		passwordConfirm.classList.add("hidden");
		usernameInput.setCustomValidity("");
	};

	getRequiredElement("userButton").addEventListener("click", () => {
		if ($currentUser.get().isAuthenticated) return showUserDialog();
		import("emoji-picker-element");
		authForm.reset();
		passwordField.value = "";
		passwordWord = "";
		setMode(false);
		emojiPickerBtn.textContent = "😀";
		emojiPickerContainer.classList.add("hidden");
		authDialog.showModal();
	});

	authToggleBtn.addEventListener("click", () => setMode(!isRegister()));
	usernameInput.addEventListener("input", () =>
		usernameInput.setCustomValidity(""),
	);

	authForm.addEventListener("submit", async (e) => {
		e.preventDefault();
		if (!authForm.reportValidity()) return;
		if (!passwordField.value) {
			usernameInput.setCustomValidity(
				"Please select an emoji as your password",
			);
			return authForm.reportValidity();
		}
		// A new account first shows its password's mnemonic to confirm.
		if (isRegister() && passwordConfirm.classList.contains("hidden")) {
			getRequiredElement("passwordConfirmEmoji").textContent =
				passwordField.value;
			getRequiredElement("passwordMnemonic").textContent = mnemonicFor(
				passwordField.value,
				passwordWord,
			);
			passwordConfirm.classList.remove("hidden");
			submitAuthBtn.textContent = "Create account";
			return;
		}
		passwordConfirm.classList.add("hidden");
		submitAuthBtn.disabled = true;
		submitAuthBtn.textContent = isRegister() ? "Creating..." : "Signing in...";
		let error = "";
		try {
			const user = await (isRegister() ? API.register : API.login)(
				usernameInput.value,
				passwordField.value,
			);
			authDialog.close();
			API.clearUserCache();
			setAuthenticatedUser(user as any);
			UI.emit("statusUpdate", { message: `Welcome, ${user.username}!` });
			initializeData();
			await initializeAppAuth();
		} catch {
			error = "Authentication failed. Please try again.";
		}
		submitAuthBtn.disabled = false;
		setMode();
		if (!error) return;
		usernameInput.setCustomValidity(error);
		authForm.reportValidity();
	});

	const updatePickerTheme = () => {
		const isDark = document.documentElement.classList.contains("dark");
		picker?.classList.toggle("dark", isDark);
		picker?.classList.toggle("light", !isDark);
	};
	new MutationObserver(updatePickerTheme).observe(document.documentElement, {
		attributes: true,
	});

	emojiPickerBtn.addEventListener("click", () => {
		if (!picker) {
			picker = document.createElement("emoji-picker");
			// Show every emoji on every device: by default the picker hides those a
			// canvas probe guesses the OS can't draw, and a password must be pickable
			// anywhere.
			picker.emojiVersion = Infinity;
			updatePickerTheme();
			picker.addEventListener("emoji-click", (event: any) => {
				passwordField.value = emojiPickerBtn.textContent = event.detail.unicode;
				passwordWord = event.detail.emoji?.annotation || "";
				setMode();
				emojiPickerContainer.classList.add("hidden");
			});
			emojiPickerContainer.appendChild(picker);
		}
		emojiPickerContainer.classList.remove("hidden");
		if (authDialog.offsetWidth > 0)
			emojiPickerContainer.style.width = `${authDialog.offsetWidth - 48}px`;
	});

	document.addEventListener("click", (e: MouseEvent) => {
		const target = e.target as Node | null;
		if (
			!emojiPickerBtn.contains(target) &&
			!emojiPickerContainer.contains(target)
		)
			emojiPickerContainer.classList.add("hidden");
	});
}

export function setupUserDialog(handleClearAll: () => Promise<void>) {
	const userDialog = getRequiredElement<HTMLDialogElement>("userDialog");
	getRequiredElement("logoutBtn").addEventListener("click", () => {
		userDialog.close();
		handleLogout();
	});
	getRequiredElement("clearAllEventsBtn").addEventListener("click", () => {
		handleClearAll();
		userDialog.close();
	});
	getRequiredElement("deleteAccountBtn").addEventListener("click", () => {
		if (
			confirm(
				"Are you sure you want to delete your account? This action cannot be undone.",
			)
		) {
			handleDeleteAccount();
			userDialog.close();
		}
	});
}

function showUserDialog() {
	getRequiredElement("accountUsername").textContent =
		$currentUser.get().username;
	getRequiredElement<HTMLButtonElement>("clearAllEventsBtn").disabled =
		!$localEntries.get().length;
	getRequiredElement<HTMLDialogElement>("userDialog").showModal();
}

function handleLogout() {
	UI.emit("statusUpdate", { message: "Logging out", pending: true });
	unsubscribePush();

	clearClientSessionState();
	API.clearUserCache();

	API.logout()
		.then(() => {
			UI.emit("statusUpdate", { message: "Logged out successfully" });
		})
		.catch((error) => {
			console.error("Logout API call failed:", error);
			UI.emit("statusUpdate", {
				message: "Logout failed on server, but you are logged out locally.",
				isError: true,
			});
		});
}

async function handleDeleteAccount() {
	try {
		UI.emit("statusUpdate", { message: "Deleting account", pending: true });
		await API.deleteAccount();
		UI.emit("statusUpdate", { message: "Account deleted successfully" });
		clearClientSessionState();
		API.clearUserCache();
	} catch (error: any) {
		console.error("Account deletion failed:", error);
		UI.emit("statusUpdate", {
			message: error?.message || "Failed to delete account",
			isError: true,
		});
	}
}
