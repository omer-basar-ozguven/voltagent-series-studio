import { fal } from "../src/providers";
import { MODELS } from "../src/models";

async function main() {
  const model = MODELS.characterImage;
  console.log("smokeFal: model", model);
  console.log("smokeFal: hasFalKey", Boolean(process.env.FAL_KEY));

  const t0 = Date.now();
  try {
    const result = await fal.subscribe(model, {
      input: {
        prompt: "a photoreal red apple on a clean white studio background, soft lighting",
        quality: "low",
        num_images: 1,
        output_format: "png",
      },
      logs: true,
      onEnqueue: (id: string) => {
        console.log("smokeFal: enqueued", id);
      },
      onQueueUpdate: (status) => {
        const lastLog =
          "logs" in status && Array.isArray(status.logs) ? status.logs.slice(-1) : undefined;
        console.log("smokeFal: status", status.status, lastLog);
      },
    });

    console.log("smokeFal: done in", Date.now() - t0, "ms");
    const data = result.data as { images?: Array<{ url?: string }> };
    console.log("smokeFal: data keys", Object.keys((result.data as object) ?? {}));
    console.log("smokeFal: numImages", data.images?.length ?? 0);
    console.log("smokeFal: firstImageUrl", data.images?.[0]?.url ?? "(none)");
    console.log("smokeFal: data (truncated)", JSON.stringify(result.data).slice(0, 400));
  } catch (e) {
    console.error("smokeFal: ERROR after", Date.now() - t0, "ms");
    console.error(e);
    process.exit(1);
  }
}

main();
