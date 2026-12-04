import { memo, type MouseEvent } from "react";
import { useNavigate } from "react-router-dom";
import renderMarkdown, { toolAppPath } from "@/utils/chat/markdown";
import DOMPurify from "@/utils/chat/purify";
import {
  THOUGHT_REGEX_CLOSE,
  THOUGHT_REGEX_COMPLETE,
  THOUGHT_REGEX_OPEN,
  ThoughtChainComponent,
} from "./ThoughtContainer";

const RenderChatContent = memo(
  ({
    role,
    message,
    messageId,
  }: {
    role?: string;
    message: string;
    messageId?: string;
  }) => {
    const navigate = useNavigate();
    function openTool(event: MouseEvent<HTMLElement>) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target ||
        link.hasAttribute("download")
      )
        return;
      const path = toolAppPath(link.href);
      if (path) {
        event.preventDefault();
        navigate(path);
      }
    }
    if (role !== "assistant")
      return (
        <span
          onClick={openTool}
          className="flex flex-col gap-y-1 text-white light:text-slate-900"
          dangerouslySetInnerHTML={{
            __html: DOMPurify.sanitize(renderMarkdown(message)),
          }}
        />
      );
    let thoughtChain = null;
    let msgToRender = message;
    if (!message) return null;

    if (message.match(THOUGHT_REGEX_COMPLETE)) {
      thoughtChain = message.match(THOUGHT_REGEX_COMPLETE)?.[0];
      msgToRender = message.replace(THOUGHT_REGEX_COMPLETE, "");
    }

    if (
      message.match(THOUGHT_REGEX_OPEN) &&
      !message.match(THOUGHT_REGEX_CLOSE)
    ) {
      thoughtChain = message;
      msgToRender = "";
    }

    return (
      <>
        {thoughtChain && (
          <ThoughtChainComponent content={thoughtChain} messageId={messageId} />
        )}
        <span
          onClick={openTool}
          className="flex flex-col gap-y-1 text-white light:text-slate-900"
          dangerouslySetInnerHTML={{
            __html: DOMPurify.sanitize(renderMarkdown(msgToRender)),
          }}
        />
      </>
    );
  },
  (prevProps, nextProps) =>
    prevProps.role === nextProps.role &&
    prevProps.message === nextProps.message &&
    prevProps.messageId === nextProps.messageId
);

RenderChatContent.displayName = "RenderChatContent";

export default RenderChatContent;
