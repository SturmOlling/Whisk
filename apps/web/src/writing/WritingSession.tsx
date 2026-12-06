import { createContext, use, useState, useSyncExternalStore, type ReactNode } from "react";
import { createWritingStore, writingContextProject, type WritingStore } from "./writing.logic";
import { useWritingAssistant } from "./useWritingAssistant";
import type { WritingAssistant } from "./WritingWorkspace";
import { useWritingFiles, type WritingFolderActions } from "./useWritingFiles";
import { useWritingKit } from "./useWritingKit";
import type { PublishKitStore } from "./writing.kit";

const Session = createContext<{
  store: WritingStore;
  assistant: WritingAssistant;
  folders: WritingFolderActions;
  kit: PublishKitStore;
  start: { pending: boolean; done: () => void };
} | null>(null);

export function WritingSessionProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() =>
    createWritingStore({
      getItem: (key) => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    }),
  );
  const { workspace } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const document = workspace.documents.find((item) => item.id === workspace.activeDocumentId)!;
  const folder = writingContextProject(document, workspace.projects)?.folder;
  const assistant = useWritingAssistant(folder, document, store);
  const folders = useWritingFiles(store);
  const kit = useWritingKit();
  // The start dialog shows once per launch, not each time the author returns to /write.
  const [startPending, setStartPending] = useState(
    () => store.getSnapshot().workspace.preferences.showStart !== false,
  );
  const start = { pending: startPending, done: () => setStartPending(false) };
  return <Session value={{ store, assistant, folders, kit, start }}>{children}</Session>;
}

export function useWritingSession() {
  const session = use(Session);
  if (!session) throw new Error("Writing session is unavailable.");
  return session;
}
