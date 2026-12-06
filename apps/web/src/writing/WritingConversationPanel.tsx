/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { useLayoutEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { MessageId } from "@t3tools/contracts";
import type { WritingAssistant } from "./WritingWorkspace";
import type { WritingDocument } from "./writing.logic";
import {
  readWritingConversationReply,
  readWritingReplyPreview,
  writingActionProblem,
  writingConversationSource,
  type WritingAction,
  type WritingConversationInput,
} from "./writing.conversation";

type ProposedAction = { index: number; action: WritingAction };

function actionLabel(action: WritingAction, document: WritingDocument) {
  switch (action.kind) {
    case "add_annotation":
      return `${action.highlight === "comment" ? "Note" : action.highlight === "good" ? "Good" : "Unclear"} on “${action.quote}”${action.note ? ` · ${action.note}` : ""}`;
    case "add_todo":
      return `Add todo · ${action.text}`;
    case "set_todo_done":
      return `${action.done ? "Check off" : "Reopen"} · ${document.todos.find((todo) => todo.id === action.todoId)?.text ?? "Todo"}`;
    case "replace_text":
      return `Replace in ${action.target}${action.reason ? ` · ${action.reason}` : ""}`;
    case "set_face":
      return `Set face to ${action.face}${action.reason ? ` · ${action.reason}` : ""}`;
  }
}

export function WritingConversationPanel({
  document,
  project,
  conversation,
  draft,
  onDraft,
  onApply,
  onOpenTarget,
  onSettings,
}: {
  document: WritingDocument;
  project: string | undefined;
  conversation: WritingAssistant["conversation"];
  draft: WritingConversationInput;
  onDraft: (draft: WritingConversationInput, submitted?: WritingConversationInput) => void;
  onApply: (
    id: MessageId,
    actions: readonly ProposedAction[],
    earlierDraft: string | undefined,
  ) => void;
  onOpenTarget: (id: string, todo: boolean) => void;
  onSettings: () => void;
}) {
  const [submitted, setSubmitted] = useState(false);
  const source = writingConversationSource(document);
  const messages = conversation?.messages ?? [];
  const composer = useRef<HTMLFormElement>(null);
  const latest = messages.at(-1)?.turn.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the composer into view when the latest turn changes
  useLayoutEffect(() => {
    if (latest) composer.current?.scrollIntoView({ block: "nearest" });
  }, [latest]);
  return (
    <section className="whisk-conversation" aria-label="Document conversation">
      {project && <p className="whisk-panel-hint">Project context · {project}</p>}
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
          Ask about this draft, or ask for notes, highlights, and todos.
        </p>
      )}
      {messages.map(({ turn, status, text, streaming, earlierDraft }, index) => {
        if (!status && index < messages.length - 1) return null;
        const complete = status === "completed" && !streaming;
        const response = complete ? readWritingConversationReply(text) : null;
        const reply = response?.reply ?? (streaming ? readWritingReplyPreview(text) : "");
        const revision = document.revisions?.find((item) => item.id === turn.revisionId);
        const ready =
          response?.actions.filter(
            ({ index, action }) =>
              !turn.applied.some((item) => item.index === index) &&
              !writingActionProblem(document, turn, action, source, earlierDraft),
          ) ?? [];
        return (
          <article className="whisk-conversation-turn" key={turn.id}>
            <div className="whisk-conversation-message">
              <strong>You</strong>
              <p>{turn.text}</p>
              {turn.quote && <blockquote>{turn.quote}</blockquote>}
              {revision && <small>Revision · {revision.name}</small>}
            </div>
            <div className="whisk-conversation-reply">
              <strong>Agent</strong>
              {turn.source !== source && <small>Based on an earlier draft</small>}
              {reply ? (
                <ReactMarkdown remarkPlugins={[remarkGfm]} disallowedElements={["img"]}>
                  {reply}
                </ReactMarkdown>
              ) : (
                <p className="whisk-panel-hint">
                  {complete
                    ? "The agent finished without a reply."
                    : status === "failed"
                      ? "The agent could not finish this turn."
                      : status === "interrupted" || status === "cancelled"
                        ? "This turn was stopped."
                        : status === "rolled_back"
                          ? "This turn was rolled back."
                          : status === "waiting"
                            ? "The agent is waiting for input. Open its thread to continue."
                            : conversation?.error && !status
                              ? "This reply is unavailable."
                              : "Writing reply…"}
                </p>
              )}
              {response?.actions.length ? (
                <div className="whisk-proposed-actions">
                  {ready.length > 1 && (
                    <button
                      type="button"
                      className="whisk-primary"
                      onClick={() => onApply(turn.id, ready, earlierDraft)}
                    >
                      Apply all
                    </button>
                  )}
                  {response.actions.map((proposal) => {
                    const applied = turn.applied.find((item) => item.index === proposal.index);
                    const problem = applied
                      ? undefined
                      : writingActionProblem(document, turn, proposal.action, source, earlierDraft);
                    const todo =
                      proposal.action.kind === "add_todo" ||
                      proposal.action.kind === "set_todo_done";
                    const targetExists =
                      applied &&
                      (proposal.action.kind === "add_annotation"
                        ? document.annotations.some((item) => item.id === applied.targetId)
                        : todo
                          ? document.todos.some((item) => item.id === applied.targetId)
                          : false);
                    return (
                      <div className="whisk-conversation-action" key={proposal.index}>
                        <p>{actionLabel(proposal.action, document)}</p>
                        {targetExists && applied ? (
                          <button
                            type="button"
                            onClick={() => onOpenTarget(applied.targetId, todo)}
                          >
                            View applied change
                          </button>
                        ) : applied ? (
                          <small>Applied</small>
                        ) : problem ? (
                          <small>{problem}</small>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onApply(turn.id, [proposal], earlierDraft)}
                          >
                            Apply
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </article>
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
      <form
        className="whisk-conversation-compose"
        ref={composer}
        onSubmit={(event) => {
          event.preventDefault();
          if (!conversation?.available || conversation.busy || submitted || !draft.text.trim())
            return;
          setSubmitted(true);
          void conversation
            .send(draft)
            .then((sent) => {
              if (sent) onDraft({ text: "" }, draft);
            })
            .finally(() => setSubmitted(false));
        }}
      >
        {draft.quote && (
          <div className="whisk-conversation-selection">
            <blockquote>{draft.quote}</blockquote>
            <button
              type="button"
              onClick={() =>
                onDraft({
                  text: draft.text,
                  ...(draft.revisionId ? { revisionId: draft.revisionId } : {}),
                })
              }
            >
              Remove selection
            </button>
          </div>
        )}
        <label className="whisk-field">
          <span>Message</span>
          <textarea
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
            placeholder="Ask about this document…"
            maxLength={2_000}
            rows={3}
            readOnly={submitted}
          />
        </label>
        {Boolean(document.revisions?.length) && (
          <label className="whisk-field">
            <span>Reference revision</span>
            <select
              value={draft.revisionId ?? ""}
              onChange={(event) => {
                const { revisionId: _previous, ...rest } = draft;
                onDraft(event.target.value ? { ...rest, revisionId: event.target.value } : rest);
              }}
            >
              <option value="">Current draft</option>
              {[...(document.revisions ?? [])].reverse().map((revision) => (
                <option value={revision.id} key={revision.id}>
                  {revision.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="whisk-card-actions">
          <button
            type="submit"
            className="whisk-primary"
            disabled={
              !conversation?.available || conversation.busy || submitted || !draft.text.trim()
            }
          >
            Send
          </button>
          {conversation?.busy && conversation.thread && (
            <button type="button" onClick={conversation.stop}>
              Stop
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
