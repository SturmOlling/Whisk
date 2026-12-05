/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { useState } from "react";
import { ArrowDown, ArrowUp, Copy, Plus, X } from "lucide-react";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { randomUUID } from "../lib/utils";
import { WRITING_FIND_SCOPE } from "./writing.find";
import {
  LINKEDIN_FIELD_LENGTH,
  LINKEDIN_FIELD_LIMIT,
  LINKEDIN_POST_LIMIT,
  linkedInTextStyles,
  type LinkedInPostField,
  type LinkedInPostSettings,
} from "./writing.linkedin";

const symbols = [
  ["💡", "Light bulb"],
  ["📌", "Pushpin"],
  ["✨", "Sparkles"],
  ["✓", "Check mark"],
  ["•", "Bullet"],
  ["→", "Arrow"],
  [":-)", "Smiley"],
  ["---", "ASCII divider"],
  ["───", "Line divider"],
] as const;

export function LinkedInSymbolPicker({ onInsert }: { onInsert: (symbol: string) => void }) {
  return (
    <select
      aria-label="Insert symbol"
      value=""
      onChange={(event) => onInsert(event.currentTarget.value)}
    >
      <option value="" disabled>
        Insert symbol
      </option>
      {symbols.map(([symbol, name]) => (
        <option key={symbol} value={symbol}>
          {symbol} {name}
        </option>
      ))}
    </select>
  );
}

export function WritingLinkedInSettings({
  settings,
  onChange,
  onNewPost,
}: {
  settings: LinkedInPostSettings;
  onChange: (settings: LinkedInPostSettings) => void;
  onNewPost: () => void;
}) {
  const setFields = (fields: LinkedInPostSettings["fields"]) => onChange({ ...settings, fields });
  const updateField = (id: string, patch: Partial<LinkedInPostField>) =>
    setFields(settings.fields.map((field) => (field.id === id ? { ...field, ...patch } : field)));
  const moveField = (index: number, direction: -1 | 1) => {
    const fields = [...settings.fields];
    const destination = index + direction;
    [fields[index], fields[destination]] = [fields[destination]!, fields[index]!];
    setFields(fields);
  };

  return (
    <div className="whisk-linkedin-settings">
      <label>
        <input
          type="checkbox"
          checked={settings.includeTitle}
          onChange={(event) => onChange({ ...settings, includeTitle: event.target.checked })}
        />
        Include document title
      </label>
      <label>
        <input
          type="checkbox"
          checked={settings.unicodeEmphasis}
          onChange={(event) => onChange({ ...settings, unicodeEmphasis: event.target.checked })}
        />
        Convert bold and italic in the draft
      </label>
      <p className="whisk-panel-hint">
        Unicode styles replace letters. Screen readers and search may handle those letters
        differently.
      </p>
      <h3>Post fields</h3>
      <p className="whisk-panel-hint">
        Add recurring sections above or below the draft. Reusing the format keeps each field’s
        prefix and style.
      </p>
      {settings.fields.map((field, index) => (
        <fieldset key={field.id} className="whisk-linkedin-field">
          <legend>{field.label.trim() || `Field ${index + 1}`}</legend>
          <label className="whisk-field">
            <span>Field name</span>
            <input
              value={field.label}
              maxLength={LINKEDIN_FIELD_LENGTH}
              placeholder="Hook, series label, sign-off…"
              onChange={(event) => updateField(field.id, { label: event.target.value })}
            />
          </label>
          <label className="whisk-field">
            <span>Placement</span>
            <select
              value={field.position}
              onChange={(event) =>
                updateField(field.id, {
                  position: event.target.value === "after" ? "after" : "before",
                })
              }
            >
              <option value="before">Before draft</option>
              <option value="after">After draft</option>
            </select>
          </label>
          <label className="whisk-field">
            <span>Prefix or text art</span>
            <textarea
              className="whisk-linkedin-art"
              rows={2}
              value={field.decoration}
              maxLength={LINKEDIN_FIELD_LENGTH}
              onChange={(event) => updateField(field.id, { decoration: event.target.value })}
            />
          </label>
          <LinkedInSymbolPicker
            onInsert={(symbol) => {
              const decoration = `${field.decoration}${symbol} `;
              if (decoration.length <= LINKEDIN_FIELD_LENGTH) updateField(field.id, { decoration });
            }}
          />
          <label className="whisk-field">
            <span>Field text</span>
            <textarea
              rows={2}
              value={field.text}
              maxLength={LINKEDIN_FIELD_LENGTH}
              onChange={(event) => updateField(field.id, { text: event.target.value })}
            />
          </label>
          <label className="whisk-field">
            <span>Field style</span>
            <select
              value={field.style}
              onChange={(event) =>
                updateField(field.id, { style: event.target.value as LinkedInPostField["style"] })
              }
            >
              {Object.entries(linkedInTextStyles).map(([style, label]) => (
                <option key={style} value={style}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="whisk-linkedin-actions">
            <button
              type="button"
              className="whisk-text-action"
              aria-label="Move field earlier"
              disabled={index === 0}
              onClick={() => moveField(index, -1)}
            >
              <ArrowUp size={14} />
            </button>
            <button
              type="button"
              className="whisk-text-action"
              aria-label="Move field later"
              disabled={index === settings.fields.length - 1}
              onClick={() => moveField(index, 1)}
            >
              <ArrowDown size={14} />
            </button>
            <button
              type="button"
              className="whisk-text-action"
              onClick={() => setFields(settings.fields.filter((item) => item.id !== field.id))}
            >
              <X size={14} /> Remove field
            </button>
          </div>
        </fieldset>
      ))}
      <div className="whisk-linkedin-actions">
        <button
          type="button"
          className="whisk-text-action"
          disabled={settings.fields.length >= LINKEDIN_FIELD_LIMIT}
          onClick={() =>
            setFields([
              ...settings.fields,
              {
                id: randomUUID(),
                label: "",
                position: "before",
                decoration: "",
                text: "",
                style: "plain",
              },
            ])
          }
        >
          <Plus size={14} /> Add field
        </button>
        <button type="button" className="whisk-text-action" onClick={onNewPost}>
          New post from this format
        </button>
      </div>
    </div>
  );
}

export function WritingLinkedInPreview({ text }: { text: string }) {
  const [copy, setCopy] = useState<{ text: string; message: string }>();
  const count = text.length;
  const over = count - LINKEDIN_POST_LIMIT;
  async function copyPost() {
    try {
      await writeTextToClipboard(text, "LinkedIn post");
      setCopy({ text, message: "Post copied" });
    } catch {
      setCopy({ text, message: "Could not copy. Select and copy the preview text." });
    }
  }
  return (
    <section className="whisk-linkedin-preview" aria-label="LinkedIn post preview">
      <p className="whisk-linkedin-text" {...(text ? { [WRITING_FIND_SCOPE]: "" } : {})}>
        {text || "Start writing or add a post field in Designer."}
      </p>
      <div className="whisk-linkedin-copy">
        <span data-over={over > 0}>
          {over > 0
            ? `${over.toLocaleString()} over the 3,000-character limit`
            : `${count.toLocaleString()} / 3,000 characters`}
        </span>
        <button
          type="button"
          className="whisk-primary"
          disabled={!text}
          onClick={() => void copyPost()}
        >
          <Copy size={14} /> Copy post
        </button>
      </div>
      <span className="whisk-linkedin-copy-status" role="status">
        {copy?.text === text ? copy.message : ""}
      </span>
    </section>
  );
}
