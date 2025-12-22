import {
	CalendarPlus,
	Camera,
	ClipboardPaste,
	createIcons,
	Image,
	ListPlus,
	LogIn,
	Minimize2,
	Moon,
	Sun,
	Trash2,
} from "lucide";

export { createIcons };

export function initIcons(root?: HTMLElement) {
	createIcons({
		attrs: {
			"aria-hidden": "true",
		},
		nameAttr: "data-lucide",
		root: root || document.body,
		icons: {
			CalendarPlus,
			LogIn,
			Moon,
			ClipboardPaste,
			Camera,
			ListPlus,
			Minimize2,
			Sun,
			Image,
			Trash2,
		},
	});
}
