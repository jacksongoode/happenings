import { generateSlug } from "random-word-slugs";

/** A memorable phrase hinting at an emoji password, e.g. "wobbly fox parade". */
export const mnemonicFor = (emoji: string, name?: string) => {
	const [adjective, noun] = generateSlug(2).split("-");
	return `${adjective} ${name || emoji} ${noun}`;
};
