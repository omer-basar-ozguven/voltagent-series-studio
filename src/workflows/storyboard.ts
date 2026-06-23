import { createWorkflowChain } from "@voltagent/core";
import { z } from "zod";
import { storyboardPromptAgent } from "../agents/storyboardPrompt";
import { generateStoryboardImage } from "../services/falImage";
import { saveStoryboard, saveStoryboardPanels } from "../services/saveImage";

// ==============================================================================
// Storyboard Workflow
//
// For each scene of an episode, generate ONE composite storyboard image (a
// numbered NxM grid of photorealistic cinematic stills with caption strips
// under each panel) via fal.ai openai/gpt-image-2/edit, anchored on the
// supplied character reference sheets so every panel keeps cross-panel
// character continuity.
//
// The PANEL aspect ratio (not the composite's) is configurable via the
// `aspectRatio` workflow input (16:9 = landscape panels for horizontal videos,
// 9:16 = vertical panels for phone-format videos). The workflow deterministically
// resolves a grid (rows x cols) and an explicit composite {width, height} from
// (panelCount, aspectRatio); the storyboard agent is told the target
// orientation so each panel is framed accordingly.
//
// IMPORTANT FOR CALLERS: pass the SAME aspectRatio to the scene-videos
// workflow so Seedance renders the video at the same ratio as the storyboard
// panels. Mismatched ratios will cause crop or letterboxing on the final video.
//
// Per-scene human review supports approve or full revision with feedback.
// (Selective per-panel regeneration is not supported because the storyboard
// is one composite — re-render the whole image with feedback instead.)
// ==============================================================================

const lineSchema = z.object({
	timeCode: z.string(),
	characterName: z.string(),
	text: z.string(),
});

const sceneSchema = z
	.object({
		sceneNumber: z.number(),
		durationSeconds: z.number(),
		setting: z.string().optional(),
		description: z.string(),
		lines: z.array(lineSchema).optional().default([]),
	})
	.passthrough();

const characterImageRefSchema = z.object({
	name: z.string(),
	imageUrl: z.string(),
});

const panelPromptSchema = z.object({
	index: z.number(),
	timeCode: z.string(),
	caption: z.string(),
	panelImagePrompt: z.string(),
	referencedCharacterNames: z.array(z.string()),
});

const promptOutputSchema = z.object({
	// No zod .max() here so the JSON Schema we send to providers does NOT
	// include `maxItems` — some providers (e.g. Claude via Amazon Bedrock)
	// reject schemas that include it. The agent's system prompt enforces the
	// 9-panel hard cap textually; the workflow trims to 9 defensively below.
	// The final composePrompt sent to gpt-image-2/edit is authored
	// deterministically by the workflow (see buildComposePrompt), NOT by the
	// text AI — only panel content lives in this schema.
	panels: z.array(panelPromptSchema).min(1),
});

const panelResultSchema = panelPromptSchema.extend({
	referencedImageUrls: z.array(z.string()),
});

const storyboardResultSchema = z.object({
	sceneNumber: z.number(),
	panels: z.array(panelResultSchema),
	composePrompt: z.string(),
	referencedCharacterNames: z.array(z.string()),
	referencedImageUrls: z.array(z.string()),
	storyboardImageUrl: z.string(),
	storyboardLocalPath: z.string(),
	panelsJsonPath: z.string(),
});

const reviewResume = z.object({
	approved: z.boolean(),
	feedback: z.string().optional(),
});

type Scene = z.infer<typeof sceneSchema>;
type CharacterImageRef = z.infer<typeof characterImageRefSchema>;
type StoryboardResult = z.infer<typeof storyboardResultSchema>;
type PanelPrompt = z.infer<typeof panelPromptSchema>;
type CurrentDraft = {
	panels: PanelPrompt[];
	composePrompt: string;
	referencedCharacterNames: string[];
	referencedImageUrls: string[];
	storyboardImageUrl: string;
};

const IDX_KEY = "sbCurrentIndex";
const APPROVED_KEY = "sbApproved";
const CURRENT_KEY = "sbCurrentDraft";

const STORYBOARD_HARD_PANEL_CAP = 9;

// Per-panel base sizes. Both dimensions are multiples of 16 (required by
// fal's gpt-image-2/edit). Sized so the worst-case 3x3 composite (with
// header bar + outer margins + gutters + per-cell caption strip) still
// fits inside fal's [655_360, 8_294_400] total-pixel range and the
// 3840px max-edge cap.
const PANEL_BASE_16_9 = { width: 1024, height: 576 } as const;
const PANEL_BASE_9_16 = { width: 576, height: 1024 } as const;

// Composite layout chrome (in pixels). The workflow assembles the final
// image AI prompt deterministically using these constants — the text AI
// no longer authors any layout language.
const OUTER_MARGIN_PX = 60;
const GUTTER_PX = 40;
const CAPTION_STRIP_PX = 140; // per cell, rendered directly below the panel
const HEADER_BAR_PX = 80; // top of composite, "EPISODE N / SCENE NN"

// fal's gpt-image-2/edit requires each dimension to be a multiple of 16.
function roundUpTo16(n: number): number {
	return Math.ceil(n / 16) * 16;
}

type AspectRatio = "16:9" | "9:16";

type PanelLayout = {
	rows: number;
	cols: number;
	panelWidth: number;
	panelHeight: number;
	composite: { width: number; height: number };
	aspectRatio: AspectRatio;
};

/**
 * Deterministic (panelCount, aspectRatio) -> grid layout + explicit composite
 * pixel dimensions. The row/col grid is identical for both aspects (only the
 * per-panel base flips); this means a 6-panel 16:9 storyboard is 3 rows x 2
 * cols of landscape panels, and a 6-panel 9:16 storyboard is 2 rows x 3 cols
 * of vertical panels.
 *
 * Composite dimensions include the workflow's layout chrome (outer margins,
 * gutters, per-cell caption strips, header bar) and are rounded up to the
 * next multiple of 16 for fal's gpt-image-2/edit compatibility.
 */
function resolvePanelLayout(
	panelCount: number,
	aspectRatio: AspectRatio,
): PanelLayout {
	const n = Math.max(1, Math.min(STORYBOARD_HARD_PANEL_CAP, panelCount));
	let rows: number;
	let cols: number;
	if (aspectRatio === "16:9") {
		if (n === 1) [rows, cols] = [1, 1];
		else if (n === 2) [rows, cols] = [2, 1];
		else if (n === 3) [rows, cols] = [3, 1];
		else if (n === 4) [rows, cols] = [2, 2];
		else if (n <= 6) [rows, cols] = [3, 2];
		else [rows, cols] = [3, 3];
	} else {
		if (n === 1) [rows, cols] = [1, 1];
		else if (n === 2) [rows, cols] = [1, 2];
		else if (n === 3) [rows, cols] = [1, 3];
		else if (n === 4) [rows, cols] = [2, 2];
		else if (n <= 6) [rows, cols] = [2, 3];
		else [rows, cols] = [3, 3];
	}
	const base = aspectRatio === "16:9" ? PANEL_BASE_16_9 : PANEL_BASE_9_16;

	const rawWidth =
		2 * OUTER_MARGIN_PX + cols * base.width + (cols - 1) * GUTTER_PX;
	const rawHeight =
		2 * OUTER_MARGIN_PX +
		HEADER_BAR_PX +
		rows * (base.height + CAPTION_STRIP_PX) +
		(rows - 1) * GUTTER_PX;

	return {
		rows,
		cols,
		panelWidth: base.width,
		panelHeight: base.height,
		composite: { width: roundUpTo16(rawWidth), height: roundUpTo16(rawHeight) },
		aspectRatio,
	};
}

function describeOrientation(aspectRatio: AspectRatio): string {
	return aspectRatio === "16:9"
		? "landscape / wide composed (horizontal cinematic compositions; eye-line horizontals; locked or slow-dolly coverage of the room or setting; never handheld)"
		: "vertical / portrait composed (tall portrait hero compositions; head-and-shoulders, over-shoulder, vertical full-body; designed to read on a phone; framed on slow push-in or locked tripod, never handheld)";
}

function formatSceneBlock(scene: Scene): string {
	const sceneCore = {
		sceneNumber: scene.sceneNumber,
		durationSeconds: scene.durationSeconds,
		description: scene.description,
	};
	return [
		`Scene:\n${JSON.stringify(sceneCore, null, 2)}`,
		scene.setting ? `Setting:\n${scene.setting}` : "Setting:\n(none provided)",
		scene.lines && scene.lines.length > 0
			? `Dialogue (time-coded character lines for this scene):\n${scene.lines
					.map((l) => `[${l.timeCode}] ${l.characterName}: "${l.text}"`)
					.join("\n")}`
			: "Dialogue:\n(silent scene, no spoken lines)",
	].join("\n\n");
}

function resolveReferences(
	panels: PanelPrompt[],
	characterImages: CharacterImageRef[],
): { matchedNames: string[]; matchedUrls: string[] } {
	const nameToUrl = new Map(characterImages.map((c) => [c.name, c.imageUrl]));
	const matchedNames: string[] = [];
	const matchedUrls: string[] = [];
	for (const panel of panels) {
		for (const name of panel.referencedCharacterNames) {
			const url = nameToUrl.get(name);
			if (url && !matchedNames.includes(name)) {
				matchedNames.push(name);
				matchedUrls.push(url);
			}
		}
	}
	if (matchedUrls.length === 0) {
		return {
			matchedNames: characterImages.map((c) => c.name),
			matchedUrls: characterImages.map((c) => c.imageUrl),
		};
	}
	return { matchedNames, matchedUrls };
}

/**
 * Deterministically build the final image-AI prompt sent to gpt-image-2/edit.
 *
 * The text AI (storyboardPromptAgent) only emits panel CONTENT — this
 * function bakes that content into a single english prompt that hard-codes
 * exact composite/panel pixel dimensions, header bar, gutters, per-cell
 * caption strip typography, character continuity, and hard prohibitions.
 *
 * Keeping layout out of the text AI's hands is what guarantees the image
 * AI actually renders captions and the requested per-panel aspect ratio.
 */
function buildComposePrompt(args: {
	episodeNumber: number;
	sceneNumber: number;
	panels: PanelPrompt[];
	layout: PanelLayout;
	uniqueCharacterNames: string[];
}): string {
	const { episodeNumber, sceneNumber, panels, layout, uniqueCharacterNames } =
		args;
	const { rows, cols, panelWidth, panelHeight, composite, aspectRatio } =
		layout;

	const aspectLabel =
		aspectRatio === "16:9"
			? "landscape 16:9 (wider than tall)"
			: "vertical 9:16 (taller than wide)";
	const orientationHint =
		aspectRatio === "16:9"
			? "render each panel image as a landscape, horizontally-composed photo"
			: "render each panel image as a vertical, portrait-oriented photo";

	const paddedScene = String(sceneNumber).padStart(2, "0");
	const totalCells = rows * cols;
	const captionLeftPadPx = Math.round(OUTER_MARGIN_PX / 2);

	const panelLines = panels.map((panel, i) => {
		const row = Math.floor(i / cols) + 1;
		const col = (i % cols) + 1;
		const idx = String(panel.index).padStart(2, "0");
		const escapedCaption = panel.caption.replace(/"/g, '\\"');
		const desc = panel.panelImagePrompt.trim();
		const descEndsWithPunctuation = /[.!?]$/.test(desc);
		return `- Panel ${idx} at row ${row}, column ${col}: ${desc}${descEndsWithPunctuation ? "" : "."} The caption strip directly below panel ${idx} reads exactly: "${escapedCaption}".`;
	});

	const blankCellPositions: string[] = [];
	for (let i = panels.length; i < totalCells; i++) {
		const row = Math.floor(i / cols) + 1;
		const col = (i % cols) + 1;
		blankCellPositions.push(`row ${row}, column ${col}`);
	}
	const blankLine =
		blankCellPositions.length > 0
			? `\n- The remaining cell(s) at ${blankCellPositions.join("; ")} are left blank: render only the plain off-white #FAF5EB background in that area, with no panel image and no caption strip.`
			: "";

	const continuityLine =
		uniqueCharacterNames.length > 0
			? uniqueCharacterNames
					.map(
						(n) =>
							`${n}: same appearance, wardrobe and proportions as the provided reference image of ${n}, consistent across every panel they appear in.`,
					)
					.join(" ")
			: "If any people appear in the panels, they must match the supplied character reference images; do not invent new characters.";

	const layoutParagraph = `Render a single PNG image at exactly ${composite.width} x ${composite.height} pixels. Fill the entire image with a warm off-white background, color #FAF5EB. At the very top render a horizontal header strip ${HEADER_BAR_PX} pixels tall, spanning the full image width, with the small left-aligned text "EPISODE ${episodeNumber} / SCENE ${paddedScene}" in clean 28pt sans-serif (Inter or Helvetica), color #555555, vertically centered, with ${OUTER_MARGIN_PX} pixel left padding; no logo and no icons. Below the header strip, lay out a ${rows}-row by ${cols}-column grid of panel cells. Each panel cell consists of: (a) a ${panelWidth} x ${panelHeight} pixel photorealistic, live-action cinematic image panel rendered in the HBO / Netflix prestige-drama idiom (shot on large-format / anamorphic cinema lenses, shallow depth of field with natural bokeh, naturalistic motivated lighting, physically accurate skin and material texture, refined filmic color grade, subtle film grain; never handheld, never illustration, never cel-shading or comic-book or cartoon rendering — photoreal only) — each panel is ${aspectLabel}, so ${orientationHint}; and (b) directly below the panel, in the same cell, a ${panelWidth} x ${CAPTION_STRIP_PX} pixel caption strip rendered on the same warm off-white #FAF5EB background. Use exactly ${GUTTER_PX}px gutters between cells, both horizontally and vertically. The grid sits inside outer margins of ${OUTER_MARGIN_PX}px on the left, right, and bottom of the image. In each panel image, in its top-left corner, render the panel's two-digit index ("01", "02", "03", ...) in 36pt white sans-serif with a subtle dark drop shadow, inset 24px from the panel image's top-left corner. In each caption strip render the caption text verbatim in 32pt clean sans-serif (Inter or Helvetica), color #333333, left-aligned with ${captionLeftPadPx}px left padding, vertically centered, single line; if the caption is too long to fit on one line at 32pt, wrap to a second line at 28pt with 6px line spacing. Inside the panel images themselves render no text whatsoever — no speech bubbles, no subtitles, no captions, no time codes, no sound-effect onomatopoeia (POW/BAM/etc.), no comic panel borders, no UI graphics. Do not render any logos, watermarks, decorative arrows, loop indicators, or extra frame counters anywhere on the composite. Every person depicted in any panel must match one of the supplied character reference images by name; do not invent new characters. Cross-panel continuity is mandatory: every panel in this storyboard shares the same scene's location, lighting, and wardrobe, all rendered in a consistent photorealistic prestige-cinematic style.`;

	return [
		layoutParagraph,
		"",
		"PANEL CONTENT (in chronological grid order, left-to-right, top-to-bottom):",
		panelLines.join("\n") + blankLine,
		"",
		`CHARACTER CONTINUITY: ${continuityLine}`,
	].join("\n");
}

export const storyboardWorkflow = createWorkflowChain({
	id: "storyboard",
	name: "Storyboard Workflow",
	purpose:
		"For each scene of an episode, generate ONE composite storyboard image (numbered NxM grid of photorealistic cinematic stills with caption strips below each panel) via fal.ai openai/gpt-image-2/edit, anchored on character reference sheets. The PANEL aspect ratio (16:9 or 9:16) is controlled by the workflow's `aspectRatio` input and must match the aspectRatio passed downstream to the scene-videos workflow; otherwise Seedance will crop or letterbox the storyboard reference. Per-scene human review supports approve or full revision with feedback.",

	input: z.object({
		episodeNumber: z.number(),
		scenes: z.array(sceneSchema),
		characterImages: z.array(characterImageRefSchema),
		aspectRatio: z
			.enum(["16:9", "9:16"])
			.optional()
			.default("16:9")
			.describe(
				"Aspect ratio of the INNER panels (not the composite storyboard image). 16:9 = landscape panels for horizontal videos; 9:16 = vertical panels for phone/short-form videos. MUST match the aspectRatio passed to the scene-videos workflow downstream.",
			),
	}),
	result: z.object({
		episodeNumber: z.number(),
		storyboards: z.array(storyboardResultSchema),
	}),
}).andThen({
	id: "storyboard-per-scene",
	resumeSchema: reviewResume,
	execute: async ({
		data,
		suspend,
		resumeData,
		workflowState,
		setWorkflowState,
	}) => {
		const { episodeNumber, scenes, characterImages, aspectRatio } = data;
		const total = scenes.length;

		let idx = (workflowState[IDX_KEY] as number | undefined) ?? 0;
		let approved =
			(workflowState[APPROVED_KEY] as StoryboardResult[] | undefined) ?? [];
		let currentDraft = workflowState[CURRENT_KEY] as CurrentDraft | undefined;

		if (resumeData?.approved && currentDraft) {
			const scene = scenes[idx];

			const storyboardLocalPath = await saveStoryboard(
				currentDraft.storyboardImageUrl,
				episodeNumber,
				scene.sceneNumber,
			);

			const approvedLayout = resolvePanelLayout(
				currentDraft.panels.length,
				aspectRatio,
			);
			const panelsJsonPath = await saveStoryboardPanels(
				{
					episodeNumber,
					sceneNumber: scene.sceneNumber,
					aspectRatio,
					layout: approvedLayout,
					panels: currentDraft.panels,
					composePrompt: currentDraft.composePrompt,
					referencedCharacterNames: currentDraft.referencedCharacterNames,
					referencedImageUrls: currentDraft.referencedImageUrls,
					storyboardImageUrl: currentDraft.storyboardImageUrl,
				},
				episodeNumber,
				scene.sceneNumber,
			);

			const savedPanels = currentDraft.panels.map((p) => ({
				...p,
				referencedImageUrls: p.referencedCharacterNames
					.map((name) => characterImages.find((c) => c.name === name)?.imageUrl)
					.filter((u): u is string => typeof u === "string"),
			}));

			approved = [
				...approved,
				{
					sceneNumber: scene.sceneNumber,
					panels: savedPanels,
					composePrompt: currentDraft.composePrompt,
					referencedCharacterNames: currentDraft.referencedCharacterNames,
					referencedImageUrls: currentDraft.referencedImageUrls,
					storyboardImageUrl: currentDraft.storyboardImageUrl,
					storyboardLocalPath,
					panelsJsonPath,
				},
			];
			idx = idx + 1;
			currentDraft = undefined;

			if (idx >= total) {
				setWorkflowState((prev) => ({
					...prev,
					[IDX_KEY]: idx,
					[APPROVED_KEY]: approved,
					[CURRENT_KEY]: undefined,
				}));
				return { episodeNumber, storyboards: approved };
			}
		}

		const targetScene: Scene = scenes[idx];

		const availableCharactersBlock = characterImages
			.map((c) => `- ${c.name}`)
			.join("\n");

		const mode: "initial" | "full" = !currentDraft ? "initial" : "full";

		const orientationDescription = describeOrientation(aspectRatio);
		const aspectRatioBlock = `Aspect ratio: ${aspectRatio}
Panel orientation: ${orientationDescription}
Every "panelImagePrompt" MUST be authored for this per-panel orientation (camera framing, composition, subject placement). The workflow handles grid layout, composite dimensions, captions and header rendering — you only emit panel content.`;

		let llmInput: string;
		if (mode === "initial") {
			llmInput = `Plan the panel content for ONE composite storyboard image for the following scene.

Episode number: ${episodeNumber}
${formatSceneBlock(targetScene)}

${aspectRatioBlock}

Available characters (use exact names in referencedCharacterNames; do NOT invent names not on this list):
${availableCharactersBlock}

Mode: INITIAL.
- Emit one entry in "panels" per time-coded segment present in the scene description, in chronological order, indices starting at 1. Soft target 4-6, hard cap ${STORYBOARD_HARD_PANEL_CAP}.

Return JSON only: { "panels": [{ "index", "timeCode", "caption", "panelImagePrompt", "referencedCharacterNames" }] }.`;
		} else {
			const draft = currentDraft;
			if (!draft) {
				throw new Error(
					"[storyboard] invariant violation: full-revision mode requires an existing draft in workflow state.",
				);
			}
			llmInput = `Revise the panel content for this scene's storyboard based on user feedback.

Episode number: ${episodeNumber}
${formatSceneBlock(targetScene)}

${aspectRatioBlock}

Available characters (use exact names in referencedCharacterNames; do NOT invent names not on this list):
${availableCharactersBlock}

Previous panels (image prompts only; the previous storyboard image URL is for context, you cannot see it):
${JSON.stringify(
	draft.panels.map((p) => ({
		index: p.index,
		timeCode: p.timeCode,
		caption: p.caption,
		panelImagePrompt: p.panelImagePrompt,
		referencedCharacterNames: p.referencedCharacterNames,
	})),
	null,
	2,
)}

Previous storyboard image URL (for context only):
${draft.storyboardImageUrl}

User feedback (authoritative):
${resumeData?.feedback ?? "(no specific feedback - regenerate the same plan with minor refinements)"}

Mode: FULL REVISION.
- Re-emit ALL panels (same chronological order; indices starting at 1) with the feedback folded in. Maintain the ${aspectRatio} per-panel framing.

Return JSON only: { "panels": [...] }.`;
		}

		const promptResult = await storyboardPromptAgent.generateObject(
			llmInput,
			promptOutputSchema,
		);
		const rawPanels = promptResult.object.panels;
		if (rawPanels.length > STORYBOARD_HARD_PANEL_CAP) {
			console.warn(
				`[storyboard] LLM returned ${rawPanels.length} panels for scene ${targetScene.sceneNumber}; trimming to hard cap of ${STORYBOARD_HARD_PANEL_CAP}.`,
			);
		}
		const panels =
			rawPanels.length > STORYBOARD_HARD_PANEL_CAP
				? rawPanels.slice(0, STORYBOARD_HARD_PANEL_CAP)
				: rawPanels;

		const { matchedNames, matchedUrls } = resolveReferences(
			panels,
			characterImages,
		);

		const layout = resolvePanelLayout(panels.length, aspectRatio);
		const composePrompt = buildComposePrompt({
			episodeNumber,
			sceneNumber: targetScene.sceneNumber,
			panels,
			layout,
			uniqueCharacterNames: matchedNames,
		});
		const generated = await generateStoryboardImage(
			composePrompt,
			matchedUrls,
			{
				imageSize: layout.composite,
			},
		);

		console.log("[storyboard] image generated", {
			episode: episodeNumber,
			scene: targetScene.sceneNumber,
			panelCount: panels.length,
			refCount: matchedUrls.length,
			aspectRatio,
			grid: `${layout.rows}x${layout.cols}`,
			composite: `${layout.composite.width}x${layout.composite.height}`,
			url: generated.url,
		});

		const newDraft: CurrentDraft = {
			panels,
			composePrompt,
			referencedCharacterNames: matchedNames,
			referencedImageUrls: matchedUrls,
			storyboardImageUrl: generated.url,
		};

		setWorkflowState((prev) => ({
			...prev,
			[IDX_KEY]: idx,
			[APPROVED_KEY]: approved,
			[CURRENT_KEY]: newDraft,
		}));

		await suspend(
			`Scene ${idx + 1}/${total} - review storyboard (${panels.length} panels, ${aspectRatio})`,
			{
				phase: "storyboard",
				episodeNumber,
				sceneIndex: idx,
				totalScenes: total,
				remaining: total - idx - 1,
				scene: targetScene,
				aspectRatio,
				layout,
				panels,
				composePrompt,
				referencedCharacterNames: matchedNames,
				storyboardImageUrl: generated.url,
				instructions: `Resume with { approved: true } to save the storyboard composite + panels.json sidecar and continue. Resume with { approved: false, feedback: '...' } to regenerate the storyboard for this scene with the feedback folded in. IMPORTANT: pass aspectRatio="${aspectRatio}" to the scene-videos workflow downstream so Seedance renders at the same ratio as these panels.`,
			},
		);

		return data;
	},
});
