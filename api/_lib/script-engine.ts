// Chooses the engine for one script request and never lets the model path fail
// the request: any error, timeout or malformed output falls back to the template.
import {
  AiOutput,
  buildPrompt,
  buildTemplateScript,
  fromAiOutput,
  type Length,
  type ProductFacts,
  type Reference,
  type ScriptResult,
} from './script-gen.js';

export const DEFAULT_MODEL = 'anthropic/claude-haiku-5.5';
const AI_TIMEOUT_MS = 12_000;

/**
 * The model path is OFF unless SCRIPTS_AI_ENABLED=1 and AI Gateway has
 * credentials: AI_GATEWAY_API_KEY, or the VERCEL_OIDC_TOKEN Vercel injects into
 * deployed functions. Off is a complete product, not a degraded one.
 */
export function aiAvailable(env: Record<string, string | undefined> = process.env): boolean {
  return env.SCRIPTS_AI_ENABLED === '1' && !!(env.AI_GATEWAY_API_KEY || env.VERCEL_OIDC_TOKEN);
}

export type ModelCall = (prompt: string) => Promise<unknown>;

async function gatewayCall(prompt: string): Promise<unknown> {
  // Imported on use so a function with the flag off never loads the SDK.
  const { generateObject } = await import('ai');
  const { object } = await generateObject({
    model: process.env.SCRIPTS_AI_MODEL || DEFAULT_MODEL,
    schema: AiOutput,
    prompt,
    temperature: 0.8,
    maxOutputTokens: 1600,
    abortSignal: AbortSignal.timeout(AI_TIMEOUT_MS),
  });
  return object;
}

export async function generateScript(
  input: { product: ProductFacts; references: Reference[]; length: Length; angle: string | null },
  deps: { ai?: boolean; model?: ModelCall } = {},
): Promise<ScriptResult & { fell_back?: boolean }> {
  const useAi = deps.ai ?? aiAvailable();
  if (!useAi) return buildTemplateScript(input.product, input.references, input.length);
  try {
    const raw = await (deps.model ?? gatewayCall)(buildPrompt(input.product, input.references, input.length, input.angle));
    const parsed = AiOutput.safeParse(raw);
    if (!parsed.success) throw new Error('model output failed validation');
    return fromAiOutput(parsed.data, input.product, input.references, input.length);
  } catch (e: any) {
    console.warn(`scripts-generate: model path failed, using template: ${e?.name || ''} ${String(e?.message || '').slice(0, 160)}`);
    return { ...buildTemplateScript(input.product, input.references, input.length), fell_back: true };
  }
}
