import type { ModelOption, Skill } from '../types';

// Fallback catalogue, used only while the live `GET /agents/skills` has not
// loaded (or has failed). Kept in sync with production so the shell never
// shows a skill that no longer exists.
export const SKILLS: Skill[] = [
  { id: 'agent-reach', name: 'Agent Reach', description: 'Read and search the public web: turn pages into Markdown, read RSS, fetch V2EX, Xueqiu, Bilibili, GitHub and YouTube transcripts, and run Exa searches. Read-only.', emoji: '🌐' },
  { id: 'drawing-prompt', name: 'Drawing Prompt Optimizer', description: 'Turn a simple idea into a high-quality English prompt for AI image models.', emoji: '🎨' },
  { id: 'ecommerce-detail-page-expert', name: 'E-commerce Detail Page Expert', description: 'Generate a nine-grid visual strategy for e-commerce detail pages, nine hero-image prompts, and call the API to render previews and standalone hero images.', emoji: '🛍️' },
  { id: 'neospark-imagegen-cli', name: 'NeoSpark Image Gen', description: 'Generate, edit and fuse images through the NeoSpark image API (text-to-image, image-to-image and multi-reference fusion).', emoji: '🖼️' },
  { id: 'neospark-infographics', name: 'NeoSpark Infographics', description: 'Turn articles, notes and data into polished infographic plates, choosing a layout automatically and rendering through the image API.', emoji: '📊' },
  { id: 'neospark-video-cli', name: 'NeoSpark Video', description: 'Create and manage video jobs: text-to-video, image-to-video, multi-reference generation and watermark removal.', emoji: '🎬' },
];

export const MODELS: ModelOption[] = [
  { id: 'anthropic:claude-opus-5', label: 'Claude Opus 5', supportsThinking: true, supportsVision: true },
  { id: 'anthropic:claude-opus-5-5', label: 'Claude Opus 5.5', supportsThinking: true, supportsVision: true },
  { id: 'openai:gpt-6-astra', label: 'GPT-6 Astra', supportsThinking: true, supportsVision: true },
  { id: 'openai:gpt-6.3-astra', label: 'GPT-6.3 Astra', supportsThinking: true, supportsVision: true },
  { id: 'gemini:gemini-4-carbon', label: 'Gemini 4 Carbon', supportsThinking: true, supportsVision: true },
  { id: 'gemini:gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', supportsThinking: true, supportsVision: true },
  { id: 'gemini:gemini-4-neon', label: 'Gemini 4 Neon', supportsThinking: true, supportsVision: true },
  { id: 'deepseek:deepseek-flash', label: 'DeepSeek 4.1 Flash', supportsThinking: true, supportsVision: false },
  { id: 'deepseek:deepseek-v4-pro', label: 'DeepSeek V4 Pro', supportsThinking: true, supportsVision: false },
];

const VISION_PROVIDERS = new Set(['anthropic', 'openai', 'gemini']);

/** Whether this model can receive image attachments as multimodal input. */
export function modelSupportsVision(models: ModelOption[], id: string): boolean {
  const option = models.find((m) => m.id === id);
  if (option?.supportsVision !== undefined) return option.supportsVision;
  // Older backend without the flag: fall back to provider capability.
  return VISION_PROVIDERS.has(id.split(':')[0]);
}

/** Preferred vision-capable model when the selected one cannot read images. */
export function pickVisionModel(models: ModelOption[]): ModelOption | undefined {
  const preferred = models.find((m) => m.id === 'gemini:gemini-4-carbon');
  if (preferred && modelSupportsVision(models, preferred.id)) return preferred;
  return models.find((m) => modelSupportsVision(models, m.id));
}

// Emoji per skill id, so skills fetched from the backend get the same warm
// mark as the fallback catalogue.
const SKILL_EMOJI: Record<string, string> = {
  'agent-reach': '🌐',
  'drawing-prompt': '🎨',
  'ecommerce-detail-page-expert': '🛍️',
  'neospark-imagegen-cli': '🖼️',
  'neospark-infographics': '📊',
  'neospark-video-cli': '🎬',
};

export function emojiFor(id: string): string {
  return SKILL_EMOJI[id] ?? '⚙️';
}

export function skillById(id: string): Skill | undefined {
  return SKILLS.find((s) => s.id === id);
}
