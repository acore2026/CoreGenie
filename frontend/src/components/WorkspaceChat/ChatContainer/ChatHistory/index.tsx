import {
  useEffect,
  useRef,
  useState,
  useMemo,
  useCallback,
  forwardRef,
} from "react";
import HistoricalMessage from "./HistoricalMessage";
import PromptReply from "./PromptReply";
import ClarifyingQuestionCard from "./ClarifyingQuestion";
import FileDownloadCard from "./FileDownloadCard";
import HistoricalOutputs from "./HistoricalMessage/HistoricalOutputs";
import ScheduledJobCreatedCard from "./ScheduledJobCreatedCard";
import { useManageWorkspaceModal } from "../../../Modals/ManageWorkspace";
import ManageWorkspace from "../../../Modals/ManageWorkspace";
import { ArrowDown } from "@phosphor-icons/react";
import Chartable from "./Chartable";
import ModelRouteNotification from "./ModelRouteNotification";
import SubagentRun from "./SubagentRun";
import ContextTrace from "./ContextTrace";
import AgentExecutionRail from "./AgentExecutionRail";
import ReActMessageTimeline from "./ReActMessageTimeline";
import WorkingIndicator from "./TaskPlanCard/WorkingIndicator";
import Workspace from "@/models/workspace";
import { useNavigate, useParams } from "react-router-dom";
import paths from "@/utils/paths";
import Appearance from "@/models/appearance";
import useTextSize from "@/hooks/useTextSize";
import useChatHistoryScrollHandle from "@/hooks/useChatHistoryScrollHandle";
import { ThoughtExpansionProvider } from "./ThoughtContainer";
import { MessageActionsProvider } from "./MessageActionsContext";

import type { WorkspaceRecord } from "@coregenie/contracts";
import type {
  ChatMessage,
  ChatCommand,
  EditChatMessage,
} from "@/utils/chat/messages";
import type { createAgentSSETransport } from "@/utils/chat/agent";
import type { ChatScrollHandle } from "@/hooks/useChatHistoryScrollHandle";

interface HistoryProps {
  history?: ChatMessage[];
  workspace: WorkspaceRecord;
  sendCommand: (command: ChatCommand) => void;
  updateHistory: (messages: ChatMessage[]) => void;
  regenerateAssistantMessage: (chatId: number) => void;
  websocket?: ReturnType<typeof createAgentSSETransport> | null;
  readOnly?: boolean;
}
export default forwardRef<ChatScrollHandle, HistoryProps>(function ChatHistory(
  {
    history = [],
    workspace,
    sendCommand,
    updateHistory,
    regenerateAssistantMessage,
    websocket = null,
    readOnly = false,
  },
  ref
) {
  const lastScrollTopRef = useRef(0);
  const lastTouchYRef = useRef<number | null>(null);
  const chatHistoryRef = useRef<HTMLDivElement>(null);
  const isProgrammaticScroll = useRef(false);
  const { threadSlug = null } = useParams();
  const navigate = useNavigate();
  const { showing, hideModal } = useManageWorkspaceModal();
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [isUserScrolling, setIsUserScrolling] = useState(false);
  const isStreaming = Boolean(history.at(-1)?.animate);
  const { showScrollbar } = Appearance.getSettings();
  const { textSizeClass } = useTextSize();

  useEffect(() => {
    if (!isUserScrolling && (isAtBottom || isStreaming)) {
      scrollToBottom(false);
    }
  }, [history, isAtBottom, isStreaming, isUserScrolling]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
    const isBottom = scrollHeight - scrollTop - clientHeight < 2;
    const scrollDelta = scrollTop - lastScrollTopRef.current;

    // Auto-follow only ever moves downward. An upward movement is therefore
    // always user intent, even if a previous no-op scrollToBottom left the
    // programmatic flag set while new Agent trace events were arriving.
    if (scrollDelta < -1) setIsUserScrolling(true);
    else if (isBottom) setIsUserScrolling(false);

    isProgrammaticScroll.current = false;
    setIsAtBottom(isBottom);
    lastScrollTopRef.current = scrollTop;
  }, []);

  const pauseAutoFollow = useCallback(() => {
    setIsUserScrolling(true);
  }, []);

  const handleWheel = useCallback(
    (event: React.WheelEvent) => {
      if (event.deltaY < 0) pauseAutoFollow();
    },
    [pauseAutoFollow]
  );

  const handleTouchStart = useCallback((event: React.TouchEvent) => {
    lastTouchYRef.current = event.touches[0]?.clientY ?? null;
  }, []);

  const handleTouchMove = useCallback(
    (event: React.TouchEvent) => {
      const touchY = event.touches[0]?.clientY;
      if (touchY == null || lastTouchYRef.current == null) return;
      // A downward finger movement scrolls the chat toward older messages.
      if (touchY > lastTouchYRef.current + 2) pauseAutoFollow();
      lastTouchYRef.current = touchY;
    },
    [pauseAutoFollow]
  );

  const scrollToBottom = (smooth = false) => {
    if (chatHistoryRef.current) {
      isProgrammaticScroll.current = true;
      chatHistoryRef.current.scrollTo({
        top: chatHistoryRef.current.scrollHeight,
        ...(smooth ? { behavior: "smooth" } : {}),
      });
    }
  };

  useChatHistoryScrollHandle(ref, chatHistoryRef, {
    setIsUserScrolling,
    isStreaming,
    scrollToBottom,
  });

  const historyRef = useRef(history);
  historyRef.current = history;
  const sendCommandRef = useRef(sendCommand);
  sendCommandRef.current = sendCommand;

  const saveEditedMessage = useCallback(
    async ({
      editedMessage,
      chatId,
      role,
      attachments = [],
      saveOnly = false,
    }: EditChatMessage) => {
      if (!editedMessage) return;
      const currentHistory = historyRef.current;

      if (role === "user" && saveOnly) {
        const updatedHistory = [...currentHistory];
        const targetIdx = currentHistory.findIndex(
          (msg) => msg.chatId === chatId
        );
        if (targetIdx < 0) return;
        updatedHistory[targetIdx] = {
          ...updatedHistory[targetIdx],
          content: editedMessage,
        };
        updateHistory(updatedHistory);
        await Workspace.updateChat(
          workspace.slug,
          threadSlug ?? undefined,
          chatId,
          editedMessage,
          "user"
        );
        return;
      }

      if (role === "user") {
        const updatedHistory = currentHistory.slice(
          0,
          currentHistory.findIndex((msg) => msg.chatId === chatId) + 1
        );
        if (!updatedHistory.length) return;
        updatedHistory[updatedHistory.length - 1] = {
          ...updatedHistory[updatedHistory.length - 1],
          content: editedMessage,
        };
        await Workspace.deleteEditedChats(
          workspace.slug,
          threadSlug ?? undefined,
          chatId
        );
        sendCommandRef.current({
          text: editedMessage,
          autoSubmit: true,
          history: updatedHistory,
          attachments,
        });
        return;
      }

      if (role === "assistant") {
        const updatedHistory = [...currentHistory];
        const targetIdx = currentHistory.findIndex(
          (msg) => msg.chatId === chatId && msg.role === role
        );
        if (targetIdx < 0) return;
        updatedHistory[targetIdx] = {
          ...updatedHistory[targetIdx],
          content: editedMessage,
        };
        updateHistory(updatedHistory);
        await Workspace.updateChat(
          workspace.slug,
          threadSlug ?? undefined,
          chatId,
          editedMessage
        );
        return;
      }
    },
    [workspace.slug, threadSlug, updateHistory]
  );

  const forkThread = useCallback(
    async (chatId: number) => {
      const newThreadSlug = await Workspace.forkThread(
        workspace.slug,
        threadSlug,
        chatId
      );
      if (newThreadSlug)
        navigate(paths.workspace.thread(workspace.slug, newThreadSlug));
    },
    [workspace.slug, threadSlug, navigate]
  );

  const compiledHistory = useMemo(
    () =>
      buildMessages({
        workspace,
        history,
        regenerateAssistantMessage,
        saveEditedMessage,
        forkThread,
        websocket,
        readOnly,
      }),
    [
      workspace,
      history,
      regenerateAssistantMessage,
      saveEditedMessage,
      forkThread,
      websocket,
      readOnly,
    ]
  );
  return (
    <MessageActionsProvider>
      <ThoughtExpansionProvider>
        <div
          className={`markdown text-white/80 light:text-theme-text-primary font-light ${textSizeClass} ${workspace.toolStudioOwnerKey ? "mt-2 min-h-0 flex-1" : "mt-16 h-[calc(100%-4rem)] md:h-[calc(83%-4rem)]"} pb-[100px] md:pb-20 md:mx-0 overflow-y-scroll flex flex-col items-center justify-start ${showScrollbar ? "show-scrollbar" : "no-scroll"}`}
          id="chat-history"
          ref={chatHistoryRef}
          onScroll={handleScroll}
          onWheelCapture={handleWheel}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
        >
          <div className="w-full max-w-[920px]">{compiledHistory}</div>
          {showing && (
            <ManageWorkspace
              hideModal={hideModal}
              providedSlug={workspace.slug}
            />
          )}
        </div>
        {!isAtBottom && (
          <div className="absolute bottom-40 right-10 z-50 cursor-pointer animate-pulse">
            <div className="flex flex-col items-center">
              <div
                className="p-1 rounded-full border border-white/10 bg-white/10 hover:bg-white/20 hover:text-white"
                onClick={() => {
                  scrollToBottom(isStreaming ? false : true);
                  setIsUserScrolling(false);
                }}
              >
                <ArrowDown weight="bold" className="text-white/60 w-5 h-5" />
              </div>
            </div>
          </div>
        )}
      </ThoughtExpansionProvider>
    </MessageActionsProvider>
  );
});

/**
 * Builds the history of messages for the chat.
 * This is mostly useful for rendering the history in a way that is easy to understand.
 * as well as compensating for agent thinking and other messages that are not part of the history, but
 * are still part of the chat.
 *
 * @param {Object} param0 - The parameters for building the messages.
 * @param {Array} param0.history - The history of messages.
 * @param {Object} param0.workspace - The workspace object.
 * @param {Function} param0.regenerateAssistantMessage - The function to regenerate the assistant message.
 * @param {Function} param0.saveEditedMessage - The function to save the edited message.
 * @param {Function} param0.forkThread - The function to fork the thread.
 * @param {WebSocket} param0.websocket - The active websocket connection for agent communication.
 * @param {boolean} param0.readOnly - Whether message mutation actions are disabled.
 * @returns {Array} The compiled history of messages.
 */
function buildMessages({
  history,
  workspace,
  regenerateAssistantMessage,
  saveEditedMessage,
  forkThread,
  websocket,
  readOnly,
}: Pick<
  HistoryProps,
  "workspace" | "regenerateAssistantMessage" | "websocket" | "readOnly"
> & {
  history: ChatMessage[];
  saveEditedMessage: (edit: EditChatMessage) => void;
  forkThread: (chatId: number) => void;
}) {
  let lastBotReplyIndex = history.length - 1;
  while (
    lastBotReplyIndex >= 0 &&
    (history[lastBotReplyIndex].role !== "assistant" ||
      history[lastBotReplyIndex].type === "agentStatus")
  )
    lastBotReplyIndex--;
  const messages = history.reduce<React.ReactElement[]>((acc, props, index) => {
    const isLastBotReply =
      index === lastBotReplyIndex && props.role === "assistant";
    const relatedExecution = props.agentRunId
      ? history.find(
          (message) =>
            message.type === "agentExecution" &&
            message.agentRunId === props.agentRunId
        )
      : null;
    const agentRunState = relatedExecution?.agentRunState || null;
    const outputs = agentRunState?.outputs?.length
      ? agentRunState.outputs
      : props.outputs || [];
    const runtime =
      props.runtime ||
      (agentRunState?.runtimeKey ? { key: agentRunState.runtimeKey } : null);
    const isReActMessage = runtime?.key === "default-react";

    // The execution rail is the single surface for live Agent activity. These
    // legacy lifecycle records remain in the stream for compatibility, but
    // rendering them would create a second "Agent working" box.
    if (["statusResponse", "agentStatus"].includes(props.type ?? "")) {
      return acc;
    }

    if (props?.type === "agentExecution" && props.agentRunState) {
      if (props.agentRunState.runtimeKey === "default-react") {
        const responseExists = history.some(
          (message) =>
            message.uuid === `${props.agentRunId}:assistant` &&
            message.type !== "agentExecution"
        );
        if (!responseExists)
          acc.push(
            <div
              key={props.uuid || `agent-execution-${index}`}
              className="w-full px-4 py-4 md:pl-0"
            >
              <ReActMessageTimeline
                runId={props.agentRunId}
                runState={props.agentRunState}
                messageId={`${props.agentRunId}:pending`}
              />
              <HistoricalOutputs outputs={outputs} />
            </div>
          );
        return acc;
      }
      acc.push(
        <AgentExecutionRail
          key={props.uuid || `agent-execution-${index}`}
          runId={props.agentRunId}
          runState={props.agentRunState}
          transport={websocket}
        />
      );
      if (
        !history.some(
          (message) =>
            message.agentRunId === props.agentRunId &&
            message.role === "assistant" &&
            message.type !== "agentExecution"
        )
      )
        acc.push(
          <WorkingIndicator
            key={`${props.agentRunId}:working`}
            status={props.agentRunState.status}
          />
        );
      if (
        !history.some(
          (message) => message.uuid === `${props.agentRunId}:assistant`
        )
      )
        acc.push(
          <HistoricalOutputs
            key={`${props.agentRunId}:outputs`}
            outputs={outputs}
          />
        );
      return acc;
    }

    if (props.type === "modelRouteNotification") {
      const lastMsg = history[history.length - 1];
      const isLast =
        index === history.length - 1 ||
        (index === history.length - 2 &&
          (lastMsg?.animate || lastMsg?.pending));
      const isStreaming =
        isLast &&
        (index === history.length - 1 || lastMsg?.animate || lastMsg?.pending);
      acc.push(
        <ModelRouteNotification
          key={`route-${props.uuid}`}
          routedTo={props.routedTo}
          isStreaming={isStreaming}
        />
      );
      return acc;
    }

    if (props.type === "subagentRun" && props.subagentRun) {
      acc.push(
        <SubagentRun
          key={props.uuid || `subagent-${index}`}
          run={props.subagentRun}
          live={props.subagentRun.status === "running"}
        />
      );
      return acc;
    }

    if (props.type === "contextTrace" && props.contextTrace) {
      acc.push(
        <ContextTrace
          key={props.uuid || `context-trace-${index}`}
          trace={props.contextTrace}
        />
      );
      return acc;
    }

    if (props.type === "toolApprovalRequest") return acc;

    if (props.type === "clarifyingQuestion") {
      acc.push(
        <ClarifyingQuestionCard
          key={`clarify-${props.requestId}`}
          requestId={props.requestId}
          questions={props.questions}
          allowSkip={props.allowSkip}
          timeoutMs={props.timeoutMs}
          resolved={props.resolved}
          resolution={props.resolution}
          websocket={websocket}
        />
      );
      return acc;
    }

    if (props.type === "rechartVisualize" && !!props.content) {
      acc.push(<Chartable key={props.uuid} props={props} />);
    } else if (props.type === "fileDownloadCard" && !!props.content) {
      acc.push(<FileDownloadCard key={props.uuid} props={props} />);
    } else if (props.type === "scheduledJobCreated" && !!props.content) {
      acc.push(<ScheduledJobCreatedCard key={props.uuid} props={props} />);
    } else if (isLastBotReply && props.animate && !isReActMessage) {
      acc.push(
        <PromptReply
          key={`prompt-reply-${props.uuid || index}`}
          uuid={props.uuid}
          reply={typeof props.content === "string" ? props.content : ""}
          pending={props.pending}
          sources={props.sources}
          error={props.error}
          agentStatus={agentRunState?.status}
        />
      );
      acc.push(
        <HistoricalOutputs key={`${props.uuid}:outputs`} outputs={outputs} />
      );
    } else {
      acc.push(
        <HistoricalMessage
          key={index}
          uuid={props.uuid}
          message={typeof props.content === "string" ? props.content : ""}
          role={props.role}
          workspace={workspace}
          sources={props.sources}
          responseEvaluation={props.responseEvaluation}
          chatId={props.chatId}
          error={props.error}
          attachments={props.attachments}
          regenerateMessage={regenerateAssistantMessage}
          isLastMessage={isLastBotReply}
          saveEditedMessage={saveEditedMessage}
          forkThread={forkThread}
          metrics={props.metrics}
          outputs={outputs}
          clarifyingQuestions={props.clarifyingQuestions}
          agentTrace={props.agentTrace}
          subagentRuns={props.subagentRuns}
          contextTraces={props.contextTraces}
          agentRunId={props.agentRunId}
          runtime={runtime}
          messageParts={
            props.messageParts?.length
              ? props.messageParts
              : agentRunState?.messageParts || []
          }
          agentRunState={agentRunState}
          readOnly={readOnly}
        />
      );
    }
    return acc;
  }, []);

  return messages;
}
