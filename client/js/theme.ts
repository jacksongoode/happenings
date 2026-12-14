const THEME_CYCLE: Record<string, string> = {
	light: "dark",
	dark: "auto",
	auto: "light",
};

const ThemeManager = {
	init() {
		const toggle = document.getElementById("theme-toggle");
		if (!toggle) return;

		this.applyTheme(this.resolveTheme());

		toggle.addEventListener("click", () => {
			const current = this.getUserTheme() || "auto";
			const next = THEME_CYCLE[current];
			this.saveTheme(next);
			this.applyTheme(this.resolveTheme(next));
		});

		window
			.matchMedia("(prefers-color-scheme: dark)")
			.addEventListener("change", (e) => {
				if (!this.getUserTheme()) {
					this.applyTheme(e.matches ? "dark" : "light");
				}
			});
	},

	resolveTheme(pref?: string | null) {
		const p = pref ?? this.getUserTheme();
		if (!p || p === "auto") {
			return window.matchMedia("(prefers-color-scheme: dark)").matches
				? "dark"
				: "light";
		}
		return p;
	},

	getUserTheme() {
		try {
			const val = localStorage.getItem("theme");
			return val === "light" || val === "dark" ? val : null;
		} catch {
			return null;
		}
	},

	saveTheme(theme: string) {
		if (theme === "auto") {
			localStorage.removeItem("theme");
			document.documentElement.removeAttribute("data-theme");
		} else {
			localStorage.setItem("theme", theme);
			document.documentElement.dataset.theme = theme;
		}
	},

	applyTheme(theme: string) {
		document.documentElement.classList.toggle("dark", theme === "dark");
		// The installed app's title bar follows the chosen theme, not just the OS one.
		for (const meta of document.querySelectorAll('meta[name="theme-color"]'))
			meta.setAttribute("content", theme === "dark" ? "#171717" : "#fafafa");
	},
};

export default ThemeManager;
