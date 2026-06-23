/**
 * Central model registry. One entry per role; each entry falls back to a
 * stable default and can be overridden at deploy time via env var.
 *
 * Convention:
 *   - Key: camelCase role name (e.g. `someRole`).
 *   - Env var: SCREAMING_SNAKE_CASE of the key + `_MODEL`
 *     (e.g. `someRole` -> `SOME_ROLE_MODEL`).
 *   - Value: the model id string for the relevant provider.
 */
export const MODELS = {
	scriptWriter: process.env.SCRIPT_WRITER_MODEL ?? "x-ai/grok-4.3",
	sceneWriter: process.env.SCENE_WRITER_MODEL ?? "anthropic/claude-sonnet-4.6",
	sceneWriterV2:
		process.env.SCENE_WRITER_V2_MODEL ?? "anthropic/claude-sonnet-4.6",
	characterImagePrompt:
		process.env.CHARACTER_IMAGE_PROMPT_MODEL ?? "openai/gpt-4o-mini",
	characterImage: process.env.CHARACTER_IMAGE_MODEL ?? "openai/gpt-image-2",
	storyboardPrompt: process.env.STORYBOARD_PROMPT_MODEL ?? "openai/gpt-4o-mini",
	storyboardImage:
		process.env.STORYBOARD_IMAGE_MODEL ?? "openai/gpt-image-2/edit",
	sceneVideo:
		process.env.SCENE_VIDEO_MODEL ??
		"bytedance/seedance-2.0/reference-to-video",
	sceneVideoV2:
		process.env.SCENE_VIDEO_V2_MODEL ??
		"bytedance/seedance-2.0/reference-to-video",
} as const;
