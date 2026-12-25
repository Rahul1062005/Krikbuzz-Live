import { llmService } from './llm.js';

export interface ModerationResult {
  abusive: boolean;
  reason: string | null;
  source: 'local' | 'llm' | 'pass';
}

// Fast local abuse check so abusive messages are reliably blocked (HTTP 422)
// even when LLM keys are missing or free-tier rate limits trigger cooldowns.
const ABUSIVE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(fuck|fucking|fucker|f[*_]+ck|sh[*_!1]+t|b[*_!1]+tch|shit|bullshit|bitch|asshole|a\$\$hole|bastard|dickhead|motherfucker|cunt|slut|whore|rape|rapist|retard|retarded|faggot|nigger|chutiya|madarchod|bhenchod|bhosdike|harami|kamina|gandu)\b/i,
    reason: 'Profanity or abusive language is not allowed',
  },
  {
    pattern:
      /\b(kill yourself|kys|go die|i will kill|i'll kill|hope you die|shoot you|stab you)\b/i,
    reason: 'Threats or violent harassment are not allowed',
  },
  {
    pattern: /\b(idiot|moron|loser|scum|trash human)\b/i,
    reason: 'Personal insults are not allowed',
  },
];

function normalizeForFilter(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[0]/g, 'o')
    .replace(/[1!]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[$5]/g, 's')
    .replace(/[._-]+/g, '');
}

export function checkLocalModeration(text: string): ModerationResult {
  const candidates = [text, normalizeForFilter(text)];
  for (const candidate of candidates) {
    for (const rule of ABUSIVE_PATTERNS) {
      if (rule.pattern.test(candidate)) {
        return { abusive: true, reason: rule.reason, source: 'local' };
      }
    }
  }
  return { abusive: false, reason: null, source: 'pass' };
}

export async function moderateChatMessage(
  text: string,
  options: { generateText?: (prompt: string) => Promise<{ text: string } | null> } = {},
): Promise<ModerationResult> {
  const local = checkLocalModeration(text);
  if (local.abusive) return local;

  const generateFn = options.generateText ?? ((prompt: string) => llmService.generateText(prompt));
  const prompt = [
    'You are a strict chat moderator for a live cricket match.',
    'Decide if the fan message below contains abuse, hate speech, harassment, threats, slurs, profanity, or spam scams.',
    'Friendly banter about teams/cricket ("great six", "bad shot", "come on Mumbai") is ALLOWED.',
    'Reply with ONLY valid JSON: {"abusive": true|false, "reason": "short reason or empty string"}',
    `Message: ${JSON.stringify(text)}`,
  ].join('\n');

  try {
    const res = await generateFn(prompt);
    if (!res?.text) {
      return { abusive: false, reason: null, source: 'pass' };
    }
    const jsonMatch = /\{[\s\S]*\}/.exec(res.text);
    if (!jsonMatch) {
      return { abusive: false, reason: null, source: 'pass' };
    }
    const parsed = JSON.parse(jsonMatch[0]) as { abusive?: unknown; reason?: unknown };
    if (parsed.abusive === true) {
      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : 'Message flagged as abusive or inappropriate';
      return { abusive: true, reason, source: 'llm' };
    }
    return { abusive: false, reason: null, source: 'llm' };
  } catch {
    return { abusive: false, reason: null, source: 'pass' };
  }
}
