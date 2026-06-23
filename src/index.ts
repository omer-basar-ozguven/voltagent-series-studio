import "dotenv/config";
import {
	Memory,
	VoltAgent,
	VoltAgentObservability,
	VoltOpsClient,
} from "@voltagent/core";
import {
	LibSQLMemoryAdapter,
	LibSQLObservabilityAdapter,
} from "@voltagent/libsql";
import { createPinoLogger } from "@voltagent/logger";
import { honoServer } from "@voltagent/server-hono";
import {
	characterImagePromptAgent,
	sceneWriterAgent,
	sceneWriterAgentV2,
	scriptWriterAgent,
	scriptWriterAgentV2,
	storyboardPromptAgent,
} from "./agents";
import {
	characterImagesWorkflow,
	sceneVideosV2Workflow,
	sceneVideosWorkflow,
	scriptGenerationV2Workflow,
	scriptGenerationWorkflow,
	storyboardWorkflow,
} from "./workflows";

const logger = createPinoLogger({
	name: "my-agent-app",
	level: "info",
});

const memory = new Memory({
	storage: new LibSQLMemoryAdapter({
		url: "file:./.voltagent/memory.db",
		logger: logger.child({ component: "libsql" }),
	}),
});

const observability = new VoltAgentObservability({
	storage: new LibSQLObservabilityAdapter({
		url: "file:./.voltagent/observability.db",
	}),
});

new VoltAgent({
	agents: {
		scriptWriter: scriptWriterAgent,
		scriptWriterV2: scriptWriterAgentV2,
		sceneWriter: sceneWriterAgent,
		sceneWriterV2: sceneWriterAgentV2,
		characterImagePrompt: characterImagePromptAgent,
		storyboardPrompt: storyboardPromptAgent,
	},
	workflows: {
		scriptGenerationWorkflow,
		scriptGenerationV2Workflow,
		characterImagesWorkflow,
		storyboardWorkflow,
		sceneVideosWorkflow,
		sceneVideosV2Workflow,
	},
	server: honoServer(),
	logger,
	observability,
	voltOpsClient: new VoltOpsClient({
		publicKey: process.env.VOLTAGENT_PUBLIC_KEY || "",
		secretKey: process.env.VOLTAGENT_SECRET_KEY || "",
	}),
});
