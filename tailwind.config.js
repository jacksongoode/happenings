/** @type {import('tailwindcss').Config} */
module.exports = {
	content: ['./public/**/*.{html,js}'],
	darkMode: 'class',
	theme: {
		extend: {
			colors: {
				// Define standard neutral colors to ensure consistency
				'app-bg': {
					light: '#fafafa', // neutral-50
					dark: '#171717', // neutral-900
				},
				'app-border': {
					light: '#e5e5e5', // neutral-200
					dark: '#404040', // neutral-700
				},
				'app-text': {
					light: '#171717', // neutral-900
					dark: '#fafafa', // neutral-50
					muted: {
						light: '#737373', // neutral-500
						dark: '#a3a3a3', // neutral-400
					},
				},
			},
			animation: {
				'pulse-loading': 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
				'modal-in': 'modalIn 0.2s ease-out',
				spin: 'spin 1s linear infinite',
			},
			keyframes: {
				pulse: {
					'0%, 100%': { opacity: '0.08' },
					'50%': { opacity: '0.11' },
				},
				modalIn: {
					from: { opacity: '0', transform: 'scale(0.95)' },
					to: { opacity: '1', transform: 'scale(1)' },
				},
				spin: {
					to: { transform: 'rotate(360deg)' },
				},
			},
		},
	},
	plugins: [],
};
