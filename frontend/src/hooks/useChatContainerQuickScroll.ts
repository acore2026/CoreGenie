import { useRef } from "react";
import type { ChatScrollHandle } from "./useChatHistoryScrollHandle";

export default function useChatContainerQuickScroll() {
  const chatHistoryRef = useRef<ChatScrollHandle>(null);
  return { chatHistoryRef };
}
