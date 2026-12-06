/**
 * Signs for LinkedIn posts: text characters that survive LinkedIn's plain text. Signs marked
 * `mono` only line up in a monospace font, which LinkedIn's text is not, so they suit images.
 */
export interface LinkedInSignEntry {
  readonly text: string;
  readonly name: string;
  readonly mono?: boolean;
  /** Takes two cells in the grid. */
  readonly wide?: boolean;
}

export const SIGN_FILTERS = [
  ["all", "All"],
  ["mine", "Mine"],
  ["faces", "Faces"],
  ["bars", "Bars"],
  ["frames", "Frames"],
  ["lines", "Lines"],
  ["markers", "Markers"],
  ["letters", "Letters"],
  ["emoji", "Emoji"],
] as const;
export type SignFilter = (typeof SIGN_FILTERS)[number][0];

export const SIGN_GROUPS: readonly {
  readonly id: Exclude<SignFilter, "all" | "mine" | "letters">;
  readonly title: string;
  readonly signs: readonly LinkedInSignEntry[];
}[] = [
  {
    id: "faces",
    title: "Faces",
    signs: [
      { text: "(•‿•)", name: "Happy face" },
      { text: "(o_O)", name: "Surprised face" },
      { text: "(^_^)", name: "Smiling face" },
      { text: "(×_×)", name: "Knocked-out face" },
      { text: "(¬_¬)", name: "Side-eye face" },
      { text: "(╯°□°)", name: "Flipping face" },
      { text: "(⌐■_■)", name: "Cool face" },
      { text: "¯\\_(ツ)_/¯", name: "Shrug", wide: true },
      { text: "(ง •̀_•́)ง", name: "Fighting face", wide: true },
      { text: "ʕ•ᴥ•ʔ", name: "Bear face" },
      { text: "(｡•́︿•̀｡)", name: "Sad face" },
      { text: "✌(◕‿-)", name: "Peace face" },
    ],
  },
  {
    id: "bars",
    title: "Bars & meters",
    signs: [
      { text: "▰▰▰▱▱", name: "Progress bar, blocks", wide: true },
      { text: "■■■□□", name: "Progress bar, squares", wide: true },
      { text: "●●●○○", name: "Progress bar, dots", wide: true },
      { text: "█▓▒░", name: "Shade ramp" },
      { text: "★★★☆☆", name: "Star rating", wide: true },
      { text: "♥♥♡", name: "Hearts", wide: true },
      { text: "[███░░]", name: "Bracketed meter", wide: true, mono: true },
    ],
  },
  {
    id: "frames",
    title: "Frames · left edge only",
    signs: [
      { text: "┏", name: "Frame top left" },
      { text: "┃", name: "Frame side" },
      { text: "┗", name: "Frame bottom left" },
      { text: "┣", name: "Frame branch" },
      { text: "╭", name: "Rounded top left" },
      { text: "│", name: "Thin side" },
      { text: "╰", name: "Rounded bottom left" },
      { text: "├", name: "Thin branch" },
      { text: "└", name: "Thin bottom left" },
      { text: "▌", name: "Half block" },
      { text: "▍", name: "Narrow block" },
      { text: "┓", name: "Frame top right", mono: true },
      { text: "┛", name: "Frame bottom right", mono: true },
      { text: "┃‥┃", name: "Closed frame line", mono: true },
    ],
  },
  {
    id: "lines",
    title: "Lines",
    signs: [
      { text: "━━━━━", name: "Heavy line", wide: true },
      { text: "─────", name: "Thin line", wide: true },
      { text: "═════", name: "Double line", wide: true },
      { text: "┄┄┄┄┄", name: "Dashed line", wide: true },
      { text: "· · ·", name: "Dotted divider", wide: true },
      { text: "✦ ✦ ✦", name: "Star divider", wide: true },
    ],
  },
  {
    id: "markers",
    title: "Markers & arrows",
    signs: [
      { text: "▶", name: "Play marker" },
      { text: "▸", name: "Small triangle" },
      { text: "◆", name: "Diamond" },
      { text: "◇", name: "Hollow diamond" },
      { text: "→", name: "Right arrow" },
      { text: "↳", name: "Indented arrow" },
      { text: "✦", name: "Four-pointed star" },
      { text: "★", name: "Star" },
      { text: "✓", name: "Check mark" },
      { text: "✗", name: "Cross mark" },
      { text: "①", name: "Circled one" },
      { text: "▲", name: "Up triangle" },
      { text: "▼", name: "Down triangle" },
      { text: "⟶", name: "Long arrow" },
    ],
  },
  {
    id: "emoji",
    title: "Emoji",
    signs: [
      { text: "📌", name: "Pushpin" },
      { text: "💡", name: "Light bulb" },
      { text: "✨", name: "Sparkles" },
      { text: "🚀", name: "Rocket" },
      { text: "🎯", name: "Target" },
      { text: "🔗", name: "Link" },
      { text: "📣", name: "Megaphone" },
      { text: "💬", name: "Speech bubble" },
      { text: "🎮", name: "Video game" },
      { text: "📊", name: "Bar chart" },
      { text: "📈", name: "Rising chart" },
      { text: "📉", name: "Falling chart" },
      { text: "🧠", name: "Brain" },
      { text: "🛠️", name: "Tools" },
      { text: "🤖", name: "Robot" },
      { text: "🗓️", name: "Calendar" },
      { text: "⏳", name: "Hourglass" },
      { text: "✅", name: "Green check" },
      { text: "⚠️", name: "Warning" },
      { text: "❓", name: "Question" },
      { text: "👉", name: "Point right" },
      { text: "👇", name: "Point down" },
      { text: "👏", name: "Clapping" },
      { text: "🙏", name: "Thanks" },
      { text: "🎉", name: "Celebration" },
      { text: "🔥", name: "Fire" },
      { text: "🤔", name: "Thinking" },
      { text: "😅", name: "Nervous laugh" },
    ],
  },
];
