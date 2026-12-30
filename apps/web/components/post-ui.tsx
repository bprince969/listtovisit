export type Channel = "INSTAGRAM" | "FACEBOOK" | "YOUTUBE";
export const CHANNEL_NAMES: Record<Channel, string> = { INSTAGRAM: "Instagram", FACEBOOK: "Facebook", YOUTUBE: "YouTube" };

export interface PostState {
  status: string;
  channels: Array<{ channel: Channel; enabled: boolean; status: string }>;
}

/** Every post belongs to exactly one group, so the counts add up to the total. */
const STAGES = {
  draft: { label: "Not finished", badge: "bg-slate-100 text-slate-600", group: "unfinished" },
  making: { label: "Being made", badge: "bg-amber-50 text-amber-800", group: "unfinished" },
  failed: { label: "Couldn't be made", badge: "bg-rose-50 text-rose-700", group: "unfinished" },
  ready: { label: "Ready to publish", badge: "bg-brand-50 text-brand-700", group: "ready" },
  publishing: { label: "Publishing", badge: "bg-amber-50 text-amber-800", group: "ready" },
  publishFailed: { label: "Couldn't publish", badge: "bg-rose-50 text-rose-700", group: "ready" },
  published: { label: "Published", badge: "bg-emerald-50 text-emerald-700", group: "published" }
} as const;
export type PostStage = keyof typeof STAGES;
export type PostGroup = (typeof STAGES)[PostStage]["group"];

/** The post's own status stops at READY; what happened after that is recorded on its channels. */
export function postStage({ status, channels }: PostState): PostStage {
  if (status === "GENERATING") return "making";
  if (channels.some((c) => c.status === "PENDING" || c.status === "PUBLISHING")) return "publishing";
  if (status === "FAILED") return "failed";
  if (status === "DRAFT") return "draft";
  if (channels.some((c) => c.enabled && c.status === "FAILED")) return "publishFailed";
  return channels.some((c) => c.status === "PUBLISHED") ? "published" : "ready";
}
export const postGroup = (post: PostState): PostGroup => STAGES[postStage(post)].group;

export const OWN_FILES_NAME = "Your own files";

export function PostStageBadge({ post }: { post: PostState }) {
  const { label, badge } = STAGES[postStage(post)];
  return <span className={`badge whitespace-nowrap ${badge}`}>{label}</span>;
}

export interface PostStyle {
  id: string;
  name: string;
  description: string;
  badgeColor: string;
}

export function StylePicker({ styles, value, onChange }: { styles: PostStyle[]; value: string; onChange: (id: string) => void }) {
  return (
    <fieldset>
      <legend className="field-label">Style</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {styles.map((s) => (
          <label
            key={s.id}
            className={`flex items-start gap-3 rounded-xl p-3 text-sm border cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-brand-500/40 ${
              value === s.id ? "border-brand-500 bg-brand-50/60" : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
            }`}
          >
            <input type="radio" name="style" className="sr-only" checked={value === s.id} onChange={() => onChange(s.id)} />
            <span aria-hidden className="w-4 h-4 mt-0.5 rounded-full shrink-0 ring-1 ring-slate-900/10" style={{ background: s.badgeColor }} />
            <span className="min-w-0">
              <span className="block font-medium text-slate-900">{s.name}</span>
              <span className="block text-xs text-slate-600 mt-0.5">{s.description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
