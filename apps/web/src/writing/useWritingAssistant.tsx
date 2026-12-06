/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type ThreadId,
} from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Option from "effect/Option";
import { useScratchProject } from "../hooks/useScratchProject";
import {
  useEnvironments,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { useEnvironmentThread, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useAtomCommand } from "../state/use-atom-command";
import { primaryServerSettingsAtom } from "../state/server";
import { useProjects } from "../state/entities";
import { newMessageId, newThreadId } from "../lib/utils";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  applyWritingAssistance,
  applyHighlightReply,
  parseWritingAssistance,
  writingAssistantPrompt,
  type WritingDocument,
  type WritingFolder,
  type WritingStore,
  type WritingPurpose,
} from "./writing.logic";
import {
  prepareWritingTurn,
  readWritingTurnDraft,
  writingProjectContext,
  type WritingConversationInput,
} from "./writing.conversation";
import type { WritingAssistant } from "./WritingWorkspace";

const nowIso = () => new Date().toISOString();

interface Request {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
  readonly documentId: string;
  readonly original: WritingDocument;
  readonly purpose: WritingPurpose;
  readonly store: WritingStore;
}

const UNUSABLE_RESPONSE =
  "The assistant did not return a usable response. Your draft and previous suggestions are unchanged. Open its thread to inspect the response or try again.";

const activeRun = (status: string) =>
  ["preparing", "queued", "starting", "running", "waiting"].includes(status);

export function useWritingAssistant(
  folder: WritingFolder | null | undefined,
  document: WritingDocument,
  store: WritingStore,
): WritingAssistant {
  const primaryId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const providersByEnvironment = useEnvironmentProviders();
  const settings = useAtomValue(primaryServerSettingsAtom);
  const { scratchEnvironmentId, scratchWorkspaceRootFor, openScratchProject } = useScratchProject();
  const binding = document.conversation;
  const environmentId =
    binding?.environmentId ?? folder?.environmentId ?? primaryId ?? scratchEnvironmentId(null);
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const [projectChoice, setProjectChoice] = useState("");
  const hasScratch = scratchWorkspaceRootFor(environmentId) !== null;
  const workspaceProject =
    projectChoice === "scratch" && hasScratch
      ? undefined
      : (projects.find((project) => project.id === projectChoice) ??
        projects.find((project) => project.id === folder?.projectId));
  const hasWorkspace = workspaceProject !== undefined || hasScratch;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interrupt = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const loadEarlierHistory = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    reportFailure: false,
  });
  const [choice, setChoice] = useState("");
  const [request, setRequest] = useState<Request | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const generation = useRef(0);
  const consumed = useRef<ThreadId | null>(null);
  const detail = useEnvironmentThread(request?.environmentId ?? null, request?.threadId ?? null);
  const conversationDetail = useEnvironmentThread(
    binding?.environmentId ?? null,
    binding?.threadId ?? null,
  );
  const conversationProjection = Option.getOrUndefined(conversationDetail.data);
  const sendingRef = useRef(new Set<string>());
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const [conversationErrors, setConversationErrors] = useState<Readonly<Record<string, string>>>(
    {},
  );
  const providers = environmentId === null ? [] : (providersByEnvironment.get(environmentId) ?? []);
  const options = providers
    .filter(
      (provider) =>
        provider.enabled &&
        provider.installed &&
        provider.status !== "error" &&
        provider.auth.status !== "unauthenticated",
    )
    .flatMap((provider) =>
      provider.models
        .filter((model) => !model.isLegacy)
        .map((model) => ({
          key: JSON.stringify([provider.instanceId, model.slug]),
          selection: {
            instanceId: provider.instanceId,
            model: model.slug,
          } satisfies ModelSelection,
          label: `${provider.displayName ?? provider.driver} · ${model.name}`,
        })),
    );
  const environmentSettings = environments.find(
    (environment) => environment.environmentId === environmentId,
  )?.serverConfig?.settings;
  const preferred = environmentSettings?.defaultModelSelection ?? settings.defaultModelSelection;
  const selected =
    options.find((option) => option.key === choice) ??
    options.find(
      (option) =>
        option.selection.instanceId === preferred?.instanceId &&
        option.selection.model === preferred.model,
    ) ??
    options[0];
  const messages = (() => {
    const runs = new Map(conversationProjection?.runs.map((run) => [run.userMessageId, run]));
    const prompts = new Map<MessageId, string>();
    const replies = new Map<string, { text: string; streaming: boolean }>();
    for (const message of conversationProjection?.messages ?? []) {
      if (message.role === "user") prompts.set(message.id, message.text);
      if (message.role === "assistant" && message.runId) replies.set(message.runId, message);
    }
    // Older pages add timeline items without repopulating the message projection.
    for (const { item } of conversationProjection?.visibleTurnItems ?? []) {
      if (item.type === "user_message" && !item.textOmitted) prompts.set(item.messageId, item.text);
      if (item.type === "assistant_message" && item.runId && !item.textOmitted)
        replies.set(item.runId, item);
    }
    return (binding?.turns ?? []).map((turn) => {
      const run = runs.get(turn.id);
      const reply = run && replies.get(run.id);
      return {
        turn,
        status: run?.status,
        text: reply?.text ?? "",
        streaming: reply?.streaming ?? false,
        earlierDraft: readWritingTurnDraft(prompts.get(turn.id)),
      };
    });
  })();
  const lastMessage = messages.at(-1);
  const conversationError =
    Option.getOrUndefined(conversationDetail.error) ??
    (conversationDetail.status === "deleted"
      ? "The original conversation is no longer available on its environment."
      : null) ??
    conversationErrors[document.id] ??
    null;
  const conversationBusy =
    sending.has(document.id) ||
    Boolean(
      lastMessage && (lastMessage.status ? activeRun(lastMessage.status) : !conversationError),
    );
  const conversationModel = binding?.modelSelection ?? selected?.selection;
  const conversationModelLabel =
    options.find(
      (option) =>
        option.selection.instanceId === conversationModel?.instanceId &&
        option.selection.model === conversationModel?.model,
    )?.label ?? conversationModel?.model;
  const conversationAvailable =
    canOperate &&
    environmentId !== null &&
    conversationModel !== undefined &&
    (binding
      ? conversationDetail.status !== "deleted" &&
        Option.isNone(conversationDetail.error) &&
        options.some(
          (option) =>
            option.selection.instanceId === binding.modelSelection.instanceId &&
            option.selection.model === binding.modelSelection.model,
        )
      : hasWorkspace);

  const sendConversation = async (input: WritingConversationInput) => {
    if (
      !input.text.trim() ||
      conversationBusy ||
      sendingRef.current.has(document.id) ||
      !conversationAvailable ||
      environmentId === null ||
      !conversationModel
    )
      return false;
    const id = document.id;
    sendingRef.current.add(id);
    setSending(new Set(sendingRef.current));
    setConversationErrors((current) => ({ ...current, [id]: "" }));
    return (async () => {
      const workspace = store.getSnapshot().workspace;
      const original = workspace.documents.find((item) => item.id === id);
      if (!original) return false;
      const conversation = original.conversation;
      const project = conversation
        ? null
        : (workspaceProject ??
          (await openScratchProject(environmentId, "Could not open the writing conversation")));
      if (!conversation && !project)
        throw new Error("Could not open a workspace for the conversation.");
      const threadId = conversation?.threadId ?? newThreadId();
      const messageId = newMessageId();
      const { turn, prompt } = prepareWritingTurn(messageId, original, workspace, input);
      const result = await startTurn({
        environmentId,
        input: {
          threadId,
          message: { messageId, role: "user", text: prompt, attachments: [] },
          modelSelection: conversationModel,
          runtimeMode: "approval-required",
          interactionMode: "default",
          ...(project
            ? {
                bootstrap: {
                  createThread: {
                    projectId: project.id,
                    title: `Writing conversation: ${(original.title || "Untitled").slice(0, 100)}`,
                    modelSelection: conversationModel,
                    runtimeMode: "approval-required",
                    interactionMode: "default",
                    branch: null,
                    worktreePath: null,
                    createdAt: nowIso(),
                  },
                },
              }
            : {}),
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      store.updateDocument(id, (current) => {
        if (current.conversation?.threadId !== conversation?.threadId) return current;
        return {
          ...current,
          conversation: {
            threadId,
            environmentId,
            modelSelection: conversationModel,
            turns: [...(current.conversation?.turns ?? []), turn],
          },
        };
      });
      return true;
    })()
      .catch((cause: unknown) => {
        setConversationErrors((current) => ({
          ...current,
          [id]: cause instanceof Error ? cause.message : "Could not send this message.",
        }));
        return false;
      })
      .finally(() => {
        sendingRef.current.delete(id);
        setSending(new Set(sendingRef.current));
      });
  };

  const receive = useEffectEvent((state: typeof detail, activeRequest: Request | null) => {
    if (!activeRequest || consumed.current === activeRequest.threadId) return;
    if (Option.isSome(state.error) || state.status === "deleted") {
      consumed.current = activeRequest.threadId;
      setError(Option.getOrElse(state.error, () => "The writing assistant thread is unavailable."));
      setBusy(false);
      inFlight.current = false;
      return;
    }
    if (Option.isNone(state.data)) return;
    const projection = state.data.value;
    const run = projection.runs.findLast((item) => item.userMessageId === activeRequest.messageId);
    if (!run || ["preparing", "queued", "starting", "running", "waiting"].includes(run.status))
      return;
    consumed.current = activeRequest.threadId;
    setBusy(false);
    inFlight.current = false;
    if (run.status !== "completed") {
      setError(
        run.status === "interrupted" || run.status === "cancelled"
          ? "Generation stopped. Your draft is unchanged."
          : "The assistant could not finish. Open its thread for details, then try again.",
      );
      return;
    }
    const reply = projection.messages
      .filter(
        (message) => message.role === "assistant" && message.runId === run.id && !message.streaming,
      )
      .at(-1);
    if (!reply) {
      setError("The assistant finished without a response. Open its thread to inspect the result.");
      return;
    }
    try {
      if (typeof activeRequest.purpose === "object") {
        const { annotationId } = activeRequest.purpose;
        activeRequest.store.updateDocument(activeRequest.documentId, (document) =>
          applyHighlightReply(document, activeRequest.original, annotationId, reply.text),
        );
        setError(null);
        return;
      }
      const output = parseWritingAssistance(reply.text);
      if (activeRequest.purpose === "design" && !output.design) {
        setError(UNUSABLE_RESPONSE);
        return;
      }
      activeRequest.store.updateDocument(activeRequest.documentId, (document) =>
        applyWritingAssistance(
          document,
          activeRequest.original,
          activeRequest.purpose === "design"
            ? output
            : activeRequest.purpose === "questions"
              ? // Questions sharpen the brief; they never replace an outline the author has.
                {
                  outline: document.assistance?.outline ?? [],
                  questions: output.questions.slice(0, 3),
                }
              : { outline: output.outline, questions: output.questions },
          nowIso(),
        ),
      );
      setError(null);
    } catch {
      setError(UNUSABLE_RESPONSE);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consumes updates from the external agent thread
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- completion arrives through the external thread subscription
    receive(detail, request);
  }, [detail, request]);

  const generate = async (
    document: WritingDocument,
    store: WritingStore,
    purpose: WritingPurpose = "outline",
  ) => {
    if (inFlight.current || !selected || environmentId === null || !canOperate) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const token = ++generation.current;
    setRequest(null);
    try {
      const project =
        workspaceProject ??
        (await openScratchProject(environmentId, "Could not open the writing assistant"));
      if (token !== generation.current) return;
      if (!project) {
        setError("Could not open the writing assistant. Check your environment connection.");
        setBusy(false);
        inFlight.current = false;
        return;
      }
      const threadId = newThreadId();
      const nextRequest = {
        environmentId,
        threadId,
        messageId: newMessageId(),
        documentId: document.id,
        original: document,
        purpose,
        store,
      };
      const result = await startTurn({
        environmentId,
        input: {
          threadId,
          message: {
            messageId: nextRequest.messageId,
            role: "user",
            text: writingAssistantPrompt(
              document,
              purpose,
              writingProjectContext(document, store.getSnapshot().workspace),
            ),
            attachments: [],
          },
          modelSelection: selected.selection,
          runtimeMode: "approval-required",
          interactionMode: "default",
          bootstrap: {
            createThread: {
              projectId: project.id,
              title: `Writing: ${(document.title || "Untitled").slice(0, 100)}`,
              modelSelection: selected.selection,
              runtimeMode: "approval-required",
              interactionMode: "default",
              branch: null,
              worktreePath: null,
              createdAt: nowIso(),
            },
          },
        },
      });
      if (token !== generation.current) {
        if (result._tag === "Success") await interrupt({ environmentId, input: { threadId } });
        return;
      }
      if (result._tag === "Failure") {
        consumed.current = threadId;
        const cause = squashAtomCommandFailure(result);
        setError(cause instanceof Error ? cause.message : "Could not start the writing assistant.");
        setBusy(false);
        inFlight.current = false;
      } else setRequest(nextRequest);
    } catch (cause) {
      if (token !== generation.current) return;
      setError(cause instanceof Error ? cause.message : "Could not start the writing assistant.");
      setBusy(false);
      inFlight.current = false;
    }
  };
  const cancel = async () => {
    const token = ++generation.current;
    setBusy(false);
    inFlight.current = false;
    setError("Generation stopped. Your draft is unchanged.");
    if (!request) return;
    consumed.current = request.threadId;
    const result = await interrupt({
      environmentId: request.environmentId,
      input: { threadId: request.threadId },
    });
    if (token === generation.current && result._tag === "Failure") {
      setError("Could not stop the assistant. Open its thread to manage it.");
    }
  };
  const waiting = Option.isSome(detail.data) && detail.data.value.runs.at(-1)?.status === "waiting";
  return {
    busy,
    available: selected !== undefined && environmentId !== null && canOperate && hasWorkspace,
    label: waiting
      ? "The assistant needs your attention. Open its thread to continue."
      : environmentId === null
        ? "Connect an environment to use writing assistance."
        : !canOperate
          ? "This environment connection does not currently allow agent requests."
          : !hasWorkspace
            ? "Add a workspace in Agent workspace to enable writing assistance."
            : selected
              ? `Writing assistant · ${selected.label}`
              : "Connect an agent to get outlines and optional questions.",
    error,
    thread: request ? scopeThreadRef(request.environmentId, request.threadId) : null,
    conversation: {
      available: conversationAvailable,
      busy: conversationBusy,
      error: conversationError || null,
      modelLabel: conversationModelLabel,
      thread: binding ? scopeThreadRef(binding.environmentId, binding.threadId) : null,
      messages,
      ...(binding && (conversationDetail.history.hasMoreHistory || conversationDetail.history.error)
        ? {
            history: {
              loading: conversationDetail.history.loading,
              error: conversationDetail.history.error,
              load: () => {
                void loadEarlierHistory({
                  environmentId: binding.environmentId,
                  input: { threadId: binding.threadId },
                });
              },
            },
          }
        : {}),
      send: sendConversation,
      stop: () => {
        if (!binding) return;
        void interrupt({
          environmentId: binding.environmentId,
          input: { threadId: binding.threadId },
        }).then((result) => {
          if (result._tag === "Failure")
            setConversationErrors((current) => ({
              ...current,
              [document.id]: "Could not stop the conversation turn.",
            }));
        });
      },
    },
    generate: (document, store, purpose) => {
      void generate(document, store, purpose);
    },
    cancel: () => {
      void cancel();
    },
    controls: options.length ? (
      <>
        <label className="whisk-field">
          <span>Writing assistant</span>
          <select
            aria-label="Assistant model"
            disabled={busy}
            value={selected?.key ?? ""}
            onChange={(event) => setChoice(event.target.value)}
          >
            {options.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        {(projects.length > 0 || hasScratch) && (
          <label className="whisk-field">
            <span>Assistant workspace</span>
            <select
              aria-label="Assistant workspace"
              disabled={busy}
              value={workspaceProject?.id ?? (hasScratch ? "scratch" : "")}
              onChange={(event) => setProjectChoice(event.target.value)}
            >
              {hasScratch ? (
                <option value="scratch">Scratch workspace</option>
              ) : (
                <option value="" disabled>
                  Choose a workspace
                </option>
              )}
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.title}
                </option>
              ))}
            </select>
          </label>
        )}
      </>
    ) : null,
  };
}
