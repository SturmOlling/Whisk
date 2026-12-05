/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { Bot, FileText, Linkedin } from "lucide-react";
import type { WritingDocument } from "./writing.logic";

type Design = WritingDocument["design"];
type DesignControls = { design: Design; onChange: (patch: Partial<Design>) => void };

export function WritingDesignDirections({
  design,
  onChange,
  onAgent,
}: DesignControls & {
  onAgent?: (() => void) | undefined;
}) {
  return (
    <>
      <label className="whisk-field">
        <span>Who is this for?</span>
        <input
          placeholder="A person, a community, yourself…"
          value={design.audience}
          maxLength={2_000}
          onChange={(event) => onChange({ audience: event.target.value })}
        />
      </label>
      <label className="whisk-field">
        <span>Where is this for?</span>
        <input
          placeholder="A journal, a letter, the web…"
          value={design.destination}
          maxLength={2_000}
          onChange={(event) => onChange({ destination: event.target.value })}
        />
      </label>
      <label className="whisk-field">
        <span>Design directions</span>
        <textarea
          placeholder="Quiet and editorial. Plenty of space…"
          value={design.instructions}
          maxLength={2_000}
          onChange={(event) => onChange({ instructions: event.target.value })}
        />
      </label>
      {onAgent && (
        <button type="button" className="whisk-text-action" onClick={onAgent}>
          <Bot size={14} /> Apply directions with an agent
        </button>
      )}
    </>
  );
}

export function WritingPageAppearance({ design, onChange }: DesignControls) {
  return (
    <>
      <label className="whisk-field">
        <span>Page layout</span>
        <select
          value={design.layout}
          onChange={(event) => onChange({ layout: event.target.value as Design["layout"] })}
        >
          <option value="editorial">Editorial</option>
          <option value="letter">Letter</option>
          <option value="note">Note</option>
        </select>
      </label>
      <label className="whisk-field">
        <span>Typography</span>
        <select
          value={design.font}
          onChange={(event) => onChange({ font: event.target.value as Design["font"] })}
        >
          <option value="serif">Serif</option>
          <option value="sans">Sans serif</option>
          <option value="mono">Monospace</option>
        </select>
      </label>
      <label className="whisk-field whisk-color">
        <span>Accent color</span>
        <input
          type="color"
          value={design.accent}
          onChange={(event) => onChange({ accent: event.target.value })}
        />
      </label>
    </>
  );
}

export function WritingDesignDestination({
  linkedIn,
  text,
  onChoose,
  onIncludeTitle,
}: {
  linkedIn: WritingDocument["linkedInPost"];
  text: string;
  onChoose: (linkedIn: boolean) => void;
  onIncludeTitle: (value: boolean) => void;
}) {
  return (
    <div className="whisk-design-destination">
      <div className="whisk-destination-options" role="group" aria-label="Post destination">
        <button type="button" aria-pressed={!linkedIn?.active} onClick={() => onChoose(false)}>
          <FileText size={22} /> Page
        </button>
        <button
          type="button"
          aria-pressed={Boolean(linkedIn?.active)}
          onClick={() => onChoose(true)}
        >
          <Linkedin size={23} className="whisk-linkedin-brand" /> LinkedIn post
        </button>
      </div>
      {linkedIn?.active && (
        <>
          <label className="whisk-design-check">
            <input
              type="checkbox"
              checked={linkedIn.includeTitle}
              onChange={(event) => onIncludeTitle(event.target.checked)}
            />
            Include document title
          </label>
          <details className="whisk-design-details">
            <summary>Copy-ready text</summary>
            <p className="whisk-linkedin-text">{text || "Start writing to see the text here."}</p>
          </details>
        </>
      )}
    </div>
  );
}
