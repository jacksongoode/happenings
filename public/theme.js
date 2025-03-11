/**
 * Theme management module for handling dark/light mode preferences
 */
export const ThemeManager = {
	init() {
		const toggle = document.getElementById('themeToggle');
		if (!toggle) return;

		// Update theme and save preference
		const updateTheme = (isDark) => {
			document.documentElement.classList.toggle('dark', isDark);
			toggle.textContent = isDark ? '☀️' : '🌙';
			localStorage.theme = isDark ? 'dark' : 'light';
		};

		// Toggle theme on click
		toggle.addEventListener('click', () => updateTheme(!document.documentElement.classList.contains('dark')));

		// Set initial state based on saved preference or system preference
		const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
		const savedTheme = localStorage.theme;
		const isDark = savedTheme === 'dark' || (!savedTheme && prefersDark);

		updateTheme(isDark);

		// Optional: Listen for system preference changes
		window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
			if (!localStorage.theme) {
				updateTheme(e.matches);
			}
		});
	},
};
