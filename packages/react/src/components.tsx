"use client";

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState
} from "react";
import type {
  AgentApprovalRequest,
  ContentPart,
} from "@zhivex-ai/core";
import type {
  ChangeEvent,
  ClipboardEvent,
  ComponentPropsWithoutRef,
  ComponentType,
  DragEvent,
  FormEvent,
  HTMLAttributes,
  KeyboardEvent,
  ReactNode,
  RefObject,
  UIEvent
} from "react";
import { useAttachments, type AttachmentUploader } from "./attachments.js";
export type { AttachmentUploader, AttachmentUploadContext, ChatAttachment } from "./attachments.js";
import { approvalKey } from "./approval.js";
import { getMessageReasoning, withoutMessageReasoning, type ReasoningBlock } from "./reasoning.js";
import type {
  ChatActivity,
  ChatInputPart,
  ChatMessage,
  ChatSendInput,
  ChatSendResult,
  ChatState,
  ChatStatus
} from "./types.js";
import {
  DEFAULT_AUTO_FOLLOW_THRESHOLD,
  EMPTY_ACTIVITY,
  EMPTY_APPROVALS,
  EMPTY_STARTER_PROMPTS,
  completedAssistantText,
  defaultChatLabels,
  humanizeIdentifier,
  isBusyStatus,
  joinClassNames,
  labelForRole,
  messageText,
  prettyJson,
  stringMediaSource,
  useChatLabels,
  type ChatLabels,
  type MediaUrlPolicy,
  type ResolvedChatLabels,
} from "./component-support.js";

export { defaultChatLabels } from "./component-support.js";
export type {
  ChatLabels,
  MediaSourceKind,
  MediaUrlContext,
  MediaUrlPolicy,
  ResolvedChatLabels,
} from "./component-support.js";

import { getChatAttachmentAccept, validateChatInputParts, type ChatInputCapabilities } from "./input-capabilities.js";

import { AgentRunsPanel, type AgentRunsPanelProps } from "./agent-runs.js";
export { AgentRunsPanel } from "./agent-runs.js";
export type { AgentRunsPanelProps } from "./agent-runs.js";

export type ChatTheme = "system" | "light" | "dark";
export type ChatDensity = "comfortable" | "compact";

export interface ChatRootProps extends HTMLAttributes<HTMLElement> {
  children: ReactNode;
  label?: string;
  theme?: ChatTheme;
  density?: ChatDensity;
}

export function ChatRoot({
  children,
  className,
  label = defaultChatLabels.chat,
  theme = "system",
  density = "comfortable",
  ...props
}: ChatRootProps) {
  return (
    <section
      {...props}
      aria-label={label}
      className={joinClassNames("zhivex-chat", className)}
      data-density={density}
      data-slot="chat-root"
      data-theme={theme}
    >
      {children}
    </section>
  );
}

type PartType = ContentPart["type"];
type PartOfType<TType extends PartType> = Extract<ContentPart, { type: TType }>;

export interface MessagePartRendererProps<
  TPart extends ContentPart = ContentPart
> {
  part: TPart;
  message: ChatMessage;
  partIndex: number;
  labels: ChatLabels;
  mediaUrlPolicy?: MediaUrlPolicy;
  getImageAlt?: (
    part: Extract<ContentPart, { type: "image" }>,
    message: ChatMessage
  ) => string;
}

export type MessagePartRenderer<TType extends PartType = PartType> =
  ComponentType<MessagePartRendererProps<PartOfType<TType>>>;

export type MessagePartRenderers = {
  [TType in PartType]?: MessagePartRenderer<TType>;
};

export interface ToolCallCardProps
  extends Omit<HTMLAttributes<HTMLDetailsElement>, "part"> {
  part: Extract<ContentPart, { type: "tool-call" }>;
  labels?: Partial<ChatLabels>;
}

export function ToolCallCard({
  part,
  labels: labelsOverride,
  className,
  ...props
}: ToolCallCardProps) {
  const labels = useChatLabels(labelsOverride);
  const { toolCall } = part;

  return (
    <details
      {...props}
      className={joinClassNames("zhivex-card zhivex-tool-card", className)}
      data-slot="tool-call"
    >
      <summary>
        <span className="zhivex-card__summary">
          <span>{labels.toolCall}</span>
          <strong title={toolCall.name}>{humanizeIdentifier(toolCall.name)}</strong>
        </span>
      </summary>
      <div className="zhivex-card__body">
        <span className="zhivex-card__label">{labels.toolInput}</span>
        <pre>{prettyJson(toolCall.input)}</pre>
      </div>
    </details>
  );
}

export interface ToolResultCardProps
  extends Omit<HTMLAttributes<HTMLDetailsElement>, "part"> {
  part: Extract<ContentPart, { type: "tool-result" }>;
  labels?: Partial<ChatLabels>;
}

export function ToolResultCard({
  part,
  labels: labelsOverride,
  className,
  ...props
}: ToolResultCardProps) {
  const labels = useChatLabels(labelsOverride);
  const { toolResult } = part;
  const title = toolResult.isError ? labels.toolError : labels.toolResult;

  return (
    <details
      {...props}
      className={joinClassNames(
        "zhivex-card zhivex-tool-card",
        toolResult.isError ? "zhivex-card--error" : undefined,
        className
      )}
      data-slot="tool-result"
    >
      <summary>
        <span className="zhivex-card__summary">
          <span>{title}</span>
          <strong title={toolResult.toolName}>
            {humanizeIdentifier(toolResult.toolName)}
          </strong>
        </span>
      </summary>
      <div className="zhivex-card__body">
        {toolResult.error ? (
          <p className="zhivex-card__error" role="alert">
            {toolResult.error.message}
          </p>
        ) : (
          <pre>{prettyJson(toolResult.output)}</pre>
        )}
      </div>
    </details>
  );
}

export interface ToolExecutionCardProps
  extends Omit<HTMLAttributes<HTMLDetailsElement>, "part"> {
  call: Extract<ContentPart, { type: "tool-call" }>;
  result?: Extract<ContentPart, { type: "tool-result" }>;
  labels?: Partial<ChatLabels>;
}

export function ToolExecutionCard({
  call,
  result,
  labels: labelsOverride,
  className,
  ...props
}: ToolExecutionCardProps) {
  const labels = useChatLabels(labelsOverride);
  const failed = result?.toolResult.isError === true;
  const status = failed
    ? labels.failed
    : result
      ? labels.completed
      : labels.working;

  return (
    <details
      {...props}
      className={joinClassNames(
        "zhivex-card zhivex-tool-card zhivex-tool-execution",
        failed ? "zhivex-card--error" : undefined,
        className
      )}
      data-slot="tool-execution"
    >
      <summary>
        <span className="zhivex-card__summary">
          <span>{status}</span>
          <strong title={call.toolCall.name}>
            {humanizeIdentifier(call.toolCall.name)}
          </strong>
        </span>
      </summary>
      <div className="zhivex-card__body">
        <span className="zhivex-card__label">{labels.toolInput}</span>
        <pre>{prettyJson(call.toolCall.input)}</pre>
        {result ? (
          <>
            <span className="zhivex-card__label">
              {failed ? labels.toolError : labels.toolResult}
            </span>
            {result.toolResult.error ? (
              <p className="zhivex-card__error" role="alert">
                {result.toolResult.error.message}
              </p>
            ) : (
              <pre>{prettyJson(result.toolResult.output)}</pre>
            )}
          </>
        ) : null}
      </div>
    </details>
  );
}

export interface ProviderDataDetailsProps
  extends Omit<HTMLAttributes<HTMLDetailsElement>, "part"> {
  part: Extract<ContentPart, { type: "provider-data" }>;
  labels?: Partial<ChatLabels>;
}

export function ProviderDataDetails({
  part,
  labels: labelsOverride,
  className,
  ...props
}: ProviderDataDetailsProps) {
  const labels = useChatLabels(labelsOverride);

  return (
    <details
      {...props}
      className={joinClassNames("zhivex-card zhivex-provider-data", className)}
      data-slot="provider-data"
    >
      <summary>
        <span className="zhivex-card__summary">
          <span>{labels.providerData}</span>
          <strong>{part.provider}</strong>
        </span>
      </summary>
      <div className="zhivex-card__body">
        <pre>{prettyJson(part.data)}</pre>
      </div>
    </details>
  );
}

/**
 * `"provider-data"` keeps the raw provider card, `"show"` renders one
 * collapsible block per reasoning span, and `"hide"` renders none.
 */
export type ReasoningDisplay = "provider-data" | "show" | "hide";

export interface ReasoningDetailsProps
  extends Omit<HTMLAttributes<HTMLDetailsElement>, "part"> {
  reasoning: Pick<ReasoningBlock, "provider" | "text" | "kind">;
  label?: string;
}

export function ReasoningDetails({
  reasoning,
  label = "Reasoning",
  className,
  ...props
}: ReasoningDetailsProps) {
  if (!reasoning.text) return null;
  return (
    <details
      {...props}
      className={joinClassNames("zhivex-card zhivex-reasoning", className)}
      data-kind={reasoning.kind}
      data-slot="reasoning"
    >
      <summary>
        <span className="zhivex-card__summary">
          <span>{label}</span>
        </span>
      </summary>
      <div className="zhivex-card__body">
        <p className="zhivex-message__text">{reasoning.text}</p>
      </div>
    </details>
  );
}

interface AudioContentProps {
  part: Extract<ContentPart, { type: "audio" }>;
  labels: ChatLabels;
  mediaUrlPolicy?: MediaUrlPolicy;
}

function AudioContent({ part, labels, mediaUrlPolicy }: AudioContentProps) {
  const [binarySource, setBinarySource] = useState<string>();

  useEffect(() => {
    if (
      typeof part.data === "string" ||
      typeof URL === "undefined" ||
      typeof URL.createObjectURL !== "function"
    ) {
      setBinarySource(undefined);
      return;
    }

    const buffer =
      part.data instanceof Uint8Array
        ? part.data.slice().buffer
        : part.data.slice(0);
    const source = URL.createObjectURL(
      new Blob([buffer], { type: part.mediaType })
    );
    setBinarySource(source);

    return () => URL.revokeObjectURL(source);
  }, [part.data, part.mediaType]);

  const stringSource =
    typeof part.data === "string"
      ? stringMediaSource(
          part.data,
          part.mediaType,
          "audio",
          mediaUrlPolicy
        )
      : undefined;
  const source = stringSource ?? binarySource;
  const referrerPolicy = mediaUrlPolicy?.referrerPolicy ?? "no-referrer";

  return (
    <figure className="zhivex-media zhivex-audio" data-slot="audio">
      {part.filename ? <figcaption>{part.filename}</figcaption> : null}
      {source ? (
        <audio
          controls
          preload="metadata"
          src={source}
          {...({ referrerPolicy } as Record<string, string>)}
        >
          {labels.audioUnavailable}
        </audio>
      ) : (
        <p className="zhivex-media__fallback">{labels.audioUnavailable}</p>
      )}
      {part.transcript ? (
        <p className="zhivex-audio__transcript">{part.transcript}</p>
      ) : null}
    </figure>
  );
}

function DefaultMessagePart({
  part,
  message,
  labels,
  mediaUrlPolicy,
  getImageAlt,
}: MessagePartRendererProps): ReactNode {
  if (part.type === "text") {
    return (
      <p className="zhivex-message__text" data-slot="message-text">
        {part.text}
      </p>
    );
  }

  if (part.type === "image") {
    const source = stringMediaSource(
      part.image,
      part.mediaType ?? "image/png",
      "image",
      mediaUrlPolicy
    );
    return (
      <figure className="zhivex-media zhivex-image" data-slot="image">
        {source ? (
          <img
            alt={getImageAlt?.(part, message) ?? labels.imageAlt}
            loading="lazy"
            referrerPolicy={mediaUrlPolicy?.referrerPolicy ?? "no-referrer"}
            src={source}
          />
        ) : (
          <figcaption className="zhivex-media__fallback">
            {labels.imageUnavailable}
          </figcaption>
        )}
      </figure>
    );
  }

  if (part.type === "audio") {
    return (
      <AudioContent
        labels={labels}
        mediaUrlPolicy={mediaUrlPolicy}
        part={part}
      />
    );
  }

  if (part.type === "file") {
    const source = stringMediaSource(
      part.data,
      part.mediaType,
      "file",
      mediaUrlPolicy
    );
    if (part.mediaType.toLowerCase().startsWith("video/")) {
      return <figure className="zhivex-media" data-slot="video">
        {source ? <video className="zhivex-video" src={source} controls preload="metadata" playsInline aria-label={part.filename ?? labels.video} /> : <p>{labels.videoUnavailable}</p>}
        {part.filename ? <figcaption>{part.filename}</figcaption> : null}
      </figure>;
    }
    const protocol = source ? new URL(source).protocol : undefined;
    return (
      <div className="zhivex-file" data-slot="file">
        <span aria-hidden="true" className="zhivex-file__mark">
          {part.filename?.split(".").at(-1)?.slice(0, 4).toUpperCase() ??
            labels.file.slice(0, 4).toUpperCase()}
        </span>
        <span className="zhivex-file__details">
          <strong>{part.filename ?? labels.file}</strong>
          <small>{part.mediaType}</small>
        </span>
        {source ? (
          <a
            aria-label={`${labels.openFile}: ${part.filename ?? labels.file}`}
            download={
              protocol === "data:" || protocol === "blob:"
                ? part.filename ?? "download"
                : undefined
            }
            href={source}
            rel="noreferrer"
            referrerPolicy={mediaUrlPolicy?.referrerPolicy ?? "no-referrer"}
            target={
              protocol === "http:" || protocol === "https:"
                ? "_blank"
                : undefined
            }
          >
            {labels.openFile}
          </a>
        ) : null}
      </div>
    );
  }

  if (part.type === "tool-call") {
    return <ToolCallCard labels={labels} part={part} />;
  }

  if (part.type === "tool-result") {
    return <ToolResultCard labels={labels} part={part} />;
  }

  if (part.type === "provider-data") {
    return <ProviderDataDetails labels={labels} part={part} />;
  }

  return null;
}

export interface MessagePartProps {
  part: ContentPart;
  message: ChatMessage;
  partIndex: number;
  renderers?: MessagePartRenderers;
  labels?: Partial<ChatLabels>;
  mediaUrlPolicy?: MediaUrlPolicy;
  getImageAlt?: MessagePartRendererProps["getImageAlt"];
}

export function MessagePart({
  part,
  message,
  partIndex,
  renderers,
  labels: labelsOverride,
  mediaUrlPolicy,
  getImageAlt,
}: MessagePartProps) {
  const labels = useChatLabels(labelsOverride);
  const Renderer = renderers?.[part.type] as
    | ComponentType<MessagePartRendererProps>
    | undefined;

  if (Renderer) {
    return (
      <Renderer
        labels={labels}
        getImageAlt={getImageAlt}
        message={message}
        mediaUrlPolicy={mediaUrlPolicy}
        part={part}
        partIndex={partIndex}
      />
    );
  }

  return (
    <DefaultMessagePart
      labels={labels}
      getImageAlt={getImageAlt}
      message={message}
      mediaUrlPolicy={mediaUrlPolicy}
      part={part}
      partIndex={partIndex}
    />
  );
}

type MessageRenderEntry =
  | { type: "part"; part: ContentPart; partIndex: number }
  | { type: "reasoning"; reasoning: ReasoningBlock; partIndex: number }
  | {
      type: "tool-execution";
      call: Extract<ContentPart, { type: "tool-call" }>;
      result?: Extract<ContentPart, { type: "tool-result" }>;
      partIndex: number;
    };

const messageRenderEntries = (
  message: ChatMessage,
  renderers: MessagePartRenderers | undefined,
  reasoning: ReasoningDisplay = "provider-data"
): MessageRenderEntry[] => {
  if (reasoning !== "show" && reasoning !== "hide") return partRenderEntries(message, renderers);
  const entries: MessageRenderEntry[] = [];
  const blocks = reasoning === "show" ? getMessageReasoning(message) : [];
  for (const block of blocks) {
    if (block.text) entries.push({ type: "reasoning", reasoning: block, partIndex: block.partIndex });
  }
  const visible = withoutMessageReasoning(message);
  if (visible === message) return partRenderEntries(message, renderers);
  // Keep original indexes so custom renderers still address `message.parts`.
  const kept: ContentPart[] = [];
  const indexes: number[] = [];
  message.parts.forEach((part, index) => {
    const remaining = withoutMessageReasoning({ parts: [part] }).parts[0];
    if (remaining) {
      kept.push(remaining);
      indexes.push(index);
    }
  });
  for (const entry of partRenderEntries({ ...message, parts: kept }, renderers)) {
    entries.push({ ...entry, partIndex: indexes[entry.partIndex]! });
  }
  return entries.sort((left, right) => left.partIndex - right.partIndex);
};

const partRenderEntries = (
  message: ChatMessage,
  renderers: MessagePartRenderers | undefined
): MessageRenderEntry[] => {
  if (renderers?.["tool-call"] || renderers?.["tool-result"]) {
    return message.parts.map((part, partIndex) => ({
      type: "part",
      part,
      partIndex
    }));
  }

  const consumedResults = new Set<number>();
  const resultsByCallId = new Map<
    string,
    {
      part: Extract<ContentPart, { type: "tool-result" }>;
      partIndex: number;
    }
  >();
  message.parts.forEach((part, partIndex) => {
    if (part.type === "tool-result") {
      resultsByCallId.set(part.toolResult.toolCallId, { part, partIndex });
    }
  });
  const entries: MessageRenderEntry[] = [];
  message.parts.forEach((part, partIndex) => {
    if (consumedResults.has(partIndex)) return;
    if (part.type !== "tool-call") {
      entries.push({ type: "part", part, partIndex });
      return;
    }

    const match = resultsByCallId.get(part.toolCall.id);
    const result = match && match.partIndex > partIndex ? match.part : undefined;
    if (result && match) consumedResults.add(match.partIndex);
    entries.push({
      type: "tool-execution",
      call: part,
      result,
      partIndex
    });
  });
  return entries;
};

const statusLabel = (
  status: ChatMessage["status"],
  labels: ResolvedChatLabels
): string | undefined => {
  if (status === "pending") return labels.messagePending;
  if (status === "streaming") return labels.messageStreaming;
  if (status === "stopped") return labels.messageStopped;
  if (status === "error") return labels.messageError;
  return undefined;
};

export interface MessageActionsProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "onCopy"> {
  message: ChatMessage;
  labels?: Partial<ChatLabels>;
  onCopy?: (message: ChatMessage, text: string) => void | Promise<void>;
  onCopyError?: (error: unknown, message: ChatMessage) => void;
  onRetry?: (message: ChatMessage) => void | Promise<void>;
  showStatus?: boolean;
}

export function MessageActions({
  message,
  labels: labelsOverride,
  onCopy,
  onCopyError,
  onRetry,
  showStatus = true,
  className,
  ...props
}: MessageActionsProps) {
  const labels = useChatLabels(labelsOverride);
  const [copied, setCopied] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const text = messageText(message);
  const status = statusLabel(message.status, labels);

  useEffect(
    () => () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    },
    []
  );

  const copy = async () => {
    try {
      if (onCopy) {
        await onCopy(message, text);
      } else if (typeof navigator !== "undefined" && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("The Clipboard API is not available.");
      }
      setCopied(true);
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => setCopied(false), 2_000);
    } catch (error) {
      onCopyError?.(error, message);
    }
  };

  if (!status && text.length === 0 && !onRetry) return null;

  return (
    <div
      {...props}
      className={joinClassNames("zhivex-message__actions", className)}
      data-slot="message-actions"
    >
      {showStatus && status ? (
        <span className="zhivex-message__status" data-status={message.status}>
          {status}
        </span>
      ) : null}
      <span className="zhivex-message__action-buttons">
        {text.length > 0 ? (
          <button
            className="zhivex-message__action"
            onClick={() => void copy()}
            type="button"
          >
            {copied ? labels.copied : labels.copy}
          </button>
        ) : null}
        {onRetry ? (
          <button
            className="zhivex-message__action"
            onClick={() => void onRetry(message)}
            type="button"
          >
            {labels.retry}
          </button>
        ) : null}
      </span>
    </div>
  );
}

export interface MessageProps
  extends Omit<HTMLAttributes<HTMLElement>, "onCopy"> {
  message: ChatMessage;
  renderers?: MessagePartRenderers;
  labels?: Partial<ChatLabels>;
  mediaUrlPolicy?: MediaUrlPolicy;
  getImageAlt?: MessagePartRendererProps["getImageAlt"];
  /** How reasoning in provider data is rendered. Defaults to `"provider-data"`. */
  reasoning?: ReasoningDisplay;
  /** Heading of reasoning blocks when `reasoning` is `"show"`. */
  reasoningLabel?: string;
  showActions?: boolean;
  showStatus?: boolean;
  onCopy?: MessageActionsProps["onCopy"];
  onCopyError?: MessageActionsProps["onCopyError"];
  onRetry?: MessageActionsProps["onRetry"];
}

function MessageView({
  message,
  renderers,
  labels: labelsOverride,
  mediaUrlPolicy,
  getImageAlt,
  reasoning,
  reasoningLabel,
  showActions = true,
  showStatus = true,
  onCopy,
  onCopyError,
  onRetry,
  className,
  ...props
}: MessageProps) {
  const labels = useChatLabels(labelsOverride);
  const roleLabel = labelForRole(message.role, labels);
  const visibleStatus = statusLabel(message.status, labels);
  const entries = useMemo(
    () => messageRenderEntries(message, renderers, reasoning),
    [message, renderers, reasoning]
  );

  return (
    <article
      {...props}
      aria-label={`${roleLabel} ${labels.message}`}
      className={joinClassNames("zhivex-message", className)}
      data-role={message.role}
      data-slot="message"
      data-status={message.status}
    >
      <header className="zhivex-message__role">{roleLabel}</header>
      <div className="zhivex-message__content">
        {entries.map((entry, position) =>
          entry.type === "reasoning" ? (
            <ReasoningDetails
              key={`reasoning-${entry.partIndex}-${position}`}
              label={reasoningLabel}
              reasoning={entry.reasoning}
            />
          ) : entry.type === "tool-execution" ? (
            <ToolExecutionCard
              key={`tool-${entry.call.toolCall.id}`}
              call={entry.call}
              labels={labels}
              result={entry.result}
            />
          ) : (
            <MessagePart
              key={`${entry.part.type}-${entry.partIndex}`}
              getImageAlt={getImageAlt}
              labels={labels}
              message={message}
              mediaUrlPolicy={mediaUrlPolicy}
              part={entry.part}
              partIndex={entry.partIndex}
              renderers={renderers}
            />
          )
        )}
      </div>
      {showActions && message.role === "assistant" ? (
        <MessageActions
          labels={labels}
          message={message}
          onCopy={onCopy}
          onCopyError={onCopyError}
          onRetry={onRetry}
          showStatus={showStatus}
        />
      ) : showStatus && visibleStatus ? (
        <span className="zhivex-message__status" data-status={message.status}>
          {visibleStatus}
        </span>
      ) : null}
    </article>
  );
}

export const Message = memo(MessageView);

export interface ApprovalCardProps extends HTMLAttributes<HTMLElement> {
  approval: AgentApprovalRequest;
  onDecision?: (
    approval: AgentApprovalRequest,
    approved: boolean,
    reason?: string
  ) => void | Promise<void>;
  onDecisionError?: (
    error: unknown,
    approval: AgentApprovalRequest,
    approved: boolean
  ) => void;
  disabled?: boolean;
  decisionErrorLabel?: string;
  description?: ReactNode;
  reasonMode?: "never" | "reject" | "always";
  reasonRequired?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  humanizeName?: boolean;
  labels?: Partial<ChatLabels>;
}

/** Presentation-only review. Keep opaque runtime tokens inside the callbacks. */
export interface ReviewCardProps extends Omit<ApprovalCardProps, "approval" | "onDecision" | "onDecisionError"> {
  /** Change identity when the review or its owning session changes. */
  reviewId: string;
  heading: string;
  details?: string;
  sourceLabel?: string;
  onDecision?: (approved: boolean, reason?: string) => void | Promise<void>;
  onDecisionError?: (error: unknown, approved: boolean) => void;
}

export function ReviewCard(props: ReviewCardProps) {
  return <ReviewCardContent key={props.reviewId} {...props} />;
}

export function ApprovalCard({ approval, onDecision, onDecisionError, ...props }: ApprovalCardProps) {
  return <ReviewCard
    {...props}
    reviewId={approvalKey(approval)}
    heading={approval.name}
    details={approval.arguments}
    sourceLabel={approval.serverLabel}
    onDecision={onDecision ? (approved, reason) => onDecision(approval, approved, reason) : undefined}
    onDecisionError={onDecisionError ? (error, approved) => onDecisionError(error, approval, approved) : undefined}
  />;
}

function ReviewCardContent({
  reviewId,
  heading,
  details,
  sourceLabel,
  onDecision,
  onDecisionError,
  disabled = false,
  decisionErrorLabel,
  description,
  reasonMode = "reject",
  reasonRequired = false,
  reasonLabel,
  reasonPlaceholder,
  humanizeName = true,
  labels: labelsOverride,
  className,
  ...props
}: ReviewCardProps) {
  const labels = useChatLabels(labelsOverride);
  const [resolving, setResolving] = useState<"approve" | "reject" | null>(null);
  const [decisionErrorFor, setDecisionErrorFor] = useState<string>();
  const [reason, setReason] = useState("");
  const [reasonValidationFor, setReasonValidationFor] = useState<string>();
  const decidingRef = useRef(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const headingId = useId();
  const decisionErrorId = useId();
  const reasonId = useId();
  const reasonErrorId = useId();
  const currentApprovalKey = reviewId;
  const hasDecisionError = decisionErrorFor === currentApprovalKey;
  const hasReasonError = reasonValidationFor === currentApprovalKey;

  const decide = async (approved: boolean) => {
    if (!onDecision || disabled || decidingRef.current) return;
    const shouldIncludeReason = reasonMode === "always" || !approved;
    const normalizedReason = shouldIncludeReason ? reason.trim() : "";
    if (!approved && reasonRequired && normalizedReason.length === 0) {
      setReasonValidationFor(currentApprovalKey);
      reasonRef.current?.focus();
      return;
    }

    setDecisionErrorFor(undefined);
    setReasonValidationFor(undefined);
    decidingRef.current = true;
    setResolving(approved ? "approve" : "reject");
    try {
      await onDecision(
        approved,
        normalizedReason.length > 0 ? normalizedReason : undefined
      );
    } catch (error) {
      setDecisionErrorFor(currentApprovalKey);
      onDecisionError?.(error, approved);
    } finally {
      decidingRef.current = false;
      setResolving(null);
    }
  };

  return (
    <article
      {...props}
      aria-labelledby={headingId}
      aria-describedby={
        hasDecisionError
          ? decisionErrorId
          : hasReasonError
            ? reasonErrorId
            : undefined
      }
      className={joinClassNames("zhivex-card zhivex-approval", className)}
      data-slot="approval"
    >
      <div className="zhivex-approval__heading">
        <div>
          <span className="zhivex-card__label">{labels.approval}</span>
          <h3 id={headingId}>
            {humanizeName ? humanizeIdentifier(heading) : heading}
          </h3>
        </div>
        {sourceLabel ? (
          <span className="zhivex-approval__server">
            {sourceLabel}
          </span>
        ) : null}
      </div>
      <p>{description ?? labels.approvalDescription}</p>
      {details ? (
        <details>
          <summary>{labels.arguments}</summary>
          <pre>{details}</pre>
        </details>
      ) : null}
      {reasonMode !== "never" ? (
        <div className="zhivex-approval__reason">
          <label htmlFor={reasonId}>
            {reasonLabel ?? labels.approvalReason}
          </label>
          <textarea
            aria-describedby={hasReasonError ? reasonErrorId : undefined}
            disabled={disabled || resolving !== null}
            id={reasonId}
            onChange={(event) => {
              setReason(event.currentTarget.value);
              setReasonValidationFor(undefined);
            }}
            placeholder={reasonPlaceholder ?? labels.approvalReasonPlaceholder}
            ref={reasonRef}
            rows={2}
            value={reason}
          />
          {hasReasonError ? (
            <p
              className="zhivex-approval__validation"
              id={reasonErrorId}
              role="alert"
            >
              {labels.approvalReasonRequired}
            </p>
          ) : null}
        </div>
      ) : null}
      {hasDecisionError ? (
        <p
          className="zhivex-approval__error"
          id={decisionErrorId}
          role="alert"
        >
          {decisionErrorLabel ?? labels.approvalError}
        </p>
      ) : null}
      {onDecision ? (
        <div className="zhivex-approval__actions">
          <button
            className="zhivex-button zhivex-button--secondary"
            disabled={disabled || resolving !== null}
            onClick={() => void decide(false)}
            type="button"
          >
            {resolving === "reject"
              ? `${labels.confirmReject}…`
              : labels.confirmReject}
          </button>
          <button
            className="zhivex-button zhivex-button--primary"
            disabled={disabled || resolving !== null}
            onClick={() => void decide(true)}
            type="button"
          >
            {resolving === "approve"
              ? `${labels.confirmApprove}…`
              : labels.confirmApprove}
          </button>
        </div>
      ) : null}
    </article>
  );
}

export interface ChatEmptyStateProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  title?: ReactNode;
  description?: ReactNode;
  starterPrompts?: readonly string[];
  onStarterPrompt?: (prompt: string) => void;
  labels?: Partial<ChatLabels>;
}

export function ChatEmptyState({
  title,
  description,
  starterPrompts = EMPTY_STARTER_PROMPTS,
  onStarterPrompt,
  labels: labelsOverride,
  className,
  ...props
}: ChatEmptyStateProps) {
  const labels = useChatLabels(labelsOverride);
  return (
    <div
      {...props}
      className={joinClassNames("zhivex-empty", className)}
      data-slot="empty-state"
    >
      <div className="zhivex-empty__content">
        <h2>{title ?? labels.empty}</h2>
        <p>{description ?? labels.emptyDescription}</p>
        {starterPrompts.length > 0 ? (
          <div className="zhivex-empty__prompts">
            {starterPrompts.map((prompt) => (
              <button
                className="zhivex-empty__prompt"
                key={prompt}
                onClick={() => onStarterPrompt?.(prompt)}
                type="button"
              >
                {prompt}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const activityEntryLabel = (
  entry: ChatActivity,
  labels: ResolvedChatLabels
): string => {
  if (entry.type === "run-start") {
    return `${labels.step} ${entry.currentStep} ${labels.of} ${entry.maxSteps}`;
  }
  if (entry.type === "step-start") {
    return `${labels.step} ${entry.stepIndex}`;
  }
  if (entry.type === "step-finish") {
    return `${labels.step} ${entry.step.index}: ${humanizeIdentifier(entry.step.status)}`;
  }
  if (entry.type === "approval-request") {
    return `${labels.approval}: ${humanizeIdentifier(entry.approval.name)}`;
  }
  if (entry.type === "approval-resolved") {
    return `${humanizeIdentifier(entry.approval.approve ? labels.approve : labels.reject)}`;
  }
  if (entry.type === "compaction") {
    return labels.contextCompacted;
  }
  if (entry.type === "run-finish") {
    return `${labels.run} ${humanizeIdentifier(entry.status)}`;
  }
  return `${labels.session} ${humanizeIdentifier(entry.status)}`;
};

export interface ActivityPanelProps
  extends Omit<HTMLAttributes<HTMLDetailsElement>, "children"> {
  activity: readonly ChatActivity[];
  status?: ChatStatus;
  labels?: Partial<ChatLabels>;
  maxVisibleEntries?: number;
  renderEntry?: (entry: ChatActivity, index: number) => ReactNode;
}

export function ActivityPanel({
  activity,
  status = "streaming",
  labels: labelsOverride,
  maxVisibleEntries = 8,
  renderEntry,
  className,
  ...props
}: ActivityPanelProps) {
  const labels = useChatLabels(labelsOverride);
  const normalizedLimit =
    Number.isSafeInteger(maxVisibleEntries) && maxVisibleEntries > 0
      ? maxVisibleEntries
      : 8;
  const visible = activity.slice(-normalizedLimit);
  let run: Extract<ChatActivity, { type: "run-start" }> | undefined;
  let step: Extract<ChatActivity, { type: "step-start" }> | undefined;
  for (let index = activity.length - 1; index >= 0; index -= 1) {
    const entry = activity[index];
    if (!entry) continue;
    if (!run && entry.type === "run-start") run = entry;
    if (!step && entry.type === "step-start") step = entry;
    if (run && step) break;
  }
  const busy = isBusyStatus(status);
  const summary = run
    ? `${labels.step} ${step?.stepIndex ?? run.currentStep} ${labels.of} ${run.maxSteps}`
    : labels.activity;

  return (
    <details
      {...props}
      className={joinClassNames("zhivex-activity-panel", className)}
      data-slot="activity-panel"
    >
      <summary>
        <span className="zhivex-activity-panel__summary" role="status">
          <span>{summary}</span>
          {busy ? (
            <span aria-label={labels.activity} className="zhivex-activity__dots">
              <span aria-hidden="true" />
              <span aria-hidden="true" />
              <span aria-hidden="true" />
            </span>
          ) : null}
        </span>
      </summary>
      <ol aria-label={labels.activityDetails}>
        {visible.map((entry, index) => (
          <li key={`${entry.type}-${activity.length - visible.length + index}`}>
            {renderEntry?.(entry, index) ?? activityEntryLabel(entry, labels)}
          </li>
        ))}
      </ol>
    </details>
  );
}

export interface MessageListProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  messages: readonly ChatMessage[];
  /** Optional renderer used by the virtualized entrypoint. */
  renderMessages?: (renderMessage: (message: ChatMessage) => ReactNode) => ReactNode;
  viewportRef?: RefObject<HTMLDivElement | null>;
  status?: ChatStatus;
  pendingApprovals?: readonly AgentApprovalRequest[];
  activity?: readonly ChatActivity[];
  onApproval?: (
    approval: AgentApprovalRequest,
    approved: boolean,
    reason?: string
  ) => void | Promise<void>;
  onApprovalError?: ApprovalCardProps["onDecisionError"];
  renderers?: MessagePartRenderers;
  emptyState?: ReactNode;
  labels?: Partial<ChatLabels>;
  mediaUrlPolicy?: MediaUrlPolicy;
  getImageAlt?: MessagePartRendererProps["getImageAlt"];
  /** How reasoning in provider data is rendered. Defaults to `"provider-data"`. */
  reasoning?: ReasoningDisplay;
  /** Heading of reasoning blocks when `reasoning` is `"show"`. */
  reasoningLabel?: string;
  autoFollow?: boolean;
  autoFollowThreshold?: number;
  jumpToLatestLabel?: string;
  starterPrompts?: readonly string[];
  onStarterPrompt?: (prompt: string) => void;
  showMessageActions?: boolean;
  showMessageStatus?: boolean;
  onCopyMessage?: MessageActionsProps["onCopy"];
  onCopyError?: MessageActionsProps["onCopyError"];
  onRetry?: MessageActionsProps["onRetry"];
  announceResponseText?: boolean;
  renderActivity?: (activity: readonly ChatActivity[]) => ReactNode;
  approvalCardProps?: Omit<
    ApprovalCardProps,
    "approval" | "disabled" | "labels" | "onDecision" | "onDecisionError"
  >;
}

export function MessageList({
  messages,
  renderMessages,
  viewportRef,
  status = "ready",
  pendingApprovals = EMPTY_APPROVALS,
  activity = EMPTY_ACTIVITY,
  onApproval,
  onApprovalError,
  renderers,
  emptyState,
  labels: labelsOverride,
  mediaUrlPolicy,
  getImageAlt,
  reasoning,
  reasoningLabel,
  autoFollow = true,
  autoFollowThreshold = DEFAULT_AUTO_FOLLOW_THRESHOLD,
  jumpToLatestLabel,
  starterPrompts,
  onStarterPrompt,
  showMessageActions = true,
  showMessageStatus = true,
  onCopyMessage,
  onCopyError,
  onRetry,
  announceResponseText = false,
  renderActivity,
  approvalCardProps,
  className,
  onScroll,
  ...props
}: MessageListProps) {
  const labels = useChatLabels(labelsOverride);
  const listRef = useRef<HTMLDivElement>(null);
  const [isFollowing, setIsFollowing] = useState(true);
  const [completionAnnouncement, setCompletionAnnouncement] = useState<{
    key: string;
    text: string;
  }>();
  const isBusy = isBusyStatus(status);
  const isEmpty = messages.length === 0 && pendingApprovals.length === 0;
  const latestCompletedAssistant = useMemo(
    () => completedAssistantText(messages),
    [messages]
  );
  const latestAssistantId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role === "assistant") return messages[index]?.id;
    }
    return undefined;
  }, [messages]);
  const latestCompletionKey = latestCompletedAssistant
    ? `${latestCompletedAssistant.id}\0${latestCompletedAssistant.text}`
    : undefined;
  const previousBusyRef = useRef(isBusy);
  const previousCompletionKeyRef = useRef(latestCompletionKey);
  const normalizedThreshold = Number.isFinite(autoFollowThreshold)
    ? Math.max(0, autoFollowThreshold)
    : DEFAULT_AUTO_FOLLOW_THRESHOLD;

  const scrollToLatest = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    setIsFollowing(true);
    list.scrollTop = list.scrollHeight;
  }, []);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    onScroll?.(event);
    if (!autoFollow || event.defaultPrevented) return;
    const list = event.currentTarget;
    const distanceFromBottom =
      list.scrollHeight - list.scrollTop - list.clientHeight;
    setIsFollowing(distanceFromBottom <= normalizedThreshold);
  };

  useEffect(() => {
    if (!autoFollow || !isFollowing) return;
    scrollToLatest();
  }, [
    autoFollow,
    isFollowing,
    messages,
    pendingApprovals,
    scrollToLatest,
    status
  ]);

  useEffect(() => {
    const wasBusy = previousBusyRef.current;
    previousBusyRef.current = isBusy;
    if (isBusy) return;
    if (
      wasBusy &&
      latestCompletedAssistant &&
      latestCompletionKey !== undefined &&
      latestCompletionKey !== previousCompletionKeyRef.current
    ) {
      setCompletionAnnouncement({
        key: latestCompletionKey,
        text: latestCompletedAssistant.text
      });
    }
    previousCompletionKeyRef.current = latestCompletionKey;
  }, [isBusy, latestCompletedAssistant, latestCompletionKey]);

  const setViewport = useCallback((node: HTMLDivElement | null) => {
    listRef.current = node;
    if (viewportRef) viewportRef.current = node;
  }, [viewportRef]);

  const renderMessage = (message: ChatMessage) => (
            <Message
              key={message.id}
              getImageAlt={getImageAlt}
              labels={labels}
              message={message}
              mediaUrlPolicy={mediaUrlPolicy}
              onCopy={onCopyMessage}
              onCopyError={onCopyError}
              onRetry={
                onRetry && message.id === latestAssistantId
                  ? onRetry
                  : undefined
              }
              reasoning={reasoning}
              reasoningLabel={reasoningLabel}
              renderers={renderers}
              showActions={showMessageActions}
              showStatus={showMessageStatus}
            />
  );

  return (
    <>
      <div
        {...props}
        aria-busy={isBusy}
        aria-live={isBusy ? "off" : "polite"}
        aria-relevant="additions"
        className={joinClassNames("zhivex-message-list", className)}
        data-slot="message-list"
        onScroll={handleScroll}
        ref={setViewport}
        role="log"
        tabIndex={0}
      >
      {autoFollow && !isFollowing ? (
        <button
          className="zhivex-button zhivex-button--secondary zhivex-jump-to-latest"
          onClick={scrollToLatest}
          type="button"
        >
          {jumpToLatestLabel ?? labels.jumpToLatest}
        </button>
      ) : null}
      {isEmpty ? (
        emptyState ?? (
          <ChatEmptyState
            labels={labels}
            onStarterPrompt={onStarterPrompt}
            starterPrompts={starterPrompts}
          />
        )
      ) : (
        <>
          {renderMessages ? renderMessages(renderMessage) : messages.map(renderMessage)}
          {pendingApprovals.map((approval) => (
            <ApprovalCard
              key={approvalKey(approval)}
              {...approvalCardProps}
              approval={approval}
              disabled={isBusy}
              labels={labels}
              onDecision={onApproval}
              onDecisionError={onApprovalError}
            />
          ))}
        </>
      )}
      {activity.length > 0
        ? renderActivity?.(activity) ?? (
            <ActivityPanel activity={activity} labels={labels} status={status} />
          )
        : null}
      {isBusy && activity.length === 0 ? (
        <p
          aria-label={labels.activity}
          className="zhivex-activity"
          role="status"
        >
          <span className="zhivex-activity__dots">
            <span aria-hidden="true" />
            <span aria-hidden="true" />
            <span aria-hidden="true" />
          </span>
        </p>
      ) : null}
      </div>
      <p
        aria-atomic="true"
        aria-live="polite"
        className="zhivex-sr-only"
        role="status"
      >
        {completionAnnouncement ? (
          <span key={completionAnnouncement.key}>
            {labels.responseComplete}
            {announceResponseText ? `: ${completionAnnouncement.text}` : ""}
          </span>
        ) : null}
      </p>
    </>
  );
}

const DEFAULT_MAX_ATTACHMENTS = 4;
const DEFAULT_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

export interface ComposerAttachment {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  part: ChatInputPart;
}

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export interface ComposerProps
  extends Omit<
    ComponentPropsWithoutRef<"form">,
    "onSubmit" | "onDrop" | "onDragOver"
  > {
  value: string;
  onValueChange: (value: string) => void;
  onSend: (value: string) => void | ChatSendResult | Promise<void | ChatSendResult>;
  onSendMessage?: (
    input: ChatSendInput
  ) => void | ChatSendResult | Promise<void | ChatSendResult>;
  onSendError?: (error: unknown) => void;
  onStop?: () => void;
  status?: ChatStatus;
  labels?: Partial<ChatLabels>;
  inputCapabilities?: ChatInputCapabilities;
  allowAttachments?: boolean;
  accept?: string;
  maxAttachments?: number;
  maxAttachmentBytes?: number;
  uploadAttachment?: AttachmentUploader;
  onAttachmentError?: (error: Error, file?: File) => void;
  leadingActions?: ReactNode;
  trailingActions?: ReactNode;
  onDrop?: ComponentPropsWithoutRef<"form">["onDrop"];
  onDragOver?: ComponentPropsWithoutRef<"form">["onDragOver"];
  textareaProps?: Omit<
    ComponentPropsWithoutRef<"textarea">,
    "value" | "onChange"
  >;
}

export function Composer({
  value,
  onValueChange,
  onSend,
  onSendMessage,
  onSendError,
  onStop,
  status = "ready",
  labels: labelsOverride,
  inputCapabilities,
  allowAttachments = true,
  accept,
  maxAttachments = DEFAULT_MAX_ATTACHMENTS,
  maxAttachmentBytes = DEFAULT_MAX_ATTACHMENT_BYTES,
  onAttachmentError,
  uploadAttachment,
  leadingActions,
  trailingActions,
  onDrop,
  onDragOver,
  textareaProps,
  className,
  ...props
}: ComposerProps) {
  const labels = useChatLabels(labelsOverride);
  const generatedTextareaId = useId();
  const textareaId = textareaProps?.id ?? generatedTextareaId;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const [attachmentError, setAttachmentError] = useState<string>();
  const isBusy = isBusyStatus(status);
  const modelAccept = getChatAttachmentAccept(inputCapabilities);
  const attachmentsEnabled = allowAttachments && modelAccept !== "" && Boolean(onSendMessage);
  const normalizedMaxAttachments =
    Number.isSafeInteger(maxAttachments) && maxAttachments > 0
      ? maxAttachments
      : DEFAULT_MAX_ATTACHMENTS;
  const normalizedMaxAttachmentBytes =
    Number.isSafeInteger(maxAttachmentBytes) && maxAttachmentBytes > 0
      ? maxAttachmentBytes
      : DEFAULT_MAX_ATTACHMENT_BYTES;
  const { attachments, addFiles: prepareFiles, remove, retry } = useAttachments({
    accept, inputCapabilities, maxAttachments: normalizedMaxAttachments, maxAttachmentBytes: normalizedMaxAttachmentBytes,
    uploadAttachment,
    errors: { limit: labels.attachmentLimit, size: labels.attachmentTooLarge,
      type: labels.attachmentTypeError, read: labels.attachmentReadError },
    onError: (error, file) => { setAttachmentError(error.message); onAttachmentError?.(error, file); }
  });
  const incompatibleAttachment = attachments.some(attachment => {
    try { if (attachment.part) validateChatInputParts([attachment.part], inputCapabilities); return false; } catch { return true; }
  });
  const canSend =
    (value.trim().length > 0 || attachments.length > 0) &&
    !incompatibleAttachment && attachments.every(attachment => attachment.status === "ready") &&
    !isBusy && !textareaProps?.disabled && !textareaProps?.readOnly;
  const addFiles = (files: readonly File[]) => {
    if (!attachmentsEnabled || textareaProps?.disabled || textareaProps?.readOnly) return;
    setAttachmentError(undefined);
    prepareFiles(files);
  };

  const submit = async () => {
    if (!canSend || submittingRef.current) return;
    submittingRef.current = true;
    try {
      if (attachments.length > 0 && onSendMessage) {
        const parts: ChatInputPart[] = [
          ...attachments.flatMap((attachment) => attachment.part ? [attachment.part] : []),
          ...(value.trim().length > 0
            ? ([{ type: "text", text: value }] as const)
            : [])
        ];
        const sentIds = new Set(attachments.map((attachment) => attachment.id));
        const result = await onSendMessage(parts);
        if (result?.status === "error") onSendError?.(result.error);
        if (result === undefined || result.status === "completed") {
          for (const id of sentIds) remove(id);
          setAttachmentError(undefined);
        }
      } else {
        const result = await onSend(value);
        if (result?.status === "error") onSendError?.(result.error);
      }
    } catch (error) {
      onSendError?.(error);
    } finally {
      submittingRef.current = false;
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    textareaProps?.onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void submit();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    textareaProps?.onPaste?.(event);
    if (event.defaultPrevented || !attachmentsEnabled) return;
    const files = [...event.clipboardData.files];
    if (files.length > 0) void addFiles(files);
  };

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    onDrop?.(event);
    if (event.defaultPrevented || !attachmentsEnabled) return;
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    event.preventDefault();
    void addFiles(files);
  };

  const handleDragOver = (event: DragEvent<HTMLFormElement>) => {
    onDragOver?.(event);
    if (!event.defaultPrevented && attachmentsEnabled) event.preventDefault();
  };

  return (
    <form
      {...props}
      className={joinClassNames("zhivex-composer", className)}
      data-slot="composer"
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onSubmit={handleSubmit}
    >
      {attachments.length > 0 ? (
        <ul aria-label={labels.attachments} className="zhivex-composer__attachments">
          {attachments.map((attachment) => (
            <li key={attachment.id} data-attachment-status={attachment.status}>
              {attachment.previewUrl && attachment.mediaType.startsWith("image/") ? (
                <img src={attachment.previewUrl} alt={attachment.name} className="zhivex-attachment-preview" />
              ) : attachment.previewUrl && attachment.mediaType.startsWith("audio/") ? (
                <audio src={attachment.previewUrl} controls aria-label={attachment.name} />
              ) : attachment.previewUrl && attachment.mediaType.startsWith("video/") ? (
                <video src={attachment.previewUrl} controls preload="metadata" playsInline aria-label={attachment.name} className="zhivex-video" />
              ) : null}
              {attachment.status === "reading" || attachment.status === "uploading" ? (
                <progress value={attachment.progress} max={1} aria-label={`${labels.attachmentPreparing}: ${attachment.name}`} />
              ) : null}
              {attachment.status === "error" ? (
                <button type="button" onClick={() => retry(attachment.id)}>{labels.retry}</button>
              ) : null}
              <span>
                <strong>{attachment.name}</strong>
                <small>{formatFileSize(attachment.size)}</small>
              </span>
              <button
                aria-label={`${labels.removeAttachment}: ${attachment.name}`}
                onClick={() => remove(attachment.id)}
                type="button"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {attachmentError || incompatibleAttachment ? (
        <p className="zhivex-composer__error" role="alert">
          {attachmentError ?? labels.attachmentTypeError}
        </p>
      ) : null}
      {leadingActions || attachmentsEnabled ? (
        <span className="zhivex-composer__leading-actions">
          {leadingActions}
          {attachmentsEnabled ? (
            <>
              <input
                accept={accept ?? modelAccept}
                className="zhivex-sr-only"
                multiple
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  const files = [...(event.currentTarget.files ?? [])];
                  event.currentTarget.value = "";
                  void addFiles(files);
                }}
                ref={fileInputRef}
                type="file"
              />
              <button
                aria-label={labels.attachFiles}
                className="zhivex-composer__attach"
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                {labels.attachFiles}
              </button>
            </>
          ) : null}
        </span>
      ) : null}
      <label className="zhivex-sr-only" htmlFor={textareaId}>
        {labels.inputLabel}
      </label>
      <textarea
        {...textareaProps}
        aria-label={textareaProps?.["aria-label"] ?? labels.inputLabel}
        id={textareaId}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        placeholder={textareaProps?.placeholder ?? labels.inputPlaceholder}
        rows={textareaProps?.rows ?? 1}
        value={value}
      />
      {trailingActions ? (
        <span className="zhivex-composer__trailing-actions">
          {trailingActions}
        </span>
      ) : null}
      {isBusy && onStop ? (
        <button
          key="stop"
          className="zhivex-button zhivex-button--stop"
          onClick={(event) => { event.preventDefault(); onStop(); }}
          type="button"
        >
          {labels.stop}
        </button>
      ) : (
        <button
          key="send"
          className="zhivex-button zhivex-button--primary"
          disabled={!canSend}
          type="submit"
        >
          {labels.send}
        </button>
      )}
    </form>
  );
}

export interface ChatController {
  inputCapabilities?: ChatInputCapabilities;
  state: ChatState;
  input: string;
  setInput: (value: string) => void;
  send: (input?: string) => Promise<void>;
  sendMessage?: (input: ChatSendInput) => Promise<void>;
  sendMessageWithResult?: (input: ChatSendInput) => Promise<ChatSendResult>;
  stop: () => void;
  reload: () => Promise<void>;
  canReconnect?: boolean;
  reconnect?: () => Promise<ChatSendResult>;
  canReload?: boolean;
  resolveApproval: (
    approvalRequestId: string,
    approve: boolean,
    reason?: string,
    provider?: string
  ) => Promise<void>;
}

export interface ZhivexChatProps
  extends Omit<ChatRootProps, "children" | "label"> {
  controller: ChatController;
  /** Application-owned activity rendered from the same external snapshot. */
  runtimeActivity?: ReactNode;
  /** Application-owned reviews, for example ReviewCard with opaque callbacks. */
  reviews?: ReactNode;
  agentRunsProps?: Omit<AgentRunsPanelProps, "runs">;
  showAgentRuns?: boolean;
  header?: ReactNode;
  emptyState?: ReactNode;
  renderers?: MessagePartRenderers;
  labels?: Partial<ChatLabels>;
  mediaUrlPolicy?: MediaUrlPolicy;
  getImageAlt?: MessagePartRendererProps["getImageAlt"];
  starterPrompts?: readonly string[];
  onStarterPrompt?: (prompt: string) => void;
  formatError?: (error: Error) => ReactNode;
  showErrorDetails?: boolean;
  MessageListComponent?: ComponentType<MessageListProps>;
  messageListProps?: Omit<
    MessageListProps,
    | "messages"
    | "status"
    | "pendingApprovals"
    | "activity"
    | "onApproval"
    | "onApprovalError"
    | "renderers"
    | "emptyState"
    | "labels"
    | "mediaUrlPolicy"
    | "getImageAlt"
    | "starterPrompts"
    | "onStarterPrompt"
  >;
  onApproval?: (
    approval: AgentApprovalRequest,
    approved: boolean,
    reason?: string
  ) => void | Promise<void>;
  onApprovalError?: ApprovalCardProps["onDecisionError"];
  onRetry?: () => void | Promise<void>;
  composerProps?: Omit<
    ComposerProps,
    | "value"
    | "onValueChange"
    | "onSend"
    | "onSendMessage"
    | "onStop"
    | "status"
    | "labels"
  >;
}

export function ZhivexChat({
  controller,
  runtimeActivity,
  reviews,
  agentRunsProps,
  showAgentRuns = true,
  header,
  emptyState,
  renderers,
  labels: labelsOverride,
  mediaUrlPolicy,
  getImageAlt,
  starterPrompts,
  onStarterPrompt,
  formatError,
  showErrorDetails = false,
  messageListProps,
  MessageListComponent = MessageList,
  onApproval,
  onApprovalError,
  onRetry,
  composerProps,
  className,
  ...props
}: ZhivexChatProps) {
  const labels = useChatLabels(labelsOverride);
  const error = controller.state.error;
  const handleApproval =
    onApproval ??
    ((
      approval: AgentApprovalRequest,
      approved: boolean,
      reason?: string
    ) =>
      controller.resolveApproval(
        approval.id,
        approved,
        reason,
        approval.provider
      ));
  const retry =
    onRetry ??
    (controller.canReconnect && controller.reconnect ? async () => { await controller.reconnect!(); } : undefined) ??
    (controller.canReload === true ? () => controller.reload() : undefined);
  const handleStarterPrompt =
    onStarterPrompt ?? ((prompt: string) => controller.setInput(prompt));

  return (
    <ChatRoot {...props} className={className} label={labels.chat}>
      {header ? (
        <header className="zhivex-chat__header" data-slot="chat-header">
          {header}
        </header>
      ) : null}
      {showAgentRuns && controller.state.runs?.length ? <AgentRunsPanel {...agentRunsProps} runs={controller.state.runs} /> : null}
      <MessageListComponent
        {...messageListProps}
        activity={controller.state.activity}
        emptyState={emptyState}
        getImageAlt={getImageAlt}
        labels={labels}
        messages={controller.state.messages}
        mediaUrlPolicy={mediaUrlPolicy}
        onApproval={handleApproval}
        onApprovalError={onApprovalError}
        onRetry={retry ? () => retry() : undefined}
        onStarterPrompt={handleStarterPrompt}
        pendingApprovals={controller.state.pendingApprovals}
        renderers={renderers}
        starterPrompts={starterPrompts}
        status={controller.state.status}
      />
      {runtimeActivity != null ? (
        <div className="zhivex-chat__runtime-activity" data-slot="runtime-activity">
          {runtimeActivity}
        </div>
      ) : null}
      {reviews != null ? (
        <div className="zhivex-chat__reviews" data-slot="reviews">
          {reviews}
        </div>
      ) : null}
      {error ? (
        <div className="zhivex-error" data-slot="error" role="alert">
          <span>{formatError?.(error) ?? labels.error}</span>
          {showErrorDetails ? (
            <details>
              <summary>{labels.errorDetails}</summary>
              <pre>{error.message}</pre>
            </details>
          ) : null}
          {retry ? (
            <button
              className="zhivex-button zhivex-button--secondary"
              onClick={() => void retry()}
              type="button"
            >
              {labels.retry}
            </button>
          ) : null}
        </div>
      ) : null}
      <Composer
        inputCapabilities={controller.inputCapabilities}
        {...composerProps}
        labels={labels}
        onSend={(value) =>
          controller.sendMessageWithResult
            ? controller.sendMessageWithResult(value)
            : controller.send(value)
        }
        onSendMessage={controller.sendMessageWithResult ?? controller.sendMessage}
        onStop={controller.stop}
        onValueChange={controller.setInput}
        status={controller.state.status}
        value={controller.input}
      />
    </ChatRoot>
  );
}
