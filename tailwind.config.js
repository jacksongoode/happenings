/** @type {import('tailwindcss').Config} */
module.exports = {
	// Tailwind v4 configures darkMode via @custom-variant in CSS
	content: ["./client/**/*.{html,js}", "./src/**/*.{ts,js}", "./src/**/*.css"],
	plugins: [require("@tailwindcss/line-clamp")],
};
