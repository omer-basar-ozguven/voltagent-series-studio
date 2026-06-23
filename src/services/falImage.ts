import { MODELS } from "../models";
import { fal } from "../providers";

type FalImageFile = {
	url: string;
	width?: number;
	height?: number;
	file_name?: string;
	content_type?: string;
};

type FalImageOutput = {
	images: FalImageFile[];
};

export type GeneratedImage = {
	url: string;
	contentType: string;
	width?: number;
	height?: number;
};

export type GenerateImageOptions = {
	imageSize?: string | { width: number; height: number };
	quality?: "auto" | "low" | "medium" | "high";
	numImages?: number;
	outputFormat?: "jpeg" | "png" | "webp";
};

/**
 * Generate a single character reference image via fal.ai. The model is
 * chosen by MODELS.characterImage (env override CHARACTER_IMAGE_MODEL),
 * so swapping models is a one-line env change.
 */
export async function generateCharacterImage(
	prompt: string,
	options: GenerateImageOptions = {},
): Promise<GeneratedImage> {
	const {
		imageSize = "landscape_16_9",
		quality = "high",
		numImages = 1,
		outputFormat = "png",
	} = options;

	let result: Awaited<ReturnType<typeof fal.subscribe>>;
	try {
		result = await fal.subscribe(MODELS.characterImage, {
			input: {
				prompt,
				image_size: imageSize,
				quality,
				num_images: numImages,
				output_format: outputFormat,
			},
			logs: false,
		});
	} catch (e) {
		console.error("[falImage] subscribe error", e);
		throw e;
	}

	const data = result.data as FalImageOutput;
	const first = data.images?.[0];
	if (!first?.url) {
		throw new Error(
			`fal.ai ${MODELS.characterImage} returned no images. data=${JSON.stringify(result?.data).slice(0, 400)} prompt=${prompt.slice(0, 120)}...`,
		);
	}

	return {
		url: first.url,
		contentType: first.content_type ?? "image/png",
		width: first.width,
		height: first.height,
	};
}

/**
 * Generate a single composite STORYBOARD image via fal.ai using the
 * image-to-image endpoint (defaults to openai/gpt-image-2/edit,
 * overridable via MODELS.storyboardImage / env STORYBOARD_IMAGE_MODEL).
 *
 * One scene = one storyboard image: a numbered NxM grid of photorealistic
 * cinematic stills (the panels) with caption strips below each panel.
 * The supplied character reference URLs are passed as `image_urls` so
 * gpt-image-2/edit keeps every character's appearance visually
 * consistent with the previously generated character sheets across all
 * panels.
 */
export async function generateStoryboardImage(
	prompt: string,
	imageUrls: string[],
	options: GenerateImageOptions = {},
): Promise<GeneratedImage> {
	if (imageUrls.length === 0) {
		throw new Error(
			`generateStoryboardImage: no character reference URLs provided. The image-to-image endpoint ${MODELS.storyboardImage} requires at least one entry in image_urls.`,
		);
	}

	const {
		imageSize = "landscape_4_3",
		quality = "high",
		numImages = 1,
		outputFormat = "png",
	} = options;

	let result: Awaited<ReturnType<typeof fal.subscribe>>;
	try {
		result = await fal.subscribe(MODELS.storyboardImage, {
			input: {
				prompt,
				image_urls: imageUrls,
				image_size: imageSize,
				quality,
				num_images: numImages,
				output_format: outputFormat,
			},
			logs: false,
		});
	} catch (e) {
		console.error("[falImage] storyboard subscribe error", e);
		throw e;
	}

	const data = result.data as FalImageOutput;
	const first = data.images?.[0];
	if (!first?.url) {
		throw new Error(
			`fal.ai ${MODELS.storyboardImage} returned no images. data=${JSON.stringify(result?.data).slice(0, 400)} prompt=${prompt.slice(0, 120)}...`,
		);
	}

	return {
		url: first.url,
		contentType: first.content_type ?? "image/png",
		width: first.width,
		height: first.height,
	};
}
