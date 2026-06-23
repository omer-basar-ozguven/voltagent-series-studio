import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const VIDEOS_DIR = resolve(process.cwd(), "generated", "videos");

function episodeDir(episodeNumber: number): string {
	return resolve(VIDEOS_DIR, `episode-${episodeNumber}`);
}

function paddedSceneNumber(sceneNumber: number): string {
	return String(sceneNumber).padStart(2, "0");
}

/**
 * Download an mp4 from a fal.media (or any HTTPS) URL and write it to
 * ./generated/videos/episode-<N>/scene-<NN>.mp4. Returns the absolute path
 * on disk. Buffer-everything (matches saveImageToDisk) — fine for ~480p
 * scenes; if file sizes grow we can swap to a stream pipe.
 */
export async function saveSceneVideo(
	url: string,
	episodeNumber: number,
	sceneNumber: number,
): Promise<string> {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(
			`Failed to download video (${response.status} ${response.statusText}): ${url}`,
		);
	}
	const buffer = Buffer.from(await response.arrayBuffer());

	const dir = episodeDir(episodeNumber);
	await mkdir(dir, { recursive: true });
	const filepath = resolve(dir, `scene-${paddedSceneNumber(sceneNumber)}.mp4`);
	await writeFile(filepath, buffer);
	return filepath;
}

/**
 * Write the final Seedance prompt (the text that was actually sent to fal,
 * including any continuity directive) to
 * ./generated/videos/episode-<N>/scene-<NN>-prompt.txt. Returns the absolute
 * path on disk.
 */
export async function saveSceneVideoPrompt(
	text: string,
	episodeNumber: number,
	sceneNumber: number,
): Promise<string> {
	const dir = episodeDir(episodeNumber);
	await mkdir(dir, { recursive: true });
	const filepath = resolve(
		dir,
		`scene-${paddedSceneNumber(sceneNumber)}-prompt.txt`,
	);
	await writeFile(filepath, text, "utf8");
	return filepath;
}

/**
 * Write a JSON metadata sidecar for a scene video to
 * ./generated/videos/episode-<N>/scene-<NN>.json. Returns the absolute path
 * on disk.
 */
export async function saveSceneVideoMetadata(
	meta: unknown,
	episodeNumber: number,
	sceneNumber: number,
): Promise<string> {
	const dir = episodeDir(episodeNumber);
	await mkdir(dir, { recursive: true });
	const filepath = resolve(dir, `scene-${paddedSceneNumber(sceneNumber)}.json`);
	await writeFile(filepath, JSON.stringify(meta, null, 2), "utf8");
	return filepath;
}
