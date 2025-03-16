/**
 * Theme management module for handling dark/light mode preferences
 */
export const ThemeManager = {
	THEME_KEY: 'theme',
	defaultTheme: 'auto',
	currentTheme: 'auto',

	// Theme change listeners
	listeners: [],

	// Register a function to be called when the theme changes
	onThemeChange(callback) {
		if (typeof callback === 'function') {
			this.listeners.push(callback);
		}
	},

	// Notify all listeners of a theme change
	notifyThemeChange() {
		this.listeners.forEach((callback) => {
			try {
				callback();
			} catch (error) {
				console.error('Error in theme change listener:', error);
			}
		});
	},

	init() {
		this.currentTheme = this.getStoredTheme() || this.defaultTheme;
		this.applyTheme(this.currentTheme);

		const themeToggle = document.getElementById('themeToggle');
		if (!themeToggle) return;

		// Set initial button state
		this.updateToggleButton(themeToggle);

		// Add click handler
		themeToggle.addEventListener('click', () => {
			this.cycleTheme();
			this.updateToggleButton(themeToggle);
		});

		// Listen for system preference changes
		window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
			if (this.currentTheme === 'auto') {
				this.applyTheme('auto');
			}
		});
	},

	getStoredTheme() {
		try {
			return localStorage.getItem(this.THEME_KEY);
		} catch (error) {
			console.warn('Failed to read theme from localStorage:', error);
			return null;
		}
	},

	// Helper to apply a specific theme
	applyTheme(theme) {
		const root = document.documentElement;
		const isDark = theme === 'dark' || (theme === 'auto' && this.prefersDarkMode());

		// Add/remove dark class
		root.classList.toggle('dark', isDark);

		// Store theme preference
		try {
			localStorage.setItem(this.THEME_KEY, theme);
		} catch (error) {
			console.warn('Failed to save theme to localStorage:', error);
		}

		this.currentTheme = theme;

		// Notify any theme listeners
		this.notifyThemeChange();

		// Dispatch custom event for broader system notification
		const event = new CustomEvent('themechange', { detail: { theme, isDark } });
		document.dispatchEvent(event);
	},

	// Helper to check system preference
	prefersDarkMode() {
		return window.matchMedia('(prefers-color-scheme: dark)').matches;
	},

	// Cycle through themes: light -> dark -> auto
	cycleTheme() {
		const themes = ['light', 'dark', 'auto'];
		const nextIndex = (themes.indexOf(this.currentTheme) + 1) % themes.length;
		this.applyTheme(themes[nextIndex]);
	},

	// Update toggle button appearance
	updateToggleButton(button) {
		const configs = {
			light: { icon: '☀️', title: 'Switch to dark mode' },
			dark: { icon: '🌙', title: 'Switch to auto mode' },
			auto: { icon: '🔄', title: 'Switch to light mode' },
		};

		const config = configs[this.currentTheme] || configs.auto;
		button.textContent = config.icon;
		button.title = config.title;
		button.setAttribute('aria-label', config.title);
	},

	// Get current theme (light or dark)
	getCurrentTheme() {
		return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
	},
};
