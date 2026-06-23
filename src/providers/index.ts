import { fal } from "@fal-ai/client";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";

export const openrouter = createOpenRouter({
	apiKey: process.env.OPENROUTER_API_KEY ?? "",
});

fal.config({ credentials: process.env.FAL_KEY ?? "" });

export { fal };
