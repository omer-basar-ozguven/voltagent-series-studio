import { createWorkflowChain } from "@voltagent/core";
import { z } from "zod";
import { characterImagePromptAgent } from "../agents/characterImagePrompt";
import { generateCharacterImage } from "../services/falImage";
import { saveImageToDisk, slugify } from "../services/saveImage";

const characterSchema = z.object({
	name: z.string(),
	age: z.union([z.number(), z.string()]),
	height: z.string(),
	build: z.string(),
	appearance: z.string(),
	voice: z.string(),
	speechType: z.string(),
	wardrobe: z.string(),
	role: z.string(),
	characterArc: z.string(),
	mannerisms: z.string(),
	signatureItems: z.string(),
	colorPalette: z.string(),
	affiliation: z.string(),
});

const characterImageResultSchema = z.object({
	name: z.string(),
	slug: z.string(),
	prompt: z.string(),
	imageUrl: z.string(),
	localPath: z.string(),
});

const reviewResume = z.object({
	approved: z.boolean(),
	feedback: z.string().optional(),
});

const promptOutputSchema = z.object({
	prompt: z
		.string()
		.describe(
			"A single dense English paragraph optimized for openai/gpt-image-2, describing a multi-panel photorealistic character design sheet (header + front/side/back turnaround + gear close-ups + expression sheet + palette + overview block on light-gray grid-paper).",
		),
});

type Character = z.infer<typeof characterSchema>;
type CharacterImageResult = z.infer<typeof characterImageResultSchema>;
type CurrentDraft = { prompt: string; imageUrl: string };

const IDX_KEY = "imgCurrentIndex";
const APPROVED_KEY = "imgApproved";
const CURRENT_KEY = "imgCurrentDraft";

export const characterImagesWorkflow = createWorkflowChain({
	id: "character-images",
	name: "Character Images Workflow",
	purpose:
		"Generate one photorealistic multi-panel character design sheet per character (front/side/back turnaround + signature gear close-ups + expression sheet + height chart + color palette, on light-gray grid-paper) via fal.ai, with human approval/feedback between each character. Only approved images are saved to disk.",

	input: z.object({
		characters: z.array(characterSchema),
	}),
	result: z.object({
		characterImages: z.array(characterImageResultSchema),
	}),
}).andThen({
	id: "images-per-character",
	resumeSchema: reviewResume,
	execute: async ({
		data,
		suspend,
		resumeData,
		workflowState,
		setWorkflowState,
	}) => {
		const { characters } = data;
		const total = characters.length;

		let idx = (workflowState[IDX_KEY] as number | undefined) ?? 0;
		let approved =
			(workflowState[APPROVED_KEY] as CharacterImageResult[] | undefined) ?? [];
		let currentDraft = workflowState[CURRENT_KEY] as CurrentDraft | undefined;

		if (resumeData?.approved && currentDraft) {
			const character = characters[idx];
			const slug = slugify(character.name) || `character-${idx + 1}`;
			const localPath = await saveImageToDisk(
				currentDraft.imageUrl,
				`${slug}.png`,
			);

			approved = [
				...approved,
				{
					name: character.name,
					slug,
					prompt: currentDraft.prompt,
					imageUrl: currentDraft.imageUrl,
					localPath,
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
				return { characterImages: approved };
			}
		}

		const targetCharacter: Character = characters[idx];

		const llmInput = !currentDraft
			? `Generate the image prompt for the following character JSON.

Character JSON:
${JSON.stringify(targetCharacter, null, 2)}

Return JSON: { "prompt": "<single english paragraph>" }.`
			: `Revise the previous image prompt based on user feedback.

Character JSON:
${JSON.stringify(targetCharacter, null, 2)}

Previous prompt:
${currentDraft.prompt}

Previous generated image URL (for your reference; you cannot see it):
${currentDraft.imageUrl}

User feedback (authoritative):
${resumeData?.feedback ?? "(no specific feedback - regenerate the same prompt with minor refinements)"}

Fold the feedback into the previous prompt with minimal edits. Keep the multi-panel design-doc structure (header strip + central front/side/back turnaround + gear close-up panels + expression sheet + height chart + color palette + overview block on a light-gray grid-paper background, photorealistic prestige-cinematic idiom inside every panel). Return JSON: { "prompt": "<single english paragraph>" }.`;

		const promptResult = await characterImagePromptAgent.generateObject(
			llmInput,
			promptOutputSchema,
		);
		const finalPrompt = promptResult.object.prompt;

		const generated = await generateCharacterImage(finalPrompt);
		console.log("[characterImages] image generated", { url: generated.url });

		const newDraft: CurrentDraft = {
			prompt: finalPrompt,
			imageUrl: generated.url,
		};

		setWorkflowState((prev) => ({
			...prev,
			[IDX_KEY]: idx,
			[APPROVED_KEY]: approved,
			[CURRENT_KEY]: newDraft,
		}));

		await suspend(`Character ${idx + 1}/${total} - review image`, {
			phase: "characterImage",
			characterIndex: idx,
			totalCharacters: total,
			remaining: total - idx - 1,
			character: targetCharacter,
			prompt: finalPrompt,
			imageUrl: generated.url,
			instructions:
				"Resume with { approved: true } to save this image and move to the next character, or { approved: false, feedback: '...' } to revise this character.",
		});

		return data;
	},
});
