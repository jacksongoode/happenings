// ThemeManager.js
const ThemeManager = {
	init() {
		const toggle = document.getElementById('theme-toggle');
		if (!toggle) return;

		// Set initial theme
		this.applyTheme(this.getPreferredTheme());

		// Update toggle text
		this.updateToggleText(toggle);

		// Add event listener
		toggle.addEventListener('click', () => {
			const newTheme = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
			this.saveTheme(newTheme);
			this.applyTheme(newTheme);
			this.updateToggleText(toggle);
		});

		// Listen for system preference changes
		window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
			if (!this.getUserTheme()) {
				const newTheme = e.matches ? 'dark' : 'light';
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
		return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
	},

	getUserTheme() {
		try {
			return localStorage.getItem('theme');
		} catch (e) {
			console.error('Failed to access localStorage:', e);
			return null;
		}
	},

	saveTheme(theme) {
		try {
			localStorage.setItem('theme', theme);
		} catch (e) {
			console.error('Failed to save theme to localStorage:', e);
		}
	},

	applyTheme(theme) {
		if (theme === 'dark') {
			document.documentElement.classList.add('dark');
		} else {
			document.documentElement.classList.remove('dark');
		}
	},

	updateToggleText(toggle) {
		const isDark = document.documentElement.classList.contains('dark');
		toggle.textContent = isDark ? '🌞' : '🌙';
		toggle.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
	},
};

export default ThemeManager;
