import { createWorkflowChain } from "@voltagent/core";
import { z } from "zod";
import {
	type SeedanceDuration,
	generateSceneVideoV2,
} from "../services/falVideo";
import {
	saveSceneVideo,
	saveSceneVideoMetadata,
	saveSceneVideoPrompt,
} from "../services/saveVideo";

// ==============================================================================
// Scene Videos Workflow V2
//
// Takes one full episode's Phase 3 scenes (each merged with its per-scene
// storyboard composite URL from the storyboard workflow) + the matching
// character image URLs and renders each scene to mp4 via fal.ai ByteDance
// Seedance-2.0 reference-to-video.
//
// Seedance image_urls layout for every scene:
//   image_urls[0] = scene storyboard composite (referenced as @Image1)
//   image_urls[1..K] = character sheets in characterRefs order
//                      (referenced as @Image2..@Image(K+1))
// Hard cap: 9 image_urls total => at most 8 characterRefs per scene.
//
// Scenes generate strictly sequentially: for scene N>0, the previous scene's
// mp4 is passed as `video_urls[0]` (referenced as @Video1 in the prompt) so
// Seedance preserves scenery / lighting / wardrobe continuity. No human
// approval between scenes — just generate them all and save to disk.
//
// Defaults: 480p, 16:9, generate_audio=true.
// ==============================================================================

const sceneInputSchema = z.object({
	sceneNumber: z.number(),
	durationSeconds: z.number(),
	videoPrompt: z.string(),
	storyboardImageUrl: z
		.string()
		.describe(
			"Per-scene storyboard composite image URL from the storyboard workflow. Will be passed to Seedance as image_urls[0] (@Image1).",
		),
	characterRefs: z.array(z.object({ name: z.string() })),
	// setting / description / lines tolerated and ignored
});

const characterImageRefSchema = z.object({
	name: z.string(),
	imageUrl: z.string(),
});

const videoResultSchema = z.object({
	sceneNumber: z.number(),
	durationSeconds: z.number(),
	prompt: z.string(),
	storyboardImageUrl: z.string(),
	characterRefs: z.array(z.object({ name: z.string(), imageUrl: z.string() })),
	prevVideoUrl: z.string().optional(),
	videoUrl: z.string(),
	localVideoPath: z.string(),
	promptPath: z.string(),
	metadataPath: z.string(),
	seed: z.number(),
});

type Scene = z.infer<typeof sceneInputSchema>;
type CharacterImageRef = z.infer<typeof characterImageRefSchema>;
type VideoResult = z.infer<typeof videoResultSchema>;

const SEEDANCE_MIN_DURATION = 4;
const SEEDANCE_MAX_DURATION = 15;
const SEEDANCE_MAX_REF_IMAGES = 9;
const SEEDANCE_MAX_CHARACTER_REFS = 8;

function clampDuration(scene: Scene): SeedanceDuration {
	const raw = scene.durationSeconds;
	const rounded = Math.round(raw);
	if (rounded < SEEDANCE_MIN_DURATION || rounded > SEEDANCE_MAX_DURATION) {
		const clamped = Math.max(
			SEEDANCE_MIN_DURATION,
			Math.min(SEEDANCE_MAX_DURATION, rounded),
		);
		console.warn(
			`[sceneVideosV2] scene ${scene.sceneNumber} durationSeconds=${raw} outside Seedance [4, 15] range; clamped to ${clamped}.`,
		);
		return String(clamped) as SeedanceDuration;
	}
	return String(rounded) as SeedanceDuration;
}

function resolveCharacterRefs(
	scene: Scene,
	characterImages: CharacterImageRef[],
): { name: string; imageUrl: string }[] {
	if (scene.characterRefs.length > SEEDANCE_MAX_CHARACTER_REFS) {
		throw new Error(
			`Scene ${scene.sceneNumber} has ${scene.characterRefs.length} > ${SEEDANCE_MAX_CHARACTER_REFS} characterRefs; Seedance-2.0 caps image_urls at ${SEEDANCE_MAX_REF_IMAGES} and @Image1 is reserved for the storyboard, leaving ${SEEDANCE_MAX_CHARACTER_REFS} slots for character refs.`,
		);
	}
	const nameToUrl = new Map(characterImages.map((c) => [c.name, c.imageUrl]));
	const resolved: { name: string; imageUrl: string }[] = [];
	for (const ref of scene.characterRefs) {
		const url = nameToUrl.get(ref.name);
		if (!url) {
			throw new Error(
				`Scene ${scene.sceneNumber} references character "${ref.name}" but no entry in characterImages. Run character-images workflow first or supply the matching imageUrl.`,
			);
		}
		resolved.push({ name: ref.name, imageUrl: url });
	}
	return resolved;
}

function extractEndingState(prevVideoPrompt: string): string {
	const trimmed = prevVideoPrompt.trim();
	// Prefer the final [Timeline] block; fall back to the whole prompt.
	const timelineIdx = trimmed.lastIndexOf("[Timeline]");
	const region = timelineIdx >= 0 ? trimmed.slice(timelineIdx) : trimmed;
	// Keep only visual prose: drop the header, time-code tokens, and
	// inline dialogue lines (Name: "spoken line"). A "final frame" is a
	// silent still, so quoted dialogue must never carry forward.
	const visual = region
		.split("\n")
		.map((l) => l.trim())
		.filter((l) => l !== "" && l !== "[Timeline]")
		.filter((l) => !/^\[\d{2}:\d{2}-\d{2}:\d{2}\]$/.test(l))
		.filter((l) => !/^[^:]{1,60}:\s*["“]/.test(l))
		.join(" ")
		.replace(/\s+/g, " ")
		.trim();
	const source = visual.length > 0 ? visual : trimmed;
	const max = 400;
	const tail = source.length <= max ? source : source.slice(-max);
	const sentenceStart = tail.search(/(?<=[.!?])\s+\S/);
	return (sentenceStart > 0 ? tail.slice(sentenceStart).trim() : tail).trim();
}

function buildFinalPrompt(scene: Scene, prevScene: Scene | undefined): string {
	if (!prevScene) return scene.videoPrompt;
	const endingState = extractEndingState(prevScene.videoPrompt);
	const continuityBody = [
		"@Video1 is the immediately preceding scene from this episode.",
		`Its final frame is a SILENT freeze-frame; the only thing carried over is this visual state: ${endingState}`,
		"Open this shot from that exact final-frame state (same framing, lighting, color palette, wardrobe, character positions).",
		"Do NOT replay, reproduce, or speak any dialogue, narration, or audio from the previous scene — those lines were already spoken. Any spoken lines in THIS shot come only from the [Timeline] above.",
		"Then, over roughly the first 1 second, smoothly bridge into the new scene described below. DO NOT hard-cut. Use whatever feels natural: a continuous camera move (pan / whip / dolly / zoom), an in-world action (character turns, walks, door opens, gaze shift), or a brief organic morph of the environment. The transition must be motion-driven and unbroken.",
		"After that ~1s bridge, perform the scene below as written.",
	].join(" ");
	return `${scene.videoPrompt}\n\n[Continuity & Transition]\n${continuityBody}`;
}

function estimateCostUsd(
	resolution: "480p" | "720p" | "1080p",
	durationStr: SeedanceDuration,
	hasVideoInput: boolean,
): number {
	const seconds =
		durationStr === "auto" ? 10 : Number.parseInt(durationStr, 10);
	// Seedance pricing reference: 720p = $0.3024/s; with video inputs the
	// multiplier is 0.6. 480p / 1080p multipliers aren't published per-se;
	// we treat 720p as the baseline and label this estimate as approximate.
	const baseRate = 0.3024;
	const videoInputMultiplier = hasVideoInput ? 0.6 : 1;
	return seconds * baseRate * videoInputMultiplier;
}

export const sceneVideosV2Workflow = createWorkflowChain({
	id: "scene-videos-v2",
	name: "Scene Videos Workflow V2",
	purpose:
		"Render each scene of an episode to mp4 via fal.ai ByteDance Seedance-2.0 reference-to-video, sequentially, chaining the previous scene's mp4 as a continuity reference. No human approval between scenes — generates all scenes and saves them to disk under generated/videos/episode-<N>/.",

	input: z.object({
		episodeNumber: z.number(),
		scenes: z.array(sceneInputSchema),
		characterImages: z.array(characterImageRefSchema),
		resolution: z.enum(["480p", "720p", "1080p"]).optional().default("480p"),
		aspectRatio: z
			.enum(["auto", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"])
			.optional()
			.default("16:9"),
		generateAudio: z.boolean().optional().default(true),
	}),
	result: z.object({
		episodeNumber: z.number(),
		videos: z.array(videoResultSchema),
	}),
}).andThen({
	id: "render-scenes-sequential",
	execute: async ({ data }) => {
		const {
			episodeNumber,
			scenes,
			characterImages,
			resolution,
			aspectRatio,
			generateAudio,
		} = data;
		const total = scenes.length;
		const videos: VideoResult[] = [];
		let prevVideoUrl: string | undefined;

		console.log(
			`[sceneVideosV2] starting episode ${episodeNumber}: ${total} scene(s), resolution=${resolution}, aspectRatio=${aspectRatio}`,
		);

		for (let i = 0; i < total; i++) {
			const scene = scenes[i];
			const resolvedRefs = resolveCharacterRefs(scene, characterImages);
			const imageUrls = [
				scene.storyboardImageUrl,
				...resolvedRefs.map((r) => r.imageUrl),
			];
			if (imageUrls.length > SEEDANCE_MAX_REF_IMAGES) {
				throw new Error(
					`Scene ${scene.sceneNumber} would send ${imageUrls.length} image_urls (1 storyboard + ${resolvedRefs.length} character refs) but Seedance-2.0 caps image_urls at ${SEEDANCE_MAX_REF_IMAGES}.`,
				);
			}
			const videoUrls = prevVideoUrl ? [prevVideoUrl] : [];
			const duration = clampDuration(scene);
			const finalPrompt = buildFinalPrompt(
				scene,
				i > 0 ? scenes[i - 1] : undefined,
			);

			const cost = estimateCostUsd(resolution, duration, videoUrls.length > 0);
			console.log(
				`[sceneVideosV2] scene ${i + 1}/${total} (sceneNumber=${scene.sceneNumber}) duration=${duration}s storyboard=yes charRefs=${resolvedRefs.length} chained=${videoUrls.length > 0} estCost≈$${cost.toFixed(2)}`,
			);
			console.log(
				`[sceneVideosV2] >>>>> final video prompt for scene ${scene.sceneNumber} (episode ${episodeNumber}) >>>>>\n${finalPrompt}\n[sceneVideosV2] <<<<< end final video prompt for scene ${scene.sceneNumber} <<<<<`,
			);

			const generated = await generateSceneVideoV2(
				finalPrompt,
				imageUrls,
				videoUrls,
				{
					duration,
					resolution,
					aspectRatio,
					generateAudio,
				},
			);

			const localVideoPath = await saveSceneVideo(
				generated.url,
				episodeNumber,
				scene.sceneNumber,
			);
			const promptPath = await saveSceneVideoPrompt(
				finalPrompt,
				episodeNumber,
				scene.sceneNumber,
			);
			const metadata = {
				episodeNumber,
				sceneNumber: scene.sceneNumber,
				durationSeconds: Number.parseInt(duration, 10),
				durationRequested: scene.durationSeconds,
				resolution,
				aspectRatio,
				generateAudio,
				seed: generated.seed,
				storyboardImageUrl: scene.storyboardImageUrl,
				characterRefs: resolvedRefs,
				prevVideoUrl: prevVideoUrl ?? null,
				videoUrl: generated.url,
				model:
					process.env.SCENE_VIDEO_V2_MODEL ??
					"bytedance/seedance-2.0/reference-to-video",
				estimatedCostUsd: Number.parseFloat(cost.toFixed(4)),
			};
			const metadataPath = await saveSceneVideoMetadata(
				metadata,
				episodeNumber,
				scene.sceneNumber,
			);

			console.log(
				`[sceneVideosV2] scene ${scene.sceneNumber} saved: ${localVideoPath} (seed=${generated.seed})`,
			);

			videos.push({
				sceneNumber: scene.sceneNumber,
				durationSeconds: Number.parseInt(duration, 10),
				prompt: finalPrompt,
				storyboardImageUrl: scene.storyboardImageUrl,
				characterRefs: resolvedRefs,
				prevVideoUrl,
				videoUrl: generated.url,
				localVideoPath,
				promptPath,
				metadataPath,
				seed: generated.seed,
			});

			prevVideoUrl = generated.url;
		}

		console.log(
			`[sceneVideosV2] episode ${episodeNumber} complete: ${videos.length} video(s) saved`,
		);
		return { episodeNumber, videos };
	},
});
