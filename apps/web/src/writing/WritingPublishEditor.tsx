/* oxlint-disable shadcn/no-unknown-classes -- Publish uses the feature stylesheet. */
import { useLayoutEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { MessageId } from "@t3tools/contracts";
import type { WritingAssistant } from "./WritingWorkspace";
import type { WritingDocument } from "./writing.logic";
import {
  readWritingConversationReply,
  readWritingReplyPreview,
  resolvePublishReplaceTarget,
  writingActionProblem,
  writingConversationSource,
  type PublishEditorContext,
  type WritingAction,
  type WritingConversationInput,
} from "./writing.conversation";
import { measureLinkedInPost, shipChecks } from "./WritingPublish";
import type {
  LinkedInFormat,
  LinkedInKit,
  LinkedInSeries,
  ResolvedLinkedInPost,
} from "./writing.publish";

type ProposedAction = { index: number; action: WritingAction };

interface EditorScope {
  readonly post: boolean;
  readonly comment: boolean;
  readonly format: boolean;
  readonly style: boolean;
  readonly render: boolean;
  readonly checks: boolean;
  readonly previousPost: boolean;
  readonly extra: boolean;
}

const DEFAULT_SCOPE: EditorScope = {
  post: true,
  comment: true,
  format: true,
  style: true,
  render: true,
  checks: true,
  previousPost: true,
  extra: false,
};

/** Splits two versions into a shared prefix, changed middle, and shared suffix for del/ins display. */
function inlineDiff(before: string, after: string) {
  if (before === after) return { prefix: before, removed: "", added: "", suffix: "" };
  const a = [...before];
  const b = [...after];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  // Pull back to the nearest whitespace boundary when cutting inside a word, so diffs read naturally.
  while (start > 0 && !/\s/.test(a[start - 1]!) && (start < endA || start < endB)) start--;
  return {
    prefix: a.slice(0, start).join(""),
    removed: a.slice(start, endA).join(""),
    added: b.slice(start, endB).join(""),
    suffix: a.slice(endA).join(""),
  };
}

function targetLabel(
  target: string,
  document: WritingDocument,
  resolved: ResolvedLinkedInPost,
  quote: string,
  series: LinkedInSeries | undefined,
) {
  const match = resolvePublishReplaceTarget(document, target, quote, series);
  if (match?.kind === "comment") return { label: "First comment", inComment: true };
  if (match?.kind === "slot")
    return { label: match.part.slot.label || match.part.slot.kind, inComment: false };
  if (target === "comment") return { label: "First comment", inComment: true };
  if (target === "post") return { label: "Post", inComment: false };
  const slot = [...resolved.before, ...resolved.after].find((item) => item.slot.id === target);
  return { label: slot?.slot.label || target, inComment: false };
}

export function PublishEditor({
  document,
  kit,
  format,
  series,
  resolvedPost,
  postText,
  commentText,
  protectBlankLines,
  previousPost,
  conversation,
  draft,
  extraContext,
  dismissed,
  onDraft,
  onExtraContext,
  onApply,
  onDismiss,
  onShowInPost,
  onSettings,
}: {
  document: WritingDocument;
  kit: LinkedInKit;
  format: LinkedInFormat | undefined;
  series: LinkedInSeries | undefined;
  resolvedPost: ResolvedLinkedInPost;
  postText: string;
  commentText: string;
  protectBlankLines: boolean;
  previousPost:
    | {
        readonly episode?: number | undefined;
        readonly title: string;
        readonly text: string;
        readonly comment?: string | undefined;
      }
    | undefined;
  conversation: WritingAssistant["conversation"];
  draft: WritingConversationInput;
  extraContext: string;
  dismissed: ReadonlySet<string>;
  onDraft: (draft: WritingConversationInput, submitted?: WritingConversationInput) => void;
  onExtraContext: (text: string) => void;
  onApply: (
    id: MessageId,
    actions: readonly ProposedAction[],
    earlierDraft: string | undefined,
  ) => void;
  onDismiss: (key: string) => void;
  onShowInPost: (target: string, quote: string) => void;
  onSettings: () => void;
}) {
  const [scope, setScope] = useState<EditorScope>(DEFAULT_SCOPE);
  const [submitted, setSubmitted] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const source = writingConversationSource(document);
  const messages = conversation?.messages ?? [];
  const latest = messages.at(-1)?.turn.id;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the newest editor reply in view when a turn arrives
  useLayoutEffect(() => {
    if (latest) messagesEndRef.current?.scrollIntoView({ block: "nearest" });
  }, [latest]);

  const toggle = (key: keyof EditorScope) =>
    setScope((current) => ({ ...current, [key]: !current[key] }));

  const buildPublishContext = (): PublishEditorContext => {
    const hookText = resolvedPost.hook ? resolvedPost.hook.shown : null;
    const commentMax = resolvedPost.comment.slot?.maxCharsPerLine;
    const facts =
      hostRef.current && (scope.render || scope.checks)
        ? measureLinkedInPost(hostRef.current, postText, commentText, {
            hook: hookText,
            commentMax,
          })
        : undefined;
    const checks =
      facts && scope.checks
        ? shipChecks(
            facts,
            postText,
            commentText,
            protectBlankLines,
            hookText !== null && !hookText.trim(),
          )
        : undefined;
    const slots = [...resolvedPost.before, ...resolvedPost.after].map((part) => ({
      id: part.slot.id,
      kind: part.slot.kind,
      label: part.slot.label,
      text: part.text,
      ...(part.slot.maxCharsPerLine ? { maxCharsPerLine: part.slot.maxCharsPerLine } : {}),
    }));
    return {
      ...(scope.post ? { post: postText, body: document.text, slots } : {}),
      ...(scope.comment ? { comment: commentText } : {}),
      ...(scope.format && format
        ? {
            format: {
              name: format.name,
              kind: format.kind,
              ...(series ? { seriesName: series.name, total: series.total } : {}),
              ...(document.linkedInPost?.episode !== undefined
                ? { episode: document.linkedInPost.episode }
                : {}),
              ...(document.linkedInPost?.face ? { face: document.linkedInPost.face } : {}),
              faces: kit.faces,
              slots: format.slots.map((slot) => ({
                id: slot.id,
                kind: slot.kind,
                label: slot.label,
                template: slot.template,
                ...(slot.maxCharsPerLine ? { maxCharsPerLine: slot.maxCharsPerLine } : {}),
              })),
            },
          }
        : {}),
      ...(scope.style && kit.houseStyle.trim() ? { style: kit.houseStyle } : {}),
      ...(scope.render && facts ? { render: facts } : {}),
      ...(checks ? { checks } : {}),
      ...(scope.previousPost && previousPost ? { previousPost } : {}),
      ...(scope.extra && extraContext.trim() ? { extraContext: extraContext.trim() } : {}),
    };
  };

  const submit = async () => {
    if (!conversation?.available || conversation.busy || submitted || !draft.text.trim()) return;
    setSubmitted(true);
    const input: WritingConversationInput = {
      ...draft,
      publish: buildPublishContext(),
    };
    const sent = await conversation.send(input);
    if (sent) onDraft({ text: "" }, draft);
    setSubmitted(false);
  };

  const previousLabel = previousPost
    ? previousPost.episode !== undefined
      ? `Post ${String(previousPost.episode).padStart(2, "0")}`
      : "Previous post"
    : "Previous post";

  return (
    <section className="whisk-ed" aria-label="Publish editor" ref={hostRef}>
      <div className="whisk-ed-sees">
        <div className="whisk-ed-sees-label">The editor sees</div>
        <div className="whisk-chips" role="group" aria-label="Context sent to the editor">
          <button type="button" aria-pressed={scope.post} onClick={() => toggle("post")}>
            Post
          </button>
          <button type="button" aria-pressed={scope.comment} onClick={() => toggle("comment")}>
            First comment
          </button>
          <button
            type="button"
            aria-pressed={scope.format && Boolean(format)}
            disabled={!format}
            onClick={() => toggle("format")}
          >
            {format ? `Format · ${format.name || "Untitled"}` : "Format"}
          </button>
          <button type="button" aria-pressed={scope.style} onClick={() => toggle("style")}>
            Style
          </button>
          <button type="button" aria-pressed={scope.render} onClick={() => toggle("render")}>
            Phone + laptop render
          </button>
          <button type="button" aria-pressed={scope.checks} onClick={() => toggle("checks")}>
            Checks
          </button>
          <button
            type="button"
            aria-pressed={scope.previousPost && Boolean(previousPost)}
            disabled={!previousPost}
            onClick={() => toggle("previousPost")}
          >
            {previousLabel}
          </button>
          <button type="button" aria-pressed={scope.extra} onClick={() => toggle("extra")}>
            Extra context
          </button>
        </div>
        {scope.extra && (
          <textarea
            className="whisk-ed-extra"
            aria-label="Extra context"
            placeholder="Paste notes, numbers, or game stats for the editor…"
            maxLength={20_000}
            rows={3}
            value={extraContext}
            onChange={(event) => onExtraContext(event.target.value)}
          />
        )}
      </div>

      <div className="whisk-ed-msgs">
        {conversation?.history && (
          <div>
            <button
              type="button"
              className="whisk-text-action"
              disabled={conversation.history.loading}
              onClick={conversation.history.load}
            >
              {conversation.history.loading ? "Loading earlier messages…" : "Load earlier messages"}
            </button>
            {conversation.history.error && (
              <p className="whisk-error" role="alert">
                {conversation.history.error}
              </p>
            )}
          </div>
        )}
        {!messages.length && (
          <p className="whisk-panel-hint">
            Ask the editor to tighten the hook, check phone wrapping, or polish the first comment.
            Nothing changes until you apply it.
          </p>
        )}
        {messages.map(({ turn, status, text, streaming, earlierDraft }, index) => {
          if (!status && index < messages.length - 1) return null;
          const complete = status === "completed" && !streaming;
          const response = complete ? readWritingConversationReply(text) : null;
          const reply = response?.reply ?? (streaming ? readWritingReplyPreview(text) : "");
          const liveTurn = document.conversation?.turns.find((item) => item.id === turn.id) ?? turn;
          return (
            <div className="whisk-ed-turn" key={turn.id}>
              <div className="whisk-ed-me">{turn.text}</div>
              <div className="whisk-ed-reply">
                {turn.source !== source && (
                  <small className="whisk-ed-earlier">Based on an earlier draft</small>
                )}
                {reply ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]}>
                    {reply}
                  </ReactMarkdown>
                ) : (
                  <p className="whisk-panel-hint">
                    {complete
                      ? "The editor finished without a reply."
                      : status === "failed"
                        ? "The editor could not finish this turn."
                        : status === "interrupted" || status === "cancelled"
                          ? "This turn was stopped."
                          : status === "rolled_back"
                            ? "This turn was rolled back."
                            : status === "waiting"
                              ? "The editor is waiting for input. Open its thread to continue."
                              : conversation?.error && !status
                                ? "This reply is unavailable."
                                : "Reading the post…"}
                  </p>
                )}
                {response?.actions.map((proposal) => {
                  const key = `${document.id}:${turn.id}:${proposal.index}`;
                  if (dismissed.has(key)) return null;
                  const applied = liveTurn.applied.some((item) => item.index === proposal.index);
                  const problem = applied
                    ? undefined
                    : writingActionProblem(
                        document,
                        liveTurn,
                        proposal.action,
                        source,
                        earlierDraft,
                        series,
                      );
                  if (proposal.action.kind === "replace_text") {
                    const action = proposal.action;
                    const diff = inlineDiff(action.quote, action.replacement);
                    const info = targetLabel(
                      action.target,
                      document,
                      resolvedPost,
                      action.quote,
                      series,
                    );
                    const stale = !applied && Boolean(problem);
                    return (
                      <article
                        className="whisk-ed-sug"
                        key={proposal.index}
                        data-applied={applied || undefined}
                        data-stale={stale || undefined}
                      >
                        <div className="whisk-ed-why">
                          {info.label}
                          {action.reason ? ` · ${action.reason}` : ""}
                        </div>
                        <div className="whisk-ed-diff">
                          {diff.prefix}
                          {diff.removed && <del>{diff.removed}</del>}
                          {diff.added && <ins>{diff.added}</ins>}
                          {diff.suffix}
                        </div>
                        <div className="whisk-fmt-row">
                          {applied ? (
                            <span className="whisk-ed-status">Applied</span>
                          ) : stale ? (
                            <span className="whisk-ed-stale">Stale · {problem}</span>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="whisk-fmt-button"
                                data-primary
                                data-small
                                onClick={() => onApply(turn.id, [proposal], earlierDraft)}
                              >
                                Apply
                              </button>
                              <button
                                type="button"
                                className="whisk-fmt-button"
                                data-small
                                onClick={() => onShowInPost(action.target, action.quote)}
                              >
                                {info.inComment ? "Show in comment" : "Show in post"}
                              </button>
                            </>
                          )}
                          {!applied && (
                            <button
                              type="button"
                              className="whisk-fmt-button"
                              data-small
                              onClick={() => onDismiss(key)}
                            >
                              Dismiss
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  }
                  if (proposal.action.kind === "set_face") {
                    const action = proposal.action;
                    const currentFace = document.linkedInPost?.face;
                    const mood = kit.faces.find((face) => face.glyph === action.face)?.mood;
                    const stale = !applied && Boolean(problem);
                    return (
                      <article
                        className="whisk-ed-sug"
                        key={proposal.index}
                        data-applied={applied || undefined}
                        data-stale={stale || undefined}
                      >
                        <div className="whisk-ed-why">
                          Face{action.reason ? ` · ${action.reason}` : ""}
                        </div>
                        <div className="whisk-ed-diff">
                          {currentFace && (
                            <>
                              <del>{currentFace}</del>{" "}
                            </>
                          )}
                          <ins>
                            {action.face}
                            {mood ? ` (${mood})` : ""}
                          </ins>
                        </div>
                        <div className="whisk-fmt-row">
                          {applied ? (
                            <span className="whisk-ed-status">Applied</span>
                          ) : stale ? (
                            <span className="whisk-ed-stale">{problem}</span>
                          ) : (
                            <button
                              type="button"
                              className="whisk-fmt-button"
                              data-primary
                              data-small
                              onClick={() => onApply(turn.id, [proposal], earlierDraft)}
                            >
                              Apply
                            </button>
                          )}
                          {!applied && (
                            <button
                              type="button"
                              className="whisk-fmt-button"
                              data-small
                              onClick={() => onDismiss(key)}
                            >
                              Dismiss
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  }
                  const summary =
                    proposal.action.kind === "add_todo"
                      ? `Add todo · ${proposal.action.text}`
                      : proposal.action.kind === "set_todo_done"
                        ? `${proposal.action.done ? "Check off" : "Reopen"} todo`
                        : `Note · ${proposal.action.note || proposal.action.quote}`;
                  return (
                    <article
                      className="whisk-ed-sug"
                      key={proposal.index}
                      data-applied={applied || undefined}
                      data-stale={(!applied && Boolean(problem)) || undefined}
                    >
                      <div className="whisk-ed-why">{summary}</div>
                      <div className="whisk-fmt-row">
                        {applied ? (
                          <span className="whisk-ed-status">Applied</span>
                        ) : problem ? (
                          <span className="whisk-ed-stale">{problem}</span>
                        ) : (
                          <button
                            type="button"
                            className="whisk-fmt-button"
                            data-primary
                            data-small
                            onClick={() => onApply(turn.id, [proposal], earlierDraft)}
                          >
                            Apply
                          </button>
                        )}
                        {!applied && (
                          <button
                            type="button"
                            className="whisk-fmt-button"
                            data-small
                            onClick={() => onDismiss(key)}
                          >
                            Dismiss
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          );
        })}
        {conversation?.error && (
          <p className="whisk-error" role="alert">
            {conversation.error}
          </p>
        )}
        {!conversation?.available && (
          <button type="button" className="whisk-text-action" onClick={onSettings}>
            Open Agent settings
          </button>
        )}
        <div ref={messagesEndRef} />
      </div>

      <form
        className="whisk-ed-composer"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <textarea
          aria-label="Ask the editor"
          placeholder="Ask the editor…"
          maxLength={2_000}
          rows={3}
          readOnly={submitted}
          value={draft.text}
          onChange={(event) => onDraft({ ...draft, text: event.target.value })}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.metaKey || event.ctrlKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="whisk-ed-composer-foot">
          <span>
            {conversation?.modelLabel ? `${conversation.modelLabel} · ` : ""}suggestions only, you
            apply
          </span>
          <div className="whisk-fmt-row">
            {conversation?.busy && conversation.thread && (
              <button
                type="button"
                className="whisk-fmt-button"
                data-small
                onClick={conversation.stop}
              >
                Stop
              </button>
            )}
            <button
              type="submit"
              className="whisk-fmt-button"
              data-primary
              data-small
              disabled={
                !conversation?.available || conversation.busy || submitted || !draft.text.trim()
              }
            >
              Send
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
