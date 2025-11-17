import { Moon, Sun } from "lucide";
import { createIcons } from "./icons";

/**
 * Manages the theme of the application (light/dark mode).
 */
const ThemeManager = {
	/**
	 * Initializes the theme manager.
	 */
	init() {
		const toggle = document.getElementById("theme-toggle");
		if (!toggle) return;

		this.applyTheme(this.getPreferredTheme());

		this.updateToggleText(toggle);

		toggle.addEventListener("click", () => {
			const newTheme = document.documentElement.classList.contains("dark")
				? "light"
				: "dark";
			this.saveTheme(newTheme);
			this.applyTheme(newTheme);
			this.updateToggleText(toggle);
		});

		window
			.matchMedia("(prefers-color-scheme: dark)")
			.addEventListener("change", (e) => {
				if (!this.getUserTheme()) {
					const newTheme = e.matches ? "dark" : "light";
					this.applyTheme(newTheme);
					this.updateToggleText(toggle);
				}
			});
	},

	/**
	 * Gets the preferred theme from local storage or system settings.
	 * @returns {string} The preferred theme ('light' or 'dark').
	 */
	getPreferredTheme() {
		const userTheme = this.getUserTheme();
		if (userTheme) return userTheme;

		return window.matchMedia("(prefers-color-scheme: dark)").matches
			? "dark"
			: "light";
	},

	/**
	 * Gets the user-saved theme from local storage.
	 * @returns {string | null} The saved theme, or null if not set.
	 */
	getUserTheme() {
		try {
			return localStorage.getItem("theme");
		} catch (e) {
			console.error("Failed to access localStorage:", e);
			return null;
		}
	},

	/**
	 * Saves the selected theme to local storage.
	 * @param {string} theme The theme to save.
	 */
	saveTheme(theme) {
		try {
			localStorage.setItem("theme", theme);
		} catch (e) {
			console.error("Failed to save theme to localStorage:", e);
		}
	},

	/**
	 * Applies the selected theme to the document.
	 * @param {string} theme The theme to apply.
	 */
	applyTheme(theme) {
		if (theme === "dark") {
			document.documentElement.classList.add("dark");
		} else {
			document.documentElement.classList.remove("dark");
		}
	},

	/**
	 * Updates the theme toggle button's icon and ARIA label.
	 * @param {HTMLElement} toggle The toggle button element.
	 */
	updateToggleText(toggle) {
		const isDark = document.documentElement.classList.contains("dark");
		toggle.innerHTML = `<i data-lucide="${isDark ? "sun" : "moon"}"></i>`;
		createIcons({ icons: { Sun, Moon } });
		toggle.setAttribute(
			"aria-label",
			isDark ? "Switch to light mode" : "Switch to dark mode",
		);
	},
};

export default ThemeManager;
