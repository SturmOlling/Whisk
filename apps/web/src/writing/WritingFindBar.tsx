/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { formatThreadFindCount } from "../components/chat/threadFind";

export function WritingFindBar({
  query,
  count,
  index,
  focusRequest,
  onQueryChange,
  onNext,
  onPrevious,
  onClose,
}: {
  query: string;
  count: number;
  index: number;
  /** Bumped by each find shortcut, so an open bar refocuses and reselects its query. */
  focusRequest: number;
  onQueryChange: (query: string) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses and selects the search field when the bar opens or the shortcut is pressed again
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each find shortcut bumps the request id, so an open bar refocuses and reselects its query.
    focusRequest,
  ]);
  const searching = query.trim().length > 0;
  const label = searching ? formatThreadFindCount(index, count) : "";
  return (
    <div className="whisk-find" role="search" aria-label="Find in document" data-whisk-feature>
      <input
        ref={inputRef}
        type="search"
        value={query}
        aria-label="Find in document"
        placeholder="Find in document"
        maxLength={200}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            if (event.shiftKey) onPrevious();
            else onNext();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      <span
        className="whisk-find-count"
        data-empty={searching && count === 0 ? "" : undefined}
        aria-live="polite"
      >
        {searching && count === 0 ? "No matches" : label}
      </span>
      <button
        type="button"
        className="whisk-tool"
        aria-label="Previous match"
        disabled={count === 0}
        onClick={onPrevious}
      >
        <ChevronUp size={15} />
      </button>
      <button
        type="button"
        className="whisk-tool"
        aria-label="Next match"
        disabled={count === 0}
        onClick={onNext}
      >
        <ChevronDown size={15} />
      </button>
      <button type="button" className="whisk-tool" aria-label="Close find" onClick={onClose}>
        <X size={15} />
      </button>
    </div>
  );
}
