/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { MultiFileDiff } from "@pierre/diffs/react";
import { X } from "lucide-react";
import { documentMarkdown, type WritingDocument } from "./writing.logic";

export function WritingRevisionHistory({
  document,
  onMark,
  onRestore,
  onClose,
}: {
  document: WritingDocument;
  onMark: (name: string) => void;
  onRestore: (id: string) => void;
  onClose: () => void;
}) {
  const revisions = document.revisions ?? [];
  const [name, setName] = useState("");
  const [baseId, setBaseId] = useState(revisions.at(-1)?.id ?? "");
  const [compareId, setCompareId] = useState("");
  const base = revisions.find((item) => item.id === baseId) ?? revisions.at(-1);
  const comparison = revisions.find((item) => item.id === compareId) ?? document;
  const before = base && documentMarkdown(base);
  const after = documentMarkdown(comparison);
  const differsFromDraft = base && before !== documentMarkdown(document);
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="whisk-dialog-backdrop" />
        <Dialog.Popup className="whisk-dialog whisk-revisions" data-whisk-feature>
          <div className="whisk-dialog-heading">
            <Dialog.Title>Revision history</Dialog.Title>
            <Dialog.Close aria-label="Close revision history">
              <X size={18} />
            </Dialog.Close>
          </div>
          <form
            className="whisk-revision-controls"
            onSubmit={(event) => {
              event.preventDefault();
              onMark(name);
              setName("");
              setBaseId("");
              setCompareId("");
            }}
          >
            <label className="whisk-field">
              <span>Revision name</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={200}
                placeholder={`Revision ${revisions.length + 1}`}
              />
            </label>
            <button type="submit" className="whisk-primary">
              Mark revision
            </button>
          </form>
          {base ? (
            <>
              <div className="whisk-revision-controls">
                <label className="whisk-field">
                  <span>From</span>
                  <select value={base.id} onChange={(event) => setBaseId(event.target.value)}>
                    {[...revisions].reverse().map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="whisk-field">
                  <span>Compare with</span>
                  <select value={compareId} onChange={(event) => setCompareId(event.target.value)}>
                    <option value="">Current draft</option>
                    {[...revisions].reverse().map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="whisk-panel-hint">Saved {new Date(base.createdAt).toLocaleString()}</p>
              {before === after ? (
                <p>No changes between these versions.</p>
              ) : (
                <div className="whisk-revision-diff">
                  <MultiFileDiff
                    oldFile={{ name: "Draft.md", contents: before ?? "" }}
                    newFile={{ name: "Draft.md", contents: after }}
                    options={{ diffStyle: "unified", disableFileHeader: true }}
                  />
                </div>
              )}
              {differsFromDraft && (
                <button type="button" className="whisk-primary" onClick={() => onRestore(base.id)}>
                  Restore as current draft
                </button>
              )}
              {differsFromDraft && (
                <p className="whisk-panel-hint">
                  Restoring saves a revision of your current draft first.
                </p>
              )}
            </>
          ) : (
            <p className="whisk-panel-hint">
              Mark a revision to save a point you can compare with or return to.
            </p>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
