import { NativeEmbedder } from "../EmbeddingEngines/native/index.ts";
import { OpenAiEmbedder } from "../EmbeddingEngines/openAi/index.ts";
import { GenericOpenAiEmbedder } from "../EmbeddingEngines/genericOpenAi/index.ts";
export function getEmbeddingEngineSelection() {
  const engineSelection = process.env.EMBEDDING_ENGINE;
  switch (engineSelection) {
    case "openai": {
      return new OpenAiEmbedder();
    }
    case "generic-openai": {
      return new GenericOpenAiEmbedder();
    }
    case "native":
    default:
      return new NativeEmbedder();
  }
}
