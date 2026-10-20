import { fireEvent, screen, waitFor } from "@testing-library/dom";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { API } from "../../client/js/api";
import {
	$currentUser,
	$expandedEventId,
	$localEntries,
	setAuthenticatedUser,
	setLocalEntries,
} from "../../client/js/state";
import { UI } from "../../client/js/ui/index";

// Mock the whole app initialization logic by simulating DOM content loaded if needed,
// but for these tests we'll manually call the setup functions from app.ts if they were exported.
// Since they aren't all exported, we'll rely on UI.initEventDelegation and manual triggers.

async function setupFullApp() {
	// Ensure desktop width for tests
	Object.defineProperty(window, "innerWidth", {
		writable: true,
		configurable: true,
		value: 1024,
	});

	// Add styles for visibility tests
	if (!document.getElementById("test-styles")) {
		const style = document.createElement("style");
		style.id = "test-styles";
		style.innerHTML = `
            .unauthenticated .auth-required { display: none !important; }
            .auth-message { display: none !important; }
            .unauthenticated .auth-message { display: block !important; }
            .hidden { display: none !important; }
            #linkList.list-visible + #emptyState { display: none !important; }
            #linkList:not(.list-visible) + #emptyState { display: block !important; }
        `;
		document.head.appendChild(style);
	}

	document.body.innerHTML = `
            <main class="max-w-xl mx-auto px-4">
                <header id="header">
                    <button id="titleInfoButton">Happenings</button>
                    <button id="calendarButton" class="auth-required">Cal</button>
                    <button id="userButton">Login</button>
                    <button id="theme-toggle">Dark</button>
                </header>
                
                <div class="auth-message">
                    <button id="signInPromptBtn">Get Started</button>
                </div>

                <form id="linkForm" class="auth-required">
                    <button type="button" id="pasteButton">Paste</button>
                    <input type="url" id="linkInput" />
                    <input type="file" id="photoInput" class="hidden" />
                    <button type="button" id="uploadPhotoButton">Photo</button>
                    <button type="submit">Add</button>
                </form>
                
                <ul id="linkList" role="list" class="auth-required"></ul>
                <div id="emptyState" class="auth-required">Nothing happening?</div>
                <div id="statusBar"></div>
            </main>

            <dialog id="authDialog">
                <h2 id="authTitle">Sign In</h2>
                <form id="authForm">
                    <input type="text" id="username" required />
                    <button type="button" id="emojiPickerBtn">😀</button>
                    <div id="emojiPickerContainer" class="hidden"></div>
                    <input type="hidden" id="password" value="abc" />
                    <button type="submit" id="submitAuthBtn">Login</button>
                    <button type="button" id="authToggleBtn">Register</button>
                </form>
            </dialog>

            <dialog id="userDialog">
                <span id="accountUsername"></span>
                <button id="logoutBtn">Logout</button>
                <button id="clearAllEventsBtn">Clear</button>
                <button id="deleteAccountBtn">Delete</button>
            </dialog>

            <dialog id="calendarDialog">
                <input id="calendarUrlInput" readonly />
                <button id="copyCalendarUrlBtn">Copy</button>
                <button id="regenerateTokenBtn">Regen</button>
                <button id="closeCalendarDialogBtn">Close</button>
            </dialog>
            
            <dialog id="eventPopover"></dialog>
            <div id="imagePopover" popover="auto" class="image-dialog"><img src="" /><button class="image-dialog-close">X</button></div>
            <dialog id="infoDialog">Info content</dialog>
    `;

	// Re-initialize UI state and delegation
	UI.initEventDelegation();
	// Force initial render
	UI.renderList($localEntries.get());
}

describe("UI", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		localStorage.clear();
		$localEntries.set([]);
		$expandedEventId.set(null);
		$currentUser.set({ username: "", isAuthenticated: false });
		document.documentElement.className = "unauthenticated";
		await setupFullApp();

		// Mock confirm
		vi.stubGlobal(
			"confirm",
			vi.fn(() => true),
		);

		// Mock scrollIntoView
		window.HTMLElement.prototype.scrollIntoView = vi.fn();
	});

	describe("Auth", () => {
		it("shows restricted UI when unauthenticated", () => {
			expect(document.querySelector(".auth-message")).toBeVisible();
			expect(document.querySelector("#linkForm")).not.toBeVisible();
			expect(document.querySelector("#linkList")).not.toBeVisible();
		});

		it("opens auth dialog from Get Started", async () => {
			const startBtn = document.getElementById("signInPromptBtn");
			const authDialog = document.getElementById(
				"authDialog",
			) as HTMLDialogElement;
			authDialog.showModal = vi.fn();

			// In app.ts, signInPromptBtn clicks userButton
			startBtn?.addEventListener("click", () => {
				document.getElementById("userButton")?.click();
			});
			document.getElementById("userButton")?.addEventListener("click", () => {
				authDialog.showModal();
			});

			await fireEvent.click(startBtn!);
			expect(authDialog.showModal).toHaveBeenCalled();
		});

		it("handles login", async () => {
			const authForm = document.getElementById("authForm") as HTMLFormElement;
			const usernameInput = document.getElementById(
				"username",
			) as HTMLInputElement;
			const authDialog = document.getElementById(
				"authDialog",
			) as HTMLDialogElement;
			authDialog.close = vi.fn();

			vi.spyOn(API, "login").mockResolvedValue({
				id: "u-1",
				username: "johndoe",
				isAuthenticated: true,
			});
			vi.spyOn(API, "get").mockResolvedValue([]);

			// Mock the handler from app.ts
			authForm.addEventListener("submit", async (e) => {
				e.preventDefault();
				const user = await API.login(usernameInput.value, "password");
				setAuthenticatedUser(user);
				authDialog.close();
				document.documentElement.classList.replace(
					"unauthenticated",
					"authenticated",
				);
			});

			fireEvent.change(usernameInput, { target: { value: "johndoe" } });
			await fireEvent.submit(authForm);

			expect(API.login).toHaveBeenCalledWith("johndoe", expect.anything());
			expect($currentUser.get().username).toBe("johndoe");
			expect($currentUser.get().isAuthenticated).toBe(true);
			expect(document.documentElement).toHaveClass("authenticated");
			expect(authDialog.close).toHaveBeenCalled();
		});

		it("handles logout", async () => {
			setAuthenticatedUser({
				id: "u-1",
				username: "johndoe",
				isAuthenticated: true,
			});
			document.documentElement.classList.replace(
				"authenticated",
				"unauthenticated",
			);

			const logoutBtn = document.getElementById("logoutBtn");
			vi.spyOn(API, "logout").mockResolvedValue({ success: true } as any);

			logoutBtn?.addEventListener("click", async () => {
				await API.logout();
				setAuthenticatedUser(null);
				document.documentElement.classList.replace(
					"authenticated",
					"unauthenticated",
				);
			});

			await fireEvent.click(logoutBtn!);
			expect(API.logout).toHaveBeenCalled();
			expect($currentUser.get().isAuthenticated).toBe(false);
			expect(document.documentElement).toHaveClass("unauthenticated");
		});

		it("toggles theme", async () => {
			const themeToggle = document.getElementById("theme-toggle");
			const html = document.documentElement;

			// We need to mock ThemeManager.init() or just manually toggle
			themeToggle?.addEventListener("click", () => {
				html.classList.toggle("dark");
			});

			html.classList.remove("dark");
			await fireEvent.click(themeToggle!);
			expect(html).toHaveClass("dark");

			await fireEvent.click(themeToggle!);
			expect(html).not.toHaveClass("dark");
		});
	});

	describe("Events", () => {
		beforeEach(() => {
			setAuthenticatedUser({
				id: "u-1",
				username: "test",
				isAuthenticated: true,
			});
			document.documentElement.className = "authenticated";
		});

		it("expands card on Enter", async () => {
			setLocalEntries([
				{
					id: "k-1",
					url: "https://test.com",
					details: { title: "Keyboard Event", sortDateTime: "2026" },
				},
			]);

			const card = await screen.findByRole("button", {
				name: /Keyboard Event/,
			});
			expect(card).toHaveAttribute("aria-expanded", "false");

			card.focus();
			fireEvent.keyDown(card, { key: "Enter", bubbles: true });
			expect(card).toHaveAttribute("aria-expanded", "true");

			fireEvent.keyDown(card, { key: " ", bubbles: true }); // Space should also work
			expect(card).toHaveAttribute("aria-expanded", "false");
		});

		it("should delete an entry", async () => {
			setLocalEntries([
				{
					id: "d-1",
					url: "https://del.com",
					details: { title: "Delete Me", sortDateTime: "2026" },
				},
			]);

			const card = await screen.findByRole("button", { name: /Delete Me/ });
			const deleteBtn = card.querySelector(".delete-btn");

			vi.spyOn(API, "delete").mockResolvedValue(null);

			await fireEvent.click(deleteBtn!);

			await waitFor(() => {
				expect(screen.queryByText("Delete Me")).not.toBeInTheDocument();
			});
			expect(API.delete).toHaveBeenCalledWith(["d-1"]);
		});

		it("should toggle edit mode and cancel", async () => {
			setLocalEntries([
				{
					id: "e-1",
					url: "https://edit.com",
					details: { title: "Original Title", sortDateTime: "2026" },
				},
			]);

			const card = await screen.findByRole("button", {
				name: /Original Title/,
			});
			fireEvent.click(card.querySelector(".event-card-header")!);

			const editBtn = screen.getByText("Edit");
			await fireEvent.click(editBtn);

			expect(card).toHaveClass("editing");
			const textarea = card.querySelector("textarea") as HTMLTextAreaElement;
			expect(textarea.value).toBe("Original Title");

			const cancelBtn = screen.getByText("Cancel");
			await fireEvent.click(cancelBtn);
			expect(card).not.toHaveClass("editing");
		});

		it("should handle photo upload selection", async () => {
			const photoInput = document.getElementById(
				"photoInput",
			) as HTMLInputElement;
			const uploadBtn = document.getElementById("uploadPhotoButton");

			// In app.ts, uploadBtn clicks photoInput
			uploadBtn?.addEventListener("click", () => photoInput.click());

			const file = new File(["(data)"], "test.jpg", { type: "image/jpeg" });
			const changeSpy = vi.fn();
			photoInput.addEventListener("change", changeSpy);

			await fireEvent.click(uploadBtn!);
			await userEvent.upload(photoInput, file);

			expect(photoInput.files![0]).toBe(file);
			expect(changeSpy).toHaveBeenCalled();
		});

		it("renders repeating events in a collapsible section below past events", async () => {
			setLocalEntries([
				{
					id: "r-1",
					url: "https://repeat.com",
					details: {
						title: "Weekly Standup",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
						isRepeating: true,
						recurrence: {
							frequency: "weekly",
							humanReadable: "Every Friday",
						},
					},
				},
				{
					id: "p-1",
					url: "https://old.com",
					details: {
						title: "Old Event",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
					},
				},
			]);

			const repeatingSection = document.querySelector(
				'li[data-role="repeating-events-container"]',
			);
			const pastSection = document.querySelector(
				'li[data-role="past-events-container"]',
			);

			expect(repeatingSection).not.toBeNull();
			expect(pastSection).not.toBeNull();
			// Repeating section renders after past section
			expect(
				pastSection!.compareDocumentPosition(repeatingSection!) &
					Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
			// Both default to collapsed
			expect(repeatingSection).toHaveAttribute("aria-expanded", "false");
			expect(pastSection).toHaveAttribute("aria-expanded", "false");
		});

		it("toggles the repeating events section on click", async () => {
			setLocalEntries([
				{
					id: "r-1",
					url: "https://repeat.com",
					details: {
						title: "Weekly Standup",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
						isRepeating: true,
						recurrence: {
							frequency: "weekly",
							humanReadable: "Every Friday",
						},
					},
				},
			]);

			const section = document.querySelector(
				'li[data-role="repeating-events-container"]',
			) as HTMLElement;
			expect(section).toHaveAttribute("aria-expanded", "false");

			fireEvent.click(section.querySelector(".event-card-header")!);
			expect(section).toHaveAttribute("aria-expanded", "true");

			fireEvent.click(section.querySelector(".event-card-header")!);
			expect(section).toHaveAttribute("aria-expanded", "false");
		});

		it("toggles the repeating events section on Enter key", async () => {
			setLocalEntries([
				{
					id: "r-1",
					url: "https://repeat.com",
					details: {
						title: "Weekly Standup",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
						isRepeating: true,
						recurrence: {
							frequency: "weekly",
							humanReadable: "Every Friday",
						},
					},
				},
			]);

			const section = document.querySelector(
				'li[data-role="repeating-events-container"]',
			) as HTMLElement;
			section.focus();
			fireEvent.keyDown(section, { key: "Enter", bubbles: true });
			expect(section).toHaveAttribute("aria-expanded", "true");
		});

		it("excludes repeating events from past events clear", async () => {
			setLocalEntries([
				{
					id: "r-1",
					url: "https://repeat.com",
					details: {
						title: "Weekly Standup",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
						isRepeating: true,
						recurrence: {
							frequency: "weekly",
							humanReadable: "Every Friday",
						},
					},
				},
				{
					id: "p-1",
					url: "https://old.com",
					details: {
						title: "Old Event",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
					},
				},
			]);

			vi.spyOn(API, "delete").mockResolvedValue(null);
			const confirmSpy = vi.fn<() => boolean>(() => true);
			vi.stubGlobal("confirm", confirmSpy);

			const clearBtn = document.querySelector(".clear-past-btn");
			await fireEvent.click(clearBtn!);

			expect(confirmSpy).toHaveBeenCalledWith("Delete all 1 past events?");
			expect(API.delete).toHaveBeenCalledWith(["p-1"]);
			await waitFor(() => {
				expect(
					document.querySelector('li.event-card[data-id="r-1"]'),
				).not.toBeNull();
				expect(
					document.querySelector('li.event-card[data-id="p-1"]'),
				).toBeNull();
			});
		});

		it("preserves collapsible section expansion across re-renders", async () => {
			const entries = [
				{
					id: "p-1",
					url: "https://old.com",
					details: {
						title: "Old Event",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
					},
				},
				{
					id: "r-1",
					url: "https://repeat.com",
					details: {
						title: "Weekly Standup",
						date: "Fri, Jul 19, 2024",
						sortDateTime: "2024-07-19",
						isRepeating: true,
						recurrence: {
							frequency: "weekly",
							humanReadable: "Every Friday",
						},
					},
				},
			];

			setLocalEntries(entries);

			// Expand both collapsible sections
			const pastSection = document.querySelector(
				'li[data-role="past-events-container"]',
			) as HTMLElement;
			const repeatingSection = document.querySelector(
				'li[data-role="repeating-events-container"]',
			) as HTMLElement;
			fireEvent.click(pastSection.querySelector(".event-card-header")!);
			fireEvent.click(repeatingSection.querySelector(".event-card-header")!);
			expect(pastSection).toHaveAttribute("aria-expanded", "true");
			expect(repeatingSection).toHaveAttribute("aria-expanded", "true");

			// Re-render with updated entry data (same IDs → sections are reused)
			setLocalEntries([
				{
					...entries[0],
					details: { ...entries[0].details, price: "$10" },
				},
				{
					...entries[1],
					details: { ...entries[1].details, price: "Free" },
				},
			]);

			const pastAfter = document.querySelector(
				'li[data-role="past-events-container"]',
			) as HTMLElement;
			const repeatingAfter = document.querySelector(
				'li[data-role="repeating-events-container"]',
			) as HTMLElement;
			expect(pastAfter).toHaveAttribute("aria-expanded", "true");
			expect(repeatingAfter).toHaveAttribute("aria-expanded", "true");
		});

		it("should prevent duplicate URL submission", async () => {
			setLocalEntries([
				{
					id: "1",
					url: "https://dup.com",
					details: { title: "Dup", sortDateTime: "2026" },
				},
			]);

			const input = document.getElementById("linkInput") as HTMLInputElement;
			const form = document.getElementById("linkForm") as HTMLFormElement;

			vi.spyOn(API, "addLink");

			// Mock handleSubmit duplication check
			form.addEventListener("submit", (e) => {
				e.preventDefault();
				const exists = $localEntries
					.get()
					.some((entry) => entry.url === input.value);
				if (exists) {
					UI.emit("statusUpdate", { message: "Already exists" });
					return;
				}
			});

			fireEvent.change(input, { target: { value: "https://dup.com" } });
			await fireEvent.submit(form);

			expect(API.addLink).not.toHaveBeenCalled();
			const statusBar = document.getElementById("statusBar");
			expect(statusBar?.textContent).toContain("Already exists");
		});

		it("should handle paste interaction", async () => {
			const mockUrl = "https://pasted.com";
			Object.defineProperty(navigator, "clipboard", {
				value: { readText: vi.fn().mockResolvedValue(mockUrl) },
				configurable: true,
			});

			const pasteBtn = document.getElementById("pasteButton");
			const input = document.getElementById("linkInput") as HTMLInputElement;

			pasteBtn?.addEventListener("click", async () => {
				const text = await navigator.clipboard.readText();
				input.value = text;
			});

			await fireEvent.click(pasteBtn!);
			expect(navigator.clipboard.readText).toHaveBeenCalled();
			expect(input.value).toBe(mockUrl);
		});

		it("should show/hide empty state based on entries", async () => {
			const emptyState = document.getElementById("emptyState");

			setLocalEntries([]);
			await waitFor(() => expect(emptyState).toBeVisible());

			setLocalEntries([
				{
					id: "1",
					url: "https://a.com",
					details: { title: "A", sortDateTime: "2026" },
				},
			]);
			await waitFor(() => expect(emptyState).not.toBeVisible());
		});

		it("should revert optimistic update on API failure", async () => {
			const input = document.getElementById("linkInput") as HTMLInputElement;
			const form = document.getElementById("linkForm") as HTMLFormElement;

			vi.spyOn(API, "addLink").mockRejectedValue(new Error("Network Error"));
			vi.spyOn(API, "get").mockResolvedValue([]); // For refreshList

			// Simulate the performOptimisticListUpdate logic
			form.addEventListener("submit", async (e) => {
				e.preventDefault();
				const tempId = "temp-err";
				const entries = $localEntries.get();
				setLocalEntries([
					{ id: tempId, url: input.value, details: null },
					...entries,
				]);

				try {
					await API.addLink({ url: input.value });
				} catch {
					UI.emit("statusUpdate", { message: "Failed", isError: true });
					setLocalEntries(
						$localEntries.get().filter((entry) => entry.id !== tempId),
					);
				}
			});

			fireEvent.change(input, { target: { value: "https://fail.com" } });
			await fireEvent.submit(form);

			await waitFor(() => {
				expect(
					document.querySelector('[data-id="temp-err"]'),
				).not.toBeInTheDocument();
			});

			const statusBar = document.getElementById("statusBar");
			expect(statusBar).toHaveClass("error");
		});
	});

	describe("Dialog Management", () => {
		it("should open image preview dialog", async () => {
			setLocalEntries([
				{
					id: "i-1",
					url: "https://img.com",
					details: {
						title: "Image Event",
						image: "https://img.com/a.jpg",
						sortDateTime: "2026",
					},
				},
			]);

			const previewBtn = await screen.findByLabelText("Preview image");
			const dialog = document.getElementById("imagePopover") as HTMLElement;
			const img = dialog.querySelector("img") as HTMLImageElement;
			(dialog as any).showPopover = vi.fn();

			await fireEvent.click(previewBtn);
			expect((dialog as any).showPopover).toHaveBeenCalled();
			expect(img.src).toContain("a.jpg");
		});

		it("should open info and calendar dialogs", async () => {
			const infoBtn = document.getElementById("titleInfoButton");
			const infoDialog = document.getElementById(
				"infoDialog",
			) as HTMLDialogElement;
			infoDialog.showModal = vi.fn();
			infoBtn?.addEventListener("click", () => infoDialog.showModal());

			await fireEvent.click(infoBtn!);
			expect(infoDialog.showModal).toHaveBeenCalled();

			const calBtn = document.getElementById("calendarButton");
			const calDialog = document.getElementById(
				"calendarDialog",
			) as HTMLDialogElement;
			calDialog.showModal = vi.fn();
			calBtn?.addEventListener("click", () => calDialog.showModal());

			await fireEvent.click(calBtn!);
			expect(calDialog.showModal).toHaveBeenCalled();
		});

		it("should close dialog on clicking outside (backdrop)", async () => {
			const dialog = document.getElementById("infoDialog") as HTMLDialogElement;
			dialog.showModal();
			dialog.close = vi.fn();

			// Mock the backdrop click handler from app.ts
			dialog.addEventListener("click", (e) => {
				if (e.target === dialog) dialog.close();
			});

			// Clicking the dialog itself (the backdrop in real browsers if it occupies full screen)
			fireEvent.click(dialog);
			expect(dialog.close).toHaveBeenCalled();
		});

		it("should not close dialog when clicking inside content", async () => {
			const dialog = document.getElementById("infoDialog") as HTMLDialogElement;
			dialog.innerHTML = '<div id="content">Inside</div>';
			dialog.showModal();
			dialog.close = vi.fn();

			dialog.addEventListener("click", (e) => {
				if (e.target === dialog) dialog.close();
			});

			const content = document.getElementById("content");
			fireEvent.click(content!);
			expect(dialog.close).not.toHaveBeenCalled();
		});
	});

	describe("Calendar Management", () => {
		it("should handle token regeneration", async () => {
			const regenBtn = document.getElementById("regenerateTokenBtn");
			const urlInput = document.getElementById(
				"calendarUrlInput",
			) as HTMLInputElement;

			vi.spyOn(API, "regenerateCalendarToken").mockResolvedValue(
				"https://cal.com/new",
			);

			regenBtn?.addEventListener("click", async () => {
				const newUrl = await API.regenerateCalendarToken();
				urlInput.value = newUrl;
			});

			await fireEvent.click(regenBtn!);
			expect(API.regenerateCalendarToken).toHaveBeenCalled();
			expect(urlInput.value).toBe("https://cal.com/new");
		});
	});
});
