# AI TV Show Generator

A [VoltAgent](https://voltagent.dev) application that turns a show idea into episodic video — from series bible and character sheets through storyboards to rendered scene clips.

## What it does

You provide a genre, idea, episode count, and target episode length. The pipeline produces:

1. **Series bible** — premise, principal cast, and per-episode summaries
2. **Character dossiers** — detailed visual and narrative profiles for each character
3. **Scene scripts** — 10–15 second scenes with cinematic descriptions, dialogue, and video prompts
4. **Character reference sheets** — multi-panel design images for visual consistency
5. **Storyboards** — per-scene composite panel grids anchored on character refs
6. **Scene videos** — MP4 clips rendered sequentially with continuity between scenes

Human review gates are built into the script, character-image, and storyboard stages. Video rendering runs automatically once inputs are ready.

## How it works

```mermaid
flowchart LR
  A[Show idea] --> B[Script generation]
  B --> C[Character images]
  B --> D[Storyboards]
  C --> D
  D --> E[Scene videos]
  E --> F["generated/videos/"]
```

| Stage | Workflow | LLM / model | Output |
| --- | --- | --- | --- |
| Script (3 phases) | `script-generation-v2` | OpenRouter (Grok, Claude) | Episodes, characters, scenes |
| Character sheets | `character-images` | GPT-4o-mini + GPT Image | `generated/characters/` |
| Storyboards | `storyboard` | GPT-4o-mini + GPT Image Edit | `generated/storyboards/` |
| Scene videos | `scene-videos-v2` | Seedance 2.0 via fal.ai | `generated/videos/episode-<N>/` |

**V2 pipeline (recommended):** Scene writers emit structured Seedance prompts. The storyboard composite is passed as `@Image1`; character sheets follow as `@Image2+`. Each scene chains the previous scene's MP4 as `@Video1` for visual continuity.

Legacy V1 workflows (`script-generation`, `scene-videos`) skip the storyboard slot and use character refs only.

Specialized agents live in `src/agents/`. Each workflow step calls fal.ai or OpenRouter through `src/services/` and `src/providers/`. Models are centralized in `src/models.ts` and overridable via env vars (see `.env.example`).

## Quick start

### Prerequisites

- Node.js 22+
- [Bun](https://bun.sh)
- [OpenRouter](https://openrouter.ai) API key (LLM agents)
- [fal.ai](https://fal.ai) API key (image and video generation)

### Setup

```bash
git clone <your-repo-url>
cd voltagent-series-studio
bun install
cp .env.example .env
```

Edit `.env`:

```env
OPENROUTER_API_KEY=your-openrouter-api-key
FAL_KEY=your-fal-key
```

### Run

```bash
bun run dev
```

The VoltAgent server starts on `http://localhost:3141`. Trigger workflows through the VoltAgent API or [VoltOps console](https://console.voltagent.dev) (connects to your local server for debugging and step-by-step inspection).

### Workflow inputs (example)

**`script-generation-v2`**

```json
{
  "idea": "A found-family crew of misfits runs a salvage ship on the outer rim",
  "genre": "sci-fi drama",
  "episodeCount": 8,
  "episodeDurationMinutes": 3
}
```

Resume suspended steps with `{ "approved": true }` to proceed, or `{ "approved": false, "feedback": "..." }` to revise.

## Project structure

```
src/
├── index.ts              # VoltAgent app — registers agents and workflows
├── agents/               # LLM agents (script, scene, image prompt writers)
├── workflows/            # Multi-step pipelines with suspend/resume review
├── services/             # fal.ai image/video generation, disk persistence
├── providers/            # OpenRouter + fal client setup
└── models.ts             # Per-role model registry (env-overridable)

generated/
├── characters/           # Approved character design sheets
├── storyboards/          # Per-scene storyboard composites + panel JSON
└── videos/               # Scene MP4s, prompts, and metadata per episode
```

## Scripts

| Command | Description |
| --- | --- |
| `bun run dev` | Dev server with hot reload |
| `bun run build` | Production build |
| `bun run start` | Run production build |
| `bun run smoke:fal` | Smoke-test fal.ai connectivity |
| `bun run lint` | Biome lint check |
| `bun run typecheck` | TypeScript check |

## Observability (optional)

Add VoltOps keys to `.env` for production tracing:

```env
VOLTAGENT_PUBLIC_KEY=your-public-key
VOLTAGENT_SECRET_KEY=your-secret-key
```

---

Built with [VoltAgent](https://voltagent.dev).
