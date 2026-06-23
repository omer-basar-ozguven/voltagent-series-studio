import { MODELS } from "../models";
import { fal } from "../providers";

export type SeedanceDuration =
	| "auto"
	| "4"
	| "5"
	| "6"
	| "7"
	| "8"
	| "9"
	| "10"
	| "11"
	| "12"
	| "13"
	| "14"
	| "15";
export type SeedanceResolution = "480p" | "720p" | "1080p";
export type SeedanceAspectRatio =
	| "auto"
	| "21:9"
	| "16:9"
	| "4:3"
	| "1:1"
	| "3:4"
	| "9:16";

type FalVideoFile = {
	url: string;
	content_type?: string;
	file_name?: string;
};

type FalVideoOutput = {
	video: FalVideoFile;
	seed: number;
};

export type GeneratedVideo = {
	url: string;
	seed: number;
};

export type GenerateSceneVideoOptions = {
	duration?: SeedanceDuration;
	resolution?: SeedanceResolution;
	aspectRatio?: SeedanceAspectRatio;
	generateAudio?: boolean;
	seed?: number;
};

/**
 * Generate one scene video via fal.ai (defaults to bytedance/seedance-2.0/
 * reference-to-video, overridable via MODELS.sceneVideo / env SCENE_VIDEO_MODEL).
 *
 * `imageUrls` are character reference sheets (Seedance hard cap: 9, referenced
 * in the prompt as @Image1..@ImageN). `videoUrls` are reference videos for
 * scenery/lighting continuity (Seedance hard cap: 3, combined duration 2-15s,
 * referenced as @Video1..@Video3). Empty arrays are allowed and the
 * corresponding fal input field is omitted entirely so Seedance treats the
 * call as text-only / image-only / video-only as appropriate.
 */
export async function generateSceneVideo(
	prompt: string,
	imageUrls: string[],
	videoUrls: string[],
	options: GenerateSceneVideoOptions = {},
): Promise<GeneratedVideo> {
	if (imageUrls.length > 9) {
		throw new Error(
			`generateSceneVideo: ${imageUrls.length} image_urls supplied, but Seedance-2.0 caps reference images at 9.`,
		);
	}
	if (videoUrls.length > 3) {
		throw new Error(
			`generateSceneVideo: ${videoUrls.length} video_urls supplied, but Seedance-2.0 caps reference videos at 3.`,
		);
	}

	const {
		duration = "auto",
		resolution = "480p",
		aspectRatio = "16:9",
		generateAudio = true,
		seed,
	} = options;

	const input: Record<string, unknown> = {
		prompt,
		duration,
		resolution,
		aspect_ratio: aspectRatio,
		generate_audio: generateAudio,
	};
	if (imageUrls.length > 0) input.image_urls = imageUrls;
	if (videoUrls.length > 0) input.video_urls = videoUrls;
	if (typeof seed === "number") input.seed = seed;

	let result: Awaited<ReturnType<typeof fal.subscribe>>;
	try {
		result = await fal.subscribe(MODELS.sceneVideo, {
			input,
			logs: false,
		});
	} catch (e) {
		console.error("[falVideo] subscribe error", e);
		throw e;
	}

	const data = result.data as FalVideoOutput;
	const url = data?.video?.url;
	if (!url) {
		throw new Error(
			`fal.ai ${MODELS.sceneVideo} returned no video. data=${JSON.stringify(result?.data).slice(0, 400)} prompt=${prompt.slice(0, 120)}...`,
		);
	}

	return {
		url,
		seed: data.seed,
	};
}

/**
 * Generate one scene video for the v2 pipeline via fal.ai (defaults to
 * bytedance/seedance-2.0/reference-to-video, overridable via
 * MODELS.sceneVideoV2 / env SCENE_VIDEO_V2_MODEL).
 *
 * Identical behaviour to generateSceneVideo: `imageUrls` are reference images
 * (Seedance hard cap: 9, referenced as @Image1..@ImageN), `videoUrls` are
 * reference videos (Seedance hard cap: 3, combined 2-15s, referenced as
 * @Video1..@Video3). Empty arrays drop the corresponding fal input field.
 *
 * The v2 pipeline reserves @Image1 for the per-scene storyboard composite
 * and uses @Image2..@ImageN for character refs (cap 8), but that convention
 * is enforced by the v2 workflow that calls this helper — not here. This
 * function stays a thin model-aware wrapper.
 */
export async function generateSceneVideoV2(
	prompt: string,
	imageUrls: string[],
	videoUrls: string[],
	options: GenerateSceneVideoOptions = {},
): Promise<GeneratedVideo> {
	if (imageUrls.length > 9) {
		throw new Error(
			`generateSceneVideoV2: ${imageUrls.length} image_urls supplied, but Seedance-2.0 caps reference images at 9.`,
		);
	}
	if (videoUrls.length > 3) {
		throw new Error(
			`generateSceneVideoV2: ${videoUrls.length} video_urls supplied, but Seedance-2.0 caps reference videos at 3.`,
		);
	}

	const {
		duration = "auto",
		resolution = "480p",
		aspectRatio = "16:9",
		generateAudio = true,
		seed,
	} = options;

	const input: Record<string, unknown> = {
		prompt,
		duration,
		resolution,
		aspect_ratio: aspectRatio,
		generate_audio: generateAudio,
	};
	if (imageUrls.length > 0) input.image_urls = imageUrls;
	if (videoUrls.length > 0) input.video_urls = videoUrls;
	if (typeof seed === "number") input.seed = seed;

	let result: Awaited<ReturnType<typeof fal.subscribe>>;
	try {
		result = await fal.subscribe(MODELS.sceneVideoV2, {
			input,
			logs: false,
		});
	} catch (e) {
		console.error("[falVideo] subscribe error (v2)", e);
		throw e;
	}

	const data = result.data as FalVideoOutput;
	const url = data?.video?.url;
	if (!url) {
		throw new Error(
			`fal.ai ${MODELS.sceneVideoV2} returned no video. data=${JSON.stringify(result?.data).slice(0, 400)} prompt=${prompt.slice(0, 120)}...`,
		);
	}

	return {
		url,
		seed: data.seed,
	};
}
