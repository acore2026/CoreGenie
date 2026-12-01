// https://lobehub.com/icons for all the icons
import OpenAI from "@lobehub/icons-static-svg/icons/openai.svg";
import Anthropic from "@lobehub/icons-static-svg/icons/anthropic.svg";
import Google from "@lobehub/icons-static-svg/icons/google.svg";
import Gemma from "@lobehub/icons-static-svg/icons/gemma.svg";
import Gemini from "@lobehub/icons-static-svg/icons/gemini.svg";
import Microsoft from "@lobehub/icons-static-svg/icons/microsoft.svg";
import Meta from "@lobehub/icons-static-svg/icons/meta.svg";
import Mistral from "@lobehub/icons-static-svg/icons/mistral.svg";
import Azure from "@lobehub/icons-static-svg/icons/azure.svg";
import AzureAI from "@lobehub/icons-static-svg/icons/azureai.svg";
import DeepSeek from "@lobehub/icons-static-svg/icons/deepseek.svg";
import HuggingFace from "@lobehub/icons-static-svg/icons/huggingface.svg";
import Qwen from "@lobehub/icons-static-svg/icons/qwen.svg";
import IBM from "@lobehub/icons-static-svg/icons/ibm.svg";
import Bytedance from "@lobehub/icons-static-svg/icons/bytedance.svg";
import Kimi from "@lobehub/icons-static-svg/icons/kimi.svg";
import Snowflake from "@lobehub/icons-static-svg/icons/snowflake.svg";
import Liquid from "@lobehub/icons-static-svg/icons/liquid.svg";

// Direct provider key -> icon mapping for exact matches
const providerIcons: Record<string, string> = {
  openai: OpenAI,
  anthropic: Anthropic,
  google: Google,
  microsoft: Microsoft,
  gemma: Gemma,
  gemini: Gemini,
  meta: Meta,
  mistral: Mistral,
  azure: Azure,
  azureai: AzureAI,
  deepseek: DeepSeek,
  huggingface: HuggingFace,
  qwen: Qwen,
  qwq: Qwen,
  ibm: IBM,
  bytedance: Bytedance,
  kimi: Kimi,
  liquid: Liquid,
};

// Pattern matching rules: regex pattern -> icon component
// These are checked in order, first match wins
const modelPatterns = [
  { pattern: /^gpt/i, icon: OpenAI },
  { pattern: /^o\d+/i, icon: OpenAI }, // o1, o3, etc.
  { pattern: /^claude-/i, icon: Anthropic },
  { pattern: /^gemini-/i, icon: Gemini },
  { pattern: /gemma/i, icon: Gemma },
  { pattern: /llama/i, icon: Meta },
  { pattern: /^meta/i, icon: Meta },
  {
    pattern: /^(mistral|devstral|mixtral|magistral|codestral|ministral)/i,
    icon: Mistral,
  },
  { pattern: /^deepseek/i, icon: DeepSeek },
  { pattern: /^qwen/i, icon: Qwen },
  { pattern: /^qwq/i, icon: Qwen },
  { pattern: /^phi/i, icon: Microsoft },
  { pattern: /^granite/i, icon: IBM },
  { pattern: /^doubao/i, icon: Bytedance },
  { pattern: /^moonshot/i, icon: Kimi },
  { pattern: /^smol/i, icon: HuggingFace },
  { pattern: /^seed/i, icon: Bytedance },
  { pattern: /^kimi/i, icon: Kimi },
  { pattern: /^snowflake/i, icon: Snowflake },
  { pattern: /^lfm/i, icon: Liquid },
];

function findIconByModelName(modelName?: string) {
  if (!modelName) return null;
  const match = modelPatterns.find(({ pattern }) => pattern.test(modelName));
  return match?.icon || null;
}

export default function MonoProviderIcon({
  provider,
  match = "exact",
  size = 24,
  className = "",
  fallbackIconKey = null,
}: {
  provider?: string;
  match?: "exact" | "pattern";
  size?: number;
  className?: string;
  fallbackIconKey?: string | null;
}) {
  let icon: string | null = null;

  if (match === "exact") icon = providerIcons[provider?.toLowerCase() ?? ""];
  else if (match === "pattern") icon = findIconByModelName(provider);
  if (!icon && fallbackIconKey && providerIcons[fallbackIconKey])
    icon = providerIcons[fallbackIconKey];
  if (!icon) return null;
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: "inline-block",
        flex: "none",
        width: size,
        height: size,
        backgroundColor: "currentColor",
        mask: `url("${icon}") center / contain no-repeat`,
      }}
    />
  );
}
