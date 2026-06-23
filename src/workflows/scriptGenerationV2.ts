import { createWorkflowChain } from "@voltagent/core";
import { z } from "zod";
import { sceneWriterAgentV2 } from "../agents/sceneWriterV2";
import { scriptWriterAgentV2 } from "../agents/scriptWriterV2";

const episodeSchema = z.object({
	seriesPremise: z
		.string()
		.describe(
			"200-300 word concrete premise for the whole series. Names the world, central conflict, the principal cast inline by name, and the season-long arc. No vague 'tensions rise' filler.",
		),
	principalCast: z
		.array(
			z.object({
				name: z.string(),
				role: z
					.string()
					.describe(
						"One-sentence role in the story (e.g. 'reluctant ranger drafted into the family blood-debt').",
					),
				archetype: z
					.string()
					.describe(
						"Short label such as 'protagonist', 'antagonist', 'mentor', 'foil', 'love interest', 'comic relief', 'catalyst'.",
					),
			}),
		)
		.min(8)
		.max(12)
		.describe(
			"8-12 named principal cast members covering leads, antagonists, supporting cast, and recurring catalysts. Every name here MUST receive a full Phase 2 dossier.",
		),
	episodes: z.array(
		z.object({
			episodeNumber: z.number(),
			title: z.string(),
			summary: z
				.string()
				.describe(
					"Long episode summary, 200-300 words. Concrete, names cast members from principalCast inline.",
				),
			beats: z
				.array(z.string())
				.min(3)
				.max(6)
				.describe(
					"3-6 key story beats in chronological order for this episode.",
				),
			cliffhanger: z
				.string()
				.describe("How this episode ends and hooks into the next one."),
			themes: z
				.array(z.string())
				.min(1)
				.max(5)
				.describe("Thematic threads this episode explores."),
			keyCharacters: z
				.array(z.string())
				.min(2)
				.max(6)
				.describe(
					"2-6 names DRAWN VERBATIM from principalCast — the characters with screen time in this episode.",
				),
		}),
	),
});

const characterSchema = z.object({
	characters: z
		.array(
			z.object({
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
				signatureItems: z
					.string()
					.describe(
						"Short comma-list of 1-3 distinctive props / weapons / gear that visually define this character (e.g. 'long bone-handled hunting knife; deer-hide shoulder pouch; bear-claw necklace'). Used for the character sheet's gear close-up panels.",
					),
				colorPalette: z
					.string()
					.describe(
						"Brief description of this character's signature color story across wardrobe + skin/hair (3-5 colors with simple labels: 'forest green wool cloak, deer-hide brown trousers, off-white antler ivory accents, smoke-gray bear fur'). Used for the character sheet's palette swatch panel.",
					),
				affiliation: z
					.string()
					.describe(
						"Faction / family / clan / lone-wolf label that anchors the character in the world (e.g. 'Storm Family', 'Pine Hollow elders', 'rogue solo skinchanger', 'Hargrove clan'). Used as a 1-line tag on the character sheet header.",
					),
			}),
		)
		.min(8)
		.max(15)
		.describe(
			"8-15 character dossiers. MUST include a dossier for every name in Phase 1's principalCast (8-12 entries) and MAY add up to 3 extra dossiers for supporting characters that surface in episode beats / keyCharacters but were not in principalCast.",
		),
});

const singleEpisodeScenesSchema = z.object({
	episodeNumber: z.number(),
	scenes: z.array(
		z.object({
			sceneNumber: z.number(),
			durationSeconds: z
				.number()
				.describe(
					"Scene length in seconds. MUST be an integer between 10 and 15 inclusive.",
				),
			setting: z
				.string()
				.describe(
					"Dense 50-120 word block: exact location, time of day, weather, key props/architecture, dominant colors and ambient sound sources.",
				),
			description: z
				.string()
				.describe(
					"Long single paragraph (250-450 words) with time-coded mini-scenes (0-2s:, 2-5s:, ...) covering the full scene duration. Sensory, specific, photorealistic prestige-cinematic feel — naturalistic lighting, real material texture, filmic color grade, composed cinematic camera (dolly / crane / locked, never handheld).",
				),
			lines: z
				.array(
					z.object({
						timeCode: z.string().describe('Verbatim, e.g. "2-5s".'),
						characterName: z.string(),
						text: z.string(),
					}),
				)
				.describe(
					"Spoken character lines for this scene, each tagged with a time code from the description. Empty array if the scene is silent.",
				),
			characterRefs: z
				.array(
					z.object({
						name: z
							.string()
							.describe("Exact character name from Phase 2 dossier."),
					}),
				)
				.describe(
					"Characters appearing in this scene, in @ImageN order OFFSET BY ONE because @Image1 is reserved for the scene's storyboard composite image (characterRefs[0] = @Image2, characterRefs[1] = @Image3, ...). MAX 8 entries (Seedance-2.0 caps image_urls at 9 and @Image1 is the storyboard); emit only the 8 most prominent characters if more would otherwise appear. Empty array if the scene shows no people.",
				),
			videoPrompt: z
				.string()
				.describe(
					"ONE Seedance-2.0 reference-to-video prompt block. Single string of text formatted with EXACTLY these five bracketed top-level headers, in this exact order, each on its own line, body starts on the next line: [Subject], [Music / Audio], [Style], [Constraints], [Timeline]. NO preamble line and NO legend — the very first character of the string is the literal '[' of '[Subject]'. Under [Subject] the first body line is verbatim 'Use @Image1 as the <durationSeconds> second storyboard structure from shot' (durationSeconds is the scene's integer duration). Inside [Timeline], emit one block per time-coded segment: a zero-padded '[mm:ss-mm:ss]' line (e.g. '[00:00-00:02]'), then 1-3 sentences of action prose cross-referencing @Image1 panels in order, then any spoken lines for that segment as separate lines '<CharacterName>: \"<spoken line in English>\"'. Dialogue ONLY appears inline inside [Timeline] — NEVER in [Music / Audio] and NEVER as its own header. Entire string is in ENGLISH (Seedance reads English best); the videoPrompt body and all dialogue lines are written in English regardless of the input idea's language. @Image1 is always the scene's storyboard composite; @Image2..@Image(K+1) match characterRefs[0..K-1] in order; first mention of each character per section is anchored with '<Name> (@ImageN)'.",
				),
		}),
	),
});

const sceneSchema = z.object({
	sceneFlows: z.array(singleEpisodeScenesSchema),
});

const reviewResume = z.object({
	approved: z.boolean(),
	feedback: z.string().optional(),
});

type EpisodeDraft = z.infer<typeof episodeSchema>;
type CharacterDraft = z.infer<typeof characterSchema>;
type SceneFlow = z.infer<typeof singleEpisodeScenesSchema>;

const PHASE1_KEY = "phase1Draft";
const PHASE2_KEY = "phase2Draft";
const PHASE3_INDEX = "phase3CurrentIndex";
const PHASE3_APPROVED = "phase3ApprovedScenes";
const PHASE3_CURRENT = "phase3CurrentDraft";

export const scriptGenerationV2Workflow = createWorkflowChain({
	id: "script-generation-v2",
	name: "Script Generation Workflow V2",
	purpose:
		"3-phase script writing (episodes -> characters -> scene flow) with human approval between phases.",

	input: z.object({
		idea: z.string().describe("Free-form description of the show idea"),
		genre: z.string().describe("Genre/tone, e.g. 'tragic comedy', 'thriller'"),
		episodeCount: z.number().int().positive(),
		episodeDurationMinutes: z.number().positive(),
	}),
	result: z.object({
		seriesPremise: episodeSchema.shape.seriesPremise,
		principalCast: episodeSchema.shape.principalCast,
		episodes: episodeSchema.shape.episodes,
		characters: characterSchema.shape.characters,
		sceneFlows: sceneSchema.shape.sceneFlows,
	}),
})

	.andThen({
		id: "phase1-episodes",
		resumeSchema: reviewResume,
		execute: async ({
			data,
			suspend,
			resumeData,
			workflowState,
			setWorkflowState,
		}) => {
			const prevDraft = workflowState[PHASE1_KEY] as EpisodeDraft | undefined;

			if (resumeData?.approved && prevDraft) {
				return {
					...data,
					seriesPremise: prevDraft.seriesPremise,
					principalCast: prevDraft.principalCast,
					episodes: prevDraft.episodes,
				};
			}

			const prompt = !prevDraft
				? `PHASE 1 - Series premise + principal cast + episode summaries.
LANGUAGE (mandatory): write every string value in your JSON response in ENGLISH, regardless of the input idea's language. Field names stay as-is.

Genre: ${data.genre}
Idea: ${data.idea}
Total episodes: ${data.episodeCount}
Episode duration: ~${data.episodeDurationMinutes} minute(s) each.

Produce THREE top-level outputs in one JSON object:

1. seriesPremise (200-300 words): a concrete premise for the whole series. Establish the world, the central conflict, the season-long arc, and call out every member of the principalCast inline by name with what they want and what stands in their way. No vague "tensions rise" filler.

2. principalCast (8-12 entries): a named ensemble that together carries the show — leads, antagonists, supporting cast, recurring catalysts. Each entry: { name, role (one sentence), archetype (short label like 'protagonist', 'antagonist', 'mentor', 'foil', 'love interest', 'comic relief', 'catalyst') }. If the input idea reads small-cast, INVENT supporting characters that organically fit the world (rivals, mentors, family members, antagonists' lieutenants, faction leaders, neighbors with stakes, etc.) rather than padding the leads. Across the series every principalCast member must have meaningful screen time.

3. episodes (exactly ${data.episodeCount} numbered entries) — for EACH episode produce:
  - title
  - summary: a long, concrete summary (200-300 words). Name specific events, locations, and call out specific principalCast members and what they do. No vague filler.
  - beats: 3-6 key story beats in chronological order (each beat one short sentence).
  - cliffhanger: how this episode ends / hooks into the next.
  - themes: 1-5 thematic threads this episode explores.
  - keyCharacters: 2-6 names DRAWN VERBATIM from principalCast — the characters who actually appear in this episode. Across the season, every principalCast name should appear in at least one episode's keyCharacters.

Episodes must escalate the central conflict across the series and the final episode's cliffhanger should resolve the arc (or set up a season 2 if natural).`
				: `PHASE 1 revision.
LANGUAGE (mandatory): keep all string values in ENGLISH. The input idea / feedback may be in any language; the output is always in English.

Previous draft:
${JSON.stringify(prevDraft, null, 2)}

User feedback:
${resumeData?.feedback ?? "(no specific feedback - regenerate with same brief)"}

Revise the draft accordingly. Keep what the user did not object to — preserve seriesPremise + principalCast unless the feedback explicitly contradicts them. Keep the same { seriesPremise, principalCast: [{ name, role, archetype }], episodes: [{ episodeNumber, title, summary, beats, cliffhanger, themes, keyCharacters }] } shape. principalCast must remain 8-12 entries; every keyCharacters name must come verbatim from principalCast.`;

			const result = await scriptWriterAgentV2.generateObject(
				prompt,
				episodeSchema,
			);
			const draft = result.object;

			setWorkflowState((prev) => ({ ...prev, [PHASE1_KEY]: draft }));

			await suspend("Phase 1 - review episode summaries", {
				phase: 1,
				draft,
				instructions:
					"Resume with { approved: true } to lock the episodes and move to phase 2, or { approved: false, feedback: '...' } to revise.",
			});

			return data;
		},
	})

	.andThen({
		id: "phase2-characters",
		resumeSchema: reviewResume,
		execute: async ({
			data,
			suspend,
			resumeData,
			workflowState,
			setWorkflowState,
		}) => {
			const typedData = data as typeof data & {
				seriesPremise: EpisodeDraft["seriesPremise"];
				principalCast: EpisodeDraft["principalCast"];
				episodes: EpisodeDraft["episodes"];
			};
			const { seriesPremise, principalCast, episodes } = typedData;
			const prevDraft = workflowState[PHASE2_KEY] as CharacterDraft | undefined;

			if (resumeData?.approved && prevDraft) {
				return { ...data, characters: prevDraft.characters };
			}

			const prompt = !prevDraft
				? `PHASE 2 - Character dossiers.
LANGUAGE (mandatory): write every string value in your JSON response in ENGLISH, regardless of the input idea's language. Character/place names default to English-natural conventions; if the idea explicitly anchors a character to a non-English proper noun, keep that proper noun verbatim but render all surrounding prose in English. Field names stay as-is.

Genre: ${data.genre}
Idea: ${data.idea}

Series premise:
${seriesPremise}

Principal cast (REQUIRED COVERAGE — every name here MUST get a full dossier, exact name match):
${JSON.stringify(principalCast, null, 2)}

Approved episode summaries:
${JSON.stringify(episodes, null, 2)}

Produce 8-15 character dossiers. You MUST dossier every name in principalCast (use the exact name spelling from principalCast). You MAY add up to 3 extra dossiers for supporting characters that appear in the episode beats / keyCharacters but were not in principalCast — keep them on-arc and on-world. Do NOT pad with generic extras.

For each character include name, age, height, build, appearance, voice, speech style, wardrobe, role, character arc, notable mannerisms, signatureItems (1-3 distinctive props/weapons/gear that visually define them), colorPalette (3-5 signature colors with simple labels), and affiliation (faction / family / clan / lone-wolf label).`
				: `PHASE 2 revision.
LANGUAGE (mandatory): keep all string values in ENGLISH. The input idea / feedback may be in any language; the output is always in English.

Series premise (for grounding):
${seriesPremise}

Principal cast (REQUIRED COVERAGE — every name here must remain dossiered unless the user explicitly removes it):
${JSON.stringify(principalCast, null, 2)}

Previous draft:
${JSON.stringify(prevDraft, null, 2)}

User feedback:
${resumeData?.feedback ?? "(no specific feedback - regenerate with same brief)"}

Revise the character dossiers accordingly. Total dossiers must stay between 8 and 15. Keep coverage of every principalCast name unless the feedback explicitly removes one.`;

			const result = await scriptWriterAgentV2.generateObject(
				prompt,
				characterSchema,
			);
			const draft = result.object;

			setWorkflowState((prev) => ({ ...prev, [PHASE2_KEY]: draft }));

			await suspend("Phase 2 - review character dossiers", {
				phase: 2,
				draft,
				instructions:
					"Resume with { approved: true } to lock the characters and move to phase 3, or { approved: false, feedback: '...' } to revise.",
			});

			return data;
		},
	})

	.andThen({
		id: "phase3-scenes",
		resumeSchema: reviewResume,
		execute: async ({
			data,
			suspend,
			resumeData,
			workflowState,
			setWorkflowState,
		}) => {
			const typedData = data as typeof data & {
				seriesPremise: EpisodeDraft["seriesPremise"];
				principalCast: EpisodeDraft["principalCast"];
				episodes: EpisodeDraft["episodes"];
				characters: CharacterDraft["characters"];
			};
			const { seriesPremise, principalCast, episodes, characters } = typedData;
			const total = episodes.length;

			let idx = (workflowState[PHASE3_INDEX] as number | undefined) ?? 0;
			let approved =
				(workflowState[PHASE3_APPROVED] as SceneFlow[] | undefined) ?? [];
			let currentDraft = workflowState[PHASE3_CURRENT] as SceneFlow | undefined;

			if (resumeData?.approved && currentDraft) {
				approved = [...approved, currentDraft];
				idx = idx + 1;
				currentDraft = undefined;

				if (idx >= total) {
					setWorkflowState((prev) => ({
						...prev,
						[PHASE3_INDEX]: idx,
						[PHASE3_APPROVED]: approved,
						[PHASE3_CURRENT]: undefined,
					}));
					return {
						seriesPremise,
						principalCast,
						episodes,
						characters,
						sceneFlows: approved,
					};
				}
			}

			const targetEpisode = episodes[idx];
			const recap = approved.length
				? approved
						.map((a) => {
							const ep = episodes.find(
								(e) => e.episodeNumber === a.episodeNumber,
							);
							return `- Episode ${a.episodeNumber}${ep ? ` (${ep.title})` : ""}: ${ep?.summary ?? ""}`;
						})
						.join("\n")
				: "(none yet — this is the first episode)";

			const prompt = !currentDraft
				? `PHASE 3 - Scene-by-scene flow for ONE episode.
LANGUAGE (mandatory): write every string value (setting, description, lines[*].text, videoPrompt) in your JSON response in ENGLISH, regardless of the input idea's language. Proper nouns (character / place names anchored explicitly by the idea) stay verbatim; all surrounding prose and dialogue is English. Field names and time-code tokens (0-2s:, 2-5s:, ...) stay as-is.

Genre: ${data.genre}
Idea: ${data.idea}
Total episodes in series: ${total}.
Episode duration target: ~${data.episodeDurationMinutes} minute(s).

Series premise (world / season-long arc — keep every scene grounded in this):
${seriesPremise}

Approved characters (full dossier):
${JSON.stringify(characters, null, 2)}

Already-approved earlier episodes (recap for continuity):
${recap}

Target episode to write now (includes beats, cliffhanger and themes — honour them):
${JSON.stringify(targetEpisode, null, 2)}

Produce the scene-by-scene flow ONLY for the target episode above. Break it into scenes of 10 to 15 seconds each that together cover the full ${data.episodeDurationMinutes} minute(s).

For EACH scene produce ALL FIVE fields:
  - setting: a dense 50-120 word block (location, time of day, weather, props, ambient sound sources).
  - description: a long single paragraph of 250-450 words with time-coded mini-segments (0-2s:, 2-5s:, 5-8s:, 8-12s:, 12-15s:, etc.) covering the full duration with no gaps. Photorealistic prestige-cinematic feel in the HBO / Netflix idiom — naturalistic lighting, real material texture, filmic color grade, composed cinematic camera (dolly / crane / locked, never handheld). Every mini-segment must touch at least 3 of: composed camera framing + move (dolly / crane / measured pan / Dutch angle / locked), lighting + naturalistic light and soft shadow, environment sound, wardrobe/props, character action, facial expression/body language, physical reactions (lens flare and bokeh accents, film-grain texture, realistic motion blur, fabric movement). The first scene a character appears in must include their full physical description cinematically.
  - lines: time-coded character dialogue array (or [] if silent). Each line: { timeCode (verbatim from description), characterName (exact name from Phase 2), text (spoken line in English, not paraphrase). }
  - characterRefs: ordered list [{ name }] of every character appearing in THIS scene, in @ImageN order OFFSET BY ONE because @Image1 is reserved for the scene's storyboard composite image. characterRefs[0] is @Image2, characterRefs[1] is @Image3, etc. The mapping is local to each scene (scene 1's @Image2 is independent of scene 2's @Image2). Use exact character names from the Phase 2 dossier. MAX 8 entries (Seedance-2.0 caps image_urls at 9 and @Image1 is the storyboard); if more than 8 characters legitimately appear, keep the most prominent 8. Empty array [] if the scene shows no people.
  - videoPrompt: ONE Seedance-2.0 reference-to-video prompt block, formatted in the new 5-header template defined in your system prompt. The string MUST start at the literal "[" of "[Subject]" — NO preamble, NO legend line. The five top-level bracketed headers appear in this exact order, each on its own line, body on the next line, separated by blank lines: [Subject], [Music / Audio], [Style], [Constraints], [Timeline]. Under [Subject] the first body line is verbatim "Use @Image1 as the <durationSeconds> second storyboard structure from shot". Inside [Timeline], emit one block per time-coded segment using zero-padded mm:ss tokens (e.g. "[00:00-00:02]", "[00:02-00:05]"); each block is the time-code line, then 1-3 sentences of action prose explicitly cross-referencing @Image1 panels in order ("Open on the framing in @Image1 panel 01 ... by [00:02-00:05] cut to the action in @Image1 panel 02 ..."), then any spoken lines for that segment as separate lines '<CharacterName>: "<spoken line in English>"'. Dialogue ONLY appears inline inside [Timeline] — never in [Music / Audio] and never as its own header. Entire prompt body and all dialogue are in ENGLISH. Anchor each character's first mention per section with their proper name + "(@ImageN)" so Seedance grounds their appearance. @ImageN tokens NEVER refer to props, locations, or anything other than the storyboard (@Image1) and character refs (@Image2+). DO NOT emit a "[Continuity & Transition]" block yourself — the downstream sceneVideos workflow appends one deterministically for scenes 2+ and will produce a duplicate if you also write one.

SEEDANCE CONTRACT (recap):
- The downstream Seedance-2.0 reference-to-video call will receive image_urls = [storyboardImage, characterRefs[0].imageUrl, characterRefs[1].imageUrl, ...] in that exact order.
- Therefore @Image1 = storyboard composite for this scene; @Image2..@Image(K+1) align 1:1 with characterRefs[0..K-1].
- Per-scene mapping; do NOT reuse @ImageN slots across scenes. The storyboard for each scene is rendered separately by the dedicated storyboard workflow that runs between Phase 3 and scene-videos-v2.

Maintain continuity with the recap above (locations, wardrobe, ongoing arcs).

Return JSON: { episodeNumber: ${targetEpisode.episodeNumber}, scenes: [{ sceneNumber, durationSeconds, setting, description, lines, characterRefs, videoPrompt }] }.`
				: `PHASE 3 revision for episode ${targetEpisode.episodeNumber}.
LANGUAGE (mandatory): keep all string values (setting, description, lines[*].text, videoPrompt) in ENGLISH. The input idea / feedback may be in any language; the output is always in English.

Previous draft for this episode:
${JSON.stringify(currentDraft, null, 2)}

User feedback:
${resumeData?.feedback ?? "(no specific feedback - regenerate with same brief)"}

Revise the scene flow for this single episode accordingly. Keep the same { episodeNumber, scenes: [{ sceneNumber, durationSeconds, setting, description, lines, characterRefs, videoPrompt }] } shape — do NOT drop characterRefs or videoPrompt. Keep every detail the user did not object to. If you change which characters appear in a scene, update both characterRefs AND the @ImageN tokens inside that scene's videoPrompt to stay aligned (@Image1 stays the storyboard; @Image2..@Image(K+1) follow characterRefs[0..K-1] in order). Hard cap: characterRefs.length <= 8. Keep videoPrompt in the new 5-header template (no preamble, no legend; exactly [Subject], [Music / Audio], [Style], [Constraints], [Timeline] in that order, dialogue inline inside [Timeline] blocks tagged "[mm:ss-mm:ss]"); do NOT emit a "[Continuity & Transition]" block — the downstream sceneVideos workflow appends one for scenes 2+.`;

			let result: Awaited<ReturnType<typeof sceneWriterAgentV2.generateObject>>;
			try {
				result = await sceneWriterAgentV2.generateObject(
					prompt,
					singleEpisodeScenesSchema,
					{
						maxOutputTokens: 32000,
					},
				);
			} catch (err) {
				const e = err as {
					name?: string;
					message?: string;
					text?: string;
					finishReason?: string;
					usage?: unknown;
					cause?: unknown;
				};
				if (e?.name === "AI_NoObjectGeneratedError") {
					const text = typeof e.text === "string" ? e.text : "";
					console.error(
						`[scriptGenerationV2] Phase 3 generation failed for episode ${targetEpisode.episodeNumber}`,
						{
							finishReason: e.finishReason ?? "(unknown)",
							usage: e.usage ?? "(unknown)",
							textLength: text.length,
							textHead: text.slice(0, 500),
							textTail: text.slice(-500),
							cause: e.cause instanceof Error ? e.cause.message : e.cause,
						},
					);
				}
				throw err;
			}
			if (result.finishReason !== "stop") {
				console.warn(
					`[scriptGenerationV2] Phase 3 episode ${targetEpisode.episodeNumber} finished with finishReason=${result.finishReason} (expected "stop"); output may be truncated or filtered. Usage:`,
					result.usage,
				);
			}
			const newDraft = result.object;

			setWorkflowState((prev) => ({
				...prev,
				[PHASE3_INDEX]: idx,
				[PHASE3_APPROVED]: approved,
				[PHASE3_CURRENT]: newDraft,
			}));

			await suspend(`Phase 3 - review episode ${idx + 1}/${total}`, {
				phase: 3,
				episodeNumber: targetEpisode.episodeNumber,
				episodeIndex: idx,
				totalEpisodes: total,
				remaining: total - idx - 1,
				draft: newDraft,
				instructions:
					"Resume with { approved: true } to lock this episode and move to the next, or { approved: false, feedback: '...' } to revise this episode.",
			});

			return data;
		},
	});
