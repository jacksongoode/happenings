// ThemeManager.js
const ThemeManager = {
	init() {
		const toggle = document.getElementById("theme-toggle");
		if (!toggle) return;

		// Set initial theme
		this.applyTheme(this.getPreferredTheme());

		// Update toggle text
		this.updateToggleText(toggle);

		// Add event listener
		toggle.addEventListener("click", () => {
			const newTheme = document.documentElement.classList.contains("dark")
				? "light"
				: "dark";
			this.saveTheme(newTheme);
			this.applyTheme(newTheme);
			this.updateToggleText(toggle);
		});

		// Listen for system preference changes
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

	getPreferredTheme() {
		// Check for user preference first
		const userTheme = this.getUserTheme();
		if (userTheme) return userTheme;

		// Fall back to system preference
		return window.matchMedia("(prefers-color-scheme: dark)").matches
			? "dark"
			: "light";
	},

	getUserTheme() {
		try {
			return localStorage.getItem("theme");
		} catch (e) {
			console.error("Failed to access localStorage:", e);
			return null;
		}
	},

	saveTheme(theme) {
		try {
			localStorage.setItem("theme", theme);
		} catch (e) {
			console.error("Failed to save theme to localStorage:", e);
		}
	},

	applyTheme(theme) {
		if (theme === "dark") {
			document.documentElement.classList.add("dark");
		} else {
			document.documentElement.classList.remove("dark");
		}
	},

	updateToggleText(toggle) {
		const isDark = document.documentElement.classList.contains("dark");
		const sunIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-sun-icon lucide-sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`;
		const moonIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-moon-icon lucide-moon"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>`;
		toggle.innerHTML = isDark ? sunIcon : moonIcon;
		toggle.setAttribute(
			"aria-label",
			isDark ? "Switch to light mode" : "Switch to dark mode",
		);
	},
};

export default ThemeManager;
