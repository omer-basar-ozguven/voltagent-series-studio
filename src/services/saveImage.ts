import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const CHARACTERS_DIR = resolve(process.cwd(), "generated", "characters");
const STORYBOARDS_DIR = resolve(process.cwd(), "generated", "storyboards");

/**
 * Lowercase, strip diacritics, replace runs of non-alphanum with a single
 * hyphen, trim hyphens from the edges. Designed to produce a safe POSIX
 * filename slug from arbitrary unicode names (e.g. "Efe Karayel" ->
 * "efe-karayel", "Şehrazat Çınar" -> "sehrazat-cinar").
 */
export function slugify(name: string): string {
	const replacements: Record<string, string> = {
		ı: "i",
		İ: "i",
		ş: "s",
		Ş: "s",
		ğ: "g",
		Ğ: "g",
		ü: "u",
		Ü: "u",
		ö: "o",
		Ö: "o",
		ç: "c",
		Ç: "c",
	};
	const replaced = name.replace(
		/[ıİşŞğĞüÜöÖçÇ]/g,
		(ch) => replacements[ch] ?? ch,
	);
	return replaced
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/**
 * Download an image URL and write it to ./generated/characters/<filename>.
 * Returns the absolute path on disk.
 */
export async function saveImageToDisk(
	url: string,
	filename: string,
): Promise<string> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(
			`Failed to download image (${response.status} ${response.statusText}): ${url}`,
		);
	}
	const buffer = Buffer.from(await response.arrayBuffer());

	await mkdir(CHARACTERS_DIR, { recursive: true });
	const filepath = resolve(CHARACTERS_DIR, filename);
	await writeFile(filepath, buffer);
	return filepath;
}

/**
 * Download the composite storyboard image for one scene and write it to
 * ./generated/storyboards/episode-<N>/scene-<NN>.png. Returns the absolute
 * path on disk.
 */
export async function saveStoryboard(
	url: string,
	episodeNumber: number,
	sceneNumber: number,
): Promise<string> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(
			`Failed to download image (${response.status} ${response.statusText}): ${url}`,
		);
	}
	const buffer = Buffer.from(await response.arrayBuffer());

	const episodeDir = resolve(STORYBOARDS_DIR, `episode-${episodeNumber}`);
	await mkdir(episodeDir, { recursive: true });
	const filename = `scene-${String(sceneNumber).padStart(2, "0")}.png`;
	const filepath = resolve(episodeDir, filename);
	await writeFile(filepath, buffer);
	return filepath;
}

/**
 * Persist the panel breakdown for one scene's storyboard (timeCode +
 * caption + per-panel image prompt + referenced character names) to
 * ./generated/storyboards/episode-<N>/scene-<NN>.panels.json so downstream
 * tooling and humans can reason about panels without OCR-ing the image.
 * Returns the absolute path on disk.
 */
export async function saveStoryboardPanels(
	payload: unknown,
	episodeNumber: number,
	sceneNumber: number,
): Promise<string> {
	const episodeDir = resolve(STORYBOARDS_DIR, `episode-${episodeNumber}`);
	await mkdir(episodeDir, { recursive: true });
	const filename = `scene-${String(sceneNumber).padStart(2, "0")}.panels.json`;
	const filepath = resolve(episodeDir, filename);
	await writeFile(filepath, JSON.stringify(payload, null, 2), "utf8");
	return filepath;
}
