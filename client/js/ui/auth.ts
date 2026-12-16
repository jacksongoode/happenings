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

	const linkListElement = document.getElementById("linkList");
	if (linkListElement) {
		linkListElement.classList.remove("list-visible");
	}
}

async function handleAuthSubmit(
	authForm: HTMLFormElement,
	usernameInput: HTMLInputElement,
	passwordField: HTMLInputElement,
	authDialog: HTMLDialogElement,
	submitAuthBtn: HTMLButtonElement,
	confirmRegistration: () => boolean,
) {
	const username = usernameInput.value;
	const password = passwordField.value;

	if (!authForm.reportValidity()) return;

	if (!password) {
		usernameInput.setCustomValidity("Please select an emoji as your password");
		authForm.reportValidity();
		return;
	}

	if (authForm.dataset.mode === "register" && !confirmRegistration()) return;

	try {
		submitAuthBtn.disabled = true;
		submitAuthBtn.textContent =
			authForm.dataset.mode === "register" ? "Creating..." : "Signing in...";

		const authMethod =
			authForm.dataset.mode === "register" ? API.register : API.login;
		const response = await authMethod(username, password);

		authDialog.close();
		API.clearUserCache();
		setAuthenticatedUser(response as any);

		UI.emit("statusUpdate", { message: `Welcome, ${response.username}!` });
		initializeData();
		await initializeAppAuth();
	} catch (error: any) {
		let errorMessage = "Authentication failed. Please try again.";
		const rawMessage = error?.message?.toLowerCase() || "";

		if (rawMessage.includes("user not found")) {
			errorMessage = "Account does not exist. Please register.";
		} else if (rawMessage.includes("invalid credentials")) {
			errorMessage = "Incorrect password. Please try again.";
		} else if (rawMessage.includes("username already exists")) {
			errorMessage = "Username is already taken.";
		}

		usernameInput.setCustomValidity(errorMessage);
		authForm.reportValidity();
	} finally {
		submitAuthBtn.disabled = false;
		submitAuthBtn.textContent =
			authForm.dataset.mode === "register" ? "Register" : "Login";
	}
}

function setupEmojiPicker(
	emojiPickerBtn: HTMLElement,
	emojiPickerContainer: HTMLElement,
	passwordField: HTMLInputElement,
	authDialog: HTMLDialogElement,
	onPick: (word: string) => void,
) {
	let picker: any;
	let pickerVisible = false;

	const updatePickerTheme = () => {
		if (!picker) return;
		const isDark = document.documentElement.classList.contains("dark");
		picker.classList.toggle("dark", isDark);
		picker.classList.toggle("light", !isDark);
	};

	const adjustPickerWidth = () => {
		if (!picker) return;
		const dialogWidth = authDialog.offsetWidth;
		if (dialogWidth > 0) {
			emojiPickerContainer.style.width = `${dialogWidth - 48}px`;
		}
	};

	emojiPickerBtn.addEventListener("click", () => {
		if (!picker) {
			picker = document.createElement("emoji-picker");
			// Show every emoji on every device: by default the picker hides those a
			// canvas probe guesses the OS can't draw, and a password must be pickable
			// anywhere.
			picker.emojiVersion = Infinity;
			updatePickerTheme();
			picker.addEventListener("emoji-click", (event: any) => {
				passwordField.value = event.detail.unicode;
				emojiPickerBtn.textContent = event.detail.unicode;
				onPick(event.detail.emoji?.annotation || "");
				emojiPickerContainer.classList.add("hidden");
				pickerVisible = false;
				const usernameInput = document.getElementById(
					"username",
				) as HTMLInputElement;
				if (usernameInput) usernameInput.setCustomValidity("");
			});
			emojiPickerContainer.appendChild(picker);
		}
		pickerVisible = true;
		emojiPickerContainer.classList.remove("hidden");
		adjustPickerWidth();
	});

	const themeObserver = new MutationObserver(() => updatePickerTheme());
	themeObserver.observe(document.documentElement, { attributes: true });

	document.addEventListener("click", (e: MouseEvent) => {
		const target = e.target as Node | null;
		if (
			pickerVisible &&
			!emojiPickerBtn.contains(target) &&
			!emojiPickerContainer.contains(target)
		) {
			emojiPickerContainer.classList.add("hidden");
			pickerVisible = false;
		}
	});
}

export function setupAuthDialog() {
	const authDialog = getRequiredElement<HTMLDialogElement>("authDialog");
	const userButton = getRequiredElement<HTMLButtonElement>("userButton");
	const authForm = getRequiredElement<HTMLFormElement>("authForm");
	const authTitle = document.getElementById("authTitle");
	const authToggleBtn = document.getElementById("authToggleBtn");
	const submitAuthBtn = getRequiredElement<HTMLButtonElement>("submitAuthBtn");
	const emojiPickerBtn =
		getRequiredElement<HTMLButtonElement>("emojiPickerBtn");
	const emojiPickerContainer = getRequiredElement("emojiPickerContainer");
	const passwordField = getRequiredElement<HTMLInputElement>("password");
	const usernameInput = getRequiredElement<HTMLInputElement>("username");
	const passwordConfirm = getRequiredElement("passwordConfirm");
	const passwordConfirmEmoji = getRequiredElement("passwordConfirmEmoji");
	const passwordMnemonic = getRequiredElement("passwordMnemonic");

	let passwordWord = "";

	const hidePasswordConfirm = () => {
		passwordConfirm.classList.add("hidden");
		submitAuthBtn.textContent =
			authForm.dataset.mode === "register" ? "Register" : "Login";
	};

	const confirmRegistration = () => {
		if (!passwordConfirm.classList.contains("hidden")) {
			hidePasswordConfirm();
			return true;
		}
		passwordConfirmEmoji.textContent = passwordField.value;
		passwordMnemonic.textContent = mnemonicFor(
			passwordField.value,
			passwordWord,
		);
		passwordConfirm.classList.remove("hidden");
		submitAuthBtn.textContent = "Create account";
		return false;
	};

	const resetAuthForm = () => {
		authForm.reset();
		hidePasswordConfirm();
		passwordWord = "";
		authForm.dataset.mode = "login";
		if (authTitle) authTitle.textContent = "Sign In";
		submitAuthBtn.textContent = "Login";
		if (authToggleBtn) authToggleBtn.textContent = "New user? Create account";
		emojiPickerBtn.textContent = "😀";
		emojiPickerContainer.classList.add("hidden");
		usernameInput.setCustomValidity("");
		passwordField.value = "";
	};

	let emojiPickerLoaded = false;
	const preloadEmojiPicker = () => {
		if (!emojiPickerLoaded) {
			emojiPickerLoaded = true;
			import("emoji-picker-element");
		}
	};

	userButton.addEventListener("click", () => {
		if ($currentUser.get().isAuthenticated) {
			showUserDialog();
		} else {
			preloadEmojiPicker();
			resetAuthForm();
			authDialog.showModal();
		}
	});

	authDialog.addEventListener("click", (e) => {
		if (e.target === authDialog) authDialog.close();
	});

	authToggleBtn?.addEventListener("click", () => {
		const isLogin = authForm.dataset.mode === "login";
		authForm.dataset.mode = isLogin ? "register" : "login";
		hidePasswordConfirm();
		if (authTitle)
			authTitle.textContent = isLogin ? "Create Account" : "Sign In";
		submitAuthBtn.textContent = isLogin ? "Register" : "Login";
		if (authToggleBtn) {
			authToggleBtn.textContent = isLogin
				? "Already have an account? Sign in"
				: "New user? Create account";
		}
		usernameInput.setCustomValidity("");
	});

	usernameInput.addEventListener("input", () => {
		usernameInput.setCustomValidity("");
	});

	authForm.addEventListener("submit", (e) => {
		e.preventDefault();
		handleAuthSubmit(
			authForm,
			usernameInput,
			passwordField,
			authDialog,
			submitAuthBtn,
			confirmRegistration,
		);
	});

	setupEmojiPicker(
		emojiPickerBtn,
		emojiPickerContainer,
		passwordField,
		authDialog,
		(word) => {
			passwordWord = word;
			hidePasswordConfirm();
		},
	);
}

// Cached user dialog elements
let userDialogElements: {
	dialog: HTMLDialogElement;
	accountUsername: HTMLElement;
	logoutBtn: HTMLButtonElement;
	deleteAccountBtn: HTMLButtonElement;
	clearAllEventsBtn: HTMLButtonElement;
} | null = null;

export function setupUserDialog(handleClearAll: () => Promise<void>) {
	const userDialog = getRequiredElement<HTMLDialogElement>("userDialog");
	const accountUsername = getRequiredElement("accountUsername");
	const logoutBtn = getRequiredElement<HTMLButtonElement>("logoutBtn");
	const deleteAccountBtn =
		getRequiredElement<HTMLButtonElement>("deleteAccountBtn");
	const clearAllEventsBtn =
		getRequiredElement<HTMLButtonElement>("clearAllEventsBtn");

	// Cache elements for reuse
	userDialogElements = {
		dialog: userDialog,
		accountUsername,
		logoutBtn,
		deleteAccountBtn,
		clearAllEventsBtn,
	};

	userDialog.addEventListener("click", (e: MouseEvent) => {
		if (e.target === userDialog) userDialog.close();
	});

	userDialog.addEventListener("cancel", (e: Event) => {
		e.preventDefault();
		userDialog.close();
	});

	logoutBtn.addEventListener("click", () => {
		userDialog.close();
		handleLogout();
	});

	clearAllEventsBtn.addEventListener("click", () => {
		handleClearAll();
		userDialog.close();
	});

	deleteAccountBtn.addEventListener("click", () => {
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
	if (!userDialogElements) return;

	const user = $currentUser.get();
	userDialogElements.accountUsername.textContent = user.username;
	userDialogElements.clearAllEventsBtn.disabled =
		$localEntries.get().length === 0;

	userDialogElements.dialog.showModal();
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
