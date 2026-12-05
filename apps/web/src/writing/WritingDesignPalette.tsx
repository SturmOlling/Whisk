/* oxlint-disable shadcn/no-unknown-classes -- Writing controls use the feature stylesheet. */
import { useState } from "react";
import { Bold, Italic, Search } from "lucide-react";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { linkedInTextStyles, type LinkedInPostField } from "./writing.linkedin";

const symbolGroups = {
  "Markers and arrows": [
    ["📌", "Pushpin"],
    ["💡", "Light bulb"],
    ["✨", "Sparkles"],
    ["🚀", "Rocket"],
    ["🎯", "Target"],
    ["📍", "Location pin"],
    ["🔖", "Bookmark"],
    ["🏷️", "Label"],
    ["🔹", "Small diamond"],
    ["🔸", "Orange diamond"],
    ["▪", "Small square"],
    ["◦", "Hollow bullet"],
    ["•", "Bullet"],
    ["✓", "Check mark"],
    ["✗", "Cross mark"],
    ["✅", "Green check"],
    ["⚠️", "Warning"],
    ["❗", "Exclamation"],
    ["❓", "Question"],
    ["→", "Right arrow"],
    ["↳", "Indented arrow"],
    ["➜", "Heavy arrow"],
    ["↓", "Down arrow"],
    ["↑", "Up arrow"],
    ["↗", "Diagonal arrow"],
    ["▸", "Triangle bullet"],
    ["👉", "Point right"],
    ["👇", "Point down"],
  ],
  "Work and ideas": [
    ["📝", "Memo"],
    ["✍️", "Writing hand"],
    ["📚", "Books"],
    ["📖", "Open book"],
    ["🧠", "Brain"],
    ["🧩", "Puzzle piece"],
    ["🛠️", "Tools"],
    ["⚙️", "Gear"],
    ["💻", "Laptop"],
    ["🤖", "Robot"],
    ["📊", "Bar chart"],
    ["📈", "Rising chart"],
    ["📉", "Falling chart"],
    ["🗓️", "Calendar"],
    ["⏳", "Hourglass"],
    ["🔎", "Magnifier"],
    ["🔗", "Link"],
    ["📣", "Megaphone"],
    ["💬", "Speech bubble"],
    ["💭", "Thought bubble"],
    ["🎙️", "Microphone"],
    ["🎮", "Video game"],
    ["🧪", "Experiment"],
    ["🌱", "Seedling"],
    ["🧭", "Compass"],
    ["🌍", "Globe"],
    ["💼", "Briefcase"],
    ["🤝", "Handshake"],
  ],
  "Reactions and faces": [
    ["😀", "Grinning"],
    ["😊", "Smiling"],
    ["😉", "Wink"],
    ["😅", "Nervous laugh"],
    ["😂", "Laughing"],
    ["🤔", "Thinking"],
    ["🤯", "Mind blown"],
    ["🙃", "Upside down"],
    ["😬", "Grimace"],
    ["🫡", "Salute"],
    ["🤩", "Star-struck"],
    ["😭", "Crying"],
    ["👏", "Clapping"],
    ["🙌", "Raised hands"],
    ["👍", "Thumbs up"],
    ["🙏", "Thanks"],
    ["💪", "Strength"],
    ["🎉", "Celebration"],
    ["🏆", "Trophy"],
    ["🔥", "Fire"],
    ["⭐", "Star"],
    ["❤️", "Red heart"],
    ["💙", "Blue heart"],
    ["🫶", "Heart hands"],
    [":-)", "Smiley"],
    [";-)", "Text wink"],
    [":-D", "Text grin"],
    [":-P", "Text tongue"],
  ],
  "Dividers and text art": [
    ["---", "ASCII divider"],
    ["───", "Line divider"],
    ["═══", "Double line divider"],
    ["· · ·", "Dot divider"],
    ["✦ ✦ ✦", "Star divider"],
    [String.fromCodePoint(0x2014), "Em dash"],
    ["[ ]", "Empty checkbox"],
    ["[x]", "Filled checkbox"],
    ["└─", "Tree branch"],
    ["╰┈➤", "Curved arrow"],
    ["(•‿•)", "Text face"],
    ["┌─┐\n└─┘", "Text box"],
  ],
} as const;

export function LinkedInStyleOptions({
  label,
  value,
  onChange,
}: {
  label: string;
  value?: LinkedInPostField["style"];
  onChange: (style: LinkedInPostField["style"]) => void;
}) {
  return (
    <div className="whisk-design-swatches" role="group" aria-label={label}>
      {Object.entries(linkedInTextStyles).map(([style, label]) => {
        const [name, sample = "Aa"] = label.split(" · ");
        return (
          <button
            key={style}
            type="button"
            aria-pressed={value === undefined ? undefined : value === style}
            onClick={() => onChange(style as LinkedInPostField["style"])}
          >
            <span aria-hidden="true">{sample}</span>
            {style === "plain" && value === undefined ? "Clear style" : name}
          </button>
        );
      })}
    </div>
  );
}

export function WritingDesignPalette({
  fields,
  onInsert,
}: {
  fields: readonly LinkedInPostField[] | undefined;
  onInsert: (symbol: string, field?: LinkedInPostField) => void;
}) {
  const [query, setQuery] = useState("");
  const [fieldId, setFieldId] = useState("");
  const field = fields?.find((field) => field.id === fieldId);
  const search = query.trim().toLowerCase();
  const groups = Object.entries(symbolGroups)
    .map(([group, symbols]) => ({
      group,
      symbols: symbols.filter(([glyph, name]) =>
        `${group} ${name} ${glyph}`.toLowerCase().includes(search),
      ),
    }))
    .filter(({ symbols }) => symbols.length);

  return (
    <section className="whisk-design-palette" aria-label="Icons and symbols">
      <h3>Icons &amp; symbols</h3>
      {fields?.length ? (
        <label className="whisk-field">
          <span>Insert into</span>
          <select value={field?.id ?? ""} onChange={(event) => setFieldId(event.target.value)}>
            <option value="">Draft at cursor</option>
            {fields.map((field, index) => (
              <option key={field.id} value={field.id}>
                {field.label.trim() || `Field ${index + 1}`} prefix
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="whisk-design-search">
        <Search size={16} aria-hidden="true" />
        <input
          aria-label="Search icons and symbols"
          placeholder="Search icons and symbols"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {groups.map(({ group, symbols }) => (
        <div key={group} role="group" aria-label={group}>
          <h4>{group}</h4>
          <div className="whisk-design-symbols">
            {symbols.map(([symbol, name]) => (
              <Tooltip key={symbol}>
                <TooltipTrigger
                  type="button"
                  aria-label={name}
                  onClick={() => onInsert(symbol, field)}
                >
                  {symbol}
                </TooltipTrigger>
                <TooltipPopup>{name}</TooltipPopup>
              </Tooltip>
            ))}
          </div>
        </div>
      ))}
      {!groups.length && <p className="whisk-panel-hint">No matching symbols.</p>}
    </section>
  );
}

export function WritingPageEmphasis({ onFormat }: { onFormat: (kind: "bold" | "italic") => void }) {
  return (
    <div className="whisk-design-swatches" role="group" aria-label="Draft styles">
      <button type="button" onClick={() => onFormat("bold")}>
        <Bold size={16} /> Bold
      </button>
      <button type="button" onClick={() => onFormat("italic")}>
        <Italic size={16} /> Italic
      </button>
    </div>
  );
}
