"use client";

import { layoutSlide, SLIDE_FONT } from "@pt/core/src/slide-layout.ts";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Shell from "../../../components/Shell.tsx";
import { ChevronDownIcon, ChevronRightIcon, CloseIcon } from "../../../components/icons.tsx";
import { CopyButton, ErrorNote } from "../../../components/listing-ui.tsx";
import { CHANNEL_NAMES, OWN_FILES_NAME, PostStageBadge, StylePicker, postStage, type Channel } from "../../../components/post-ui.tsx";
import { useAuth } from "../../../lib/auth-context.tsx";
import { apiFetch, ApiError } from "../../../lib/api.ts";
import { MAX_PHOTOS, MIN_POST_PHOTOS } from "../../../lib/listings.ts";

interface TemplateLayer {
  role: string;
  kind: "text" | "details-block" | "branding" | "badge";
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  color: string;
  background?: string;
  align: "left" | "center" | "right";
  defaultText?: string;
}

interface PostTemplate {
  id: string;
  name: string;
  description: string;
  badgeColor: string;
  layers: TemplateLayer[];
}

interface Listing {
  id: string;
  projectName: string;
  city: string;
  locality: string;
  configurations: string[];
  priceMinPaise: number;
  priceMaxPaise: number;
  carpetAreaMinSqft: number | null;
  carpetAreaMaxSqft: number | null;
  reraNumber: string | null;
  highlights: string[];
}

interface PostAsset {
  id: string;
  kind: "SOURCE_PHOTO" | "PROCESSED_IMAGE" | "VIDEO";
  url: string;
  aspectRatio: string | null;
}

interface PostChannel {
  id: string;
  channel: Channel;
  enabled: boolean;
  /** On YouTube this is the video's description, and `title` its title. */
  caption: string | null;
  title: string | null;
  status: "DISABLED" | "PENDING" | "PUBLISHING" | "PUBLISHED" | "FAILED";
  publishedAt: string | null;
  error: string | null;
}

interface PostCustomizationData {
  textOverrides: Record<string, string>;
  detailFields: string[];
  hiddenLayers?: string[];
  brandingOverride?: { logoUrl?: string; brandColor?: string; agentDisplayName?: string; agentPhone?: string } | null;
  slideOrder: string[];
  musicTrackId?: string | null;
}

interface PostDetail {
  post: { id: string; listingId: string; templateId: string; ownMedia: boolean; status: string; progress: number; error: string | null; generateImages: boolean; generateVideo: boolean };
  customization: { data: PostCustomizationData };
  assets: PostAsset[];
  channels: PostChannel[];
  portalExports: Array<{ portal: string; title: string; description: string }>;
}

interface MusicTrack {
  id: string;
  title: string;
  moodTag: string;
}

// Duplicated from @pt/core's money.ts rather than importing the whole package into a client
// bundle (that package also pulls in node:crypto, which Next.js's client bundler can't polyfill).
function formatSpokenPriceRange(minPaise: number, maxPaise: number): string {
  const CRORE = 1_00_00_000;
  const LAKH = 1_00_000;
  const fmt = (paise: number) => {
    const rupees = paise / 100;
    const [value, unit] = rupees >= CRORE ? [rupees / CRORE, "Cr"] : [rupees / LAKH, "L"];
    return `${Number(value.toFixed(2))} ${unit}`;
  };
  return `${fmt(minPaise)} to ${fmt(maxPaise)}`;
}

const DETAIL_FIELDS: Record<string, string> = {
  price: "Price",
  configurations: "Home sizes (BHK)",
  carpetArea: "Carpet area",
  rera: "RERA number",
  highlights: "Highlights"
};
const LAYER_NAMES: Record<string, string> = { badge: "Label", headline: "Main line", subheadline: "Second line", branding: "Your name and phone" };
const PORTALS: Record<string, string> = { ACRES99: "99acres", MAGICBRICKS: "MagicBricks", HOUSING: "Housing.com" };
const ACCOUNT_FOR: Record<Channel, string> = { INSTAGRAM: "INSTAGRAM", FACEBOOK: "META_PAGE", YOUTUBE: "YOUTUBE" };
const listNames = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function resolveDetailText(listing: Listing, fields: string[]): string {
  const parts: (string | null)[] = fields.map((f) => {
    if (f === "price") return formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise);
    if (f === "configurations") return listing.configurations.length ? listing.configurations.join(" / ") : null;
    if (f === "carpetArea") return listing.carpetAreaMinSqft && listing.carpetAreaMaxSqft ? `${listing.carpetAreaMinSqft}-${listing.carpetAreaMaxSqft} sqft` : null;
    if (f === "rera") return listing.reraNumber ? `RERA: ${listing.reraNumber}` : null;
    if (f === "highlights") return listing.highlights.length ? listing.highlights.slice(0, 3).join(" • ") : null;
    return null;
  });
  return parts.filter(Boolean).join("   |   ");
}

function fillPlaceholders(text: string, listing: Listing): string {
  return text
    .replace(/{{\s*projectName\s*}}/g, listing.projectName)
    .replace(/{{\s*city\s*}}/g, listing.city)
    .replace(/{{\s*locality\s*}}/g, listing.locality)
    .replace(/{{\s*priceRange\s*}}/g, formatSpokenPriceRange(listing.priceMinPaise, listing.priceMaxPaise))
    .replace(/{{\s*agentDisplayName\s*}}/g, "Your brand")
    .replace(/{{\s*agentPhone\s*}}/g, "");
}

/** The words over the photo, placed by the same code that draws the generated files. */
function PreviewText({ layers, listing, customization, height }: { layers: TemplateLayer[]; listing: Listing; customization: PostCustomizationData; height: number }) {
  const hidden = customization.hiddenLayers ?? [];
  const layout = layoutSlide(
    layers
      .filter((l) => !hidden.includes(l.role))
      .map((l) => ({
        ...l,
        text:
          l.kind === "details-block"
            ? resolveDetailText(listing, customization.detailFields)
            : fillPlaceholders(customization.textOverrides[l.role] ?? l.defaultText ?? "", listing).replace(/^\s*·\s*|\s*·\s*$/g, "")
      })),
    1080,
    height
  );
  return (
    <svg viewBox={`0 0 1080 ${height}`} className="absolute inset-0 w-full h-full" aria-hidden="true">
      {layout.panels.map((p, i) => <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} rx={p.radius} fill={p.fill} fillOpacity={p.opacity} />)}
      {layout.texts.map((t, i) => <text key={i} x={t.x} y={t.y} fontFamily={SLIDE_FONT} fontSize={t.size} fontWeight={700} fill={t.color} textAnchor={t.anchor}>{t.text}</text>)}
    </svg>
  );
}

/** What the person can change before (re)making the post. Kept apart from the saved copy so refreshing never undoes their typing. */
interface Draft {
  customization: PostCustomizationData;
  templateId: string;
  generateImages: boolean;
  generateVideo: boolean;
}
type ChannelEdit = Pick<PostChannel, "enabled" | "caption" | "title">;

const draftOf = ({ post, customization }: PostDetail): Draft => ({
  customization: customization.data,
  templateId: post.templateId,
  generateImages: post.generateImages,
  generateVideo: post.generateVideo
});

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="card p-5 min-w-0">
      <h2 className="section-title">{title}</h2>
      {hint && <p className="text-sm text-slate-600 mt-0.5">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="inline-flex items-center gap-2.5 min-h-[40px] text-sm text-slate-800">
      <input type="checkbox" className="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function FinishedFiles({ detail, name, videoLiveMode }: { detail: PostDetail; name: string; videoLiveMode: boolean }) {
  const [aspect, setAspect] = useState("4x5");
  const images = detail.assets.filter((a) => a.kind === "PROCESSED_IMAGE" && a.aspectRatio === aspect);
  const video = detail.assets.find((a) => a.kind === "VIDEO");
  const hasImages = detail.assets.some((a) => a.kind === "PROCESSED_IMAGE");
  return (
    <Section title="Your post" hint="Download the files, or publish them below.">
      {hasImages && (
        <>
          <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label="Photo shape">
            {[
              { id: "4x5", label: "Tall, for Instagram" },
              { id: "1x1", label: "Square, for Facebook" }
            ].map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={aspect === a.id}
                onClick={() => setAspect(a.id)}
                className={`rounded-full border px-3.5 min-h-[40px] text-sm font-medium ${aspect === a.id ? "bg-brand-600 border-brand-600 text-white" : "bg-white border-slate-200 text-slate-700 hover:border-slate-300"}`}
              >
                {a.label}
              </button>
            ))}
          </div>
          <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {images.map((a, i) => (
              <li key={a.id}>
                <a href={a.url} target="_blank" rel="noreferrer" aria-label={`Open photo ${i + 1} full size`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.url} alt={`Finished photo ${i + 1}`} loading="lazy" className={`w-full rounded-lg bg-slate-100 object-cover ${aspect === "4x5" ? "aspect-[4/5]" : "aspect-square"}`} />
                </a>
                <a href={a.url} download={`${name}-${i + 1}.jpg`} aria-label={`Download photo ${i + 1}`} className="btn-secondary btn-sm w-full mt-1.5 min-h-[40px]">
                  Download
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      {video && (
        <div className={`max-w-[240px] ${hasImages ? "mt-5" : ""}`}>
          <h3 className="text-sm font-medium text-slate-800 mb-2">Video</h3>
          {videoLiveMode ? (
            <>
              <video src={video.url} controls playsInline preload="metadata" className="w-full rounded-lg bg-slate-900 aspect-[9/16]" />
              <a href={video.url} download={`${name}.mp4`} className="btn-secondary btn-sm w-full mt-1.5 min-h-[40px]">
                Download video
              </a>
            </>
          ) : (
            <p className="text-sm text-slate-600">Video making is switched off on this server, so there's nothing to play.</p>
          )}
        </div>
      )}
    </Section>
  );
}

/** Same limits as the server. Instagram refuses photos taller than 4:5 or wider than 1.91:1. */
const MAX_OWN_PHOTOS = 10;
const MAX_OWN_FILE_MB = 100;
function wrongShapeForInstagram(size: string | null): boolean {
  const [width, height] = (size ?? "").split("x").map(Number);
  return Boolean(width && height) && (width! / height! < 0.795 || width! / height! > 1.92);
}

function OwnFiles({ assets, canEdit, locked, published, progress, busy, onAdd, onRemove }: { assets: PostAsset[]; canEdit: boolean; locked: boolean; published: boolean; progress: string | null; busy: boolean; onAdd: (files: File[]) => void; onRemove: (id: string) => void }) {
  const photos = assets.filter((a) => a.kind === "PROCESSED_IMAGE");
  const video = assets.find((a) => a.kind === "VIDEO");
  const full = photos.length >= MAX_OWN_PHOTOS && video;
  const removeButton = (id: string, label: string) =>
    canEdit &&
    !locked && (
      <button type="button" aria-label={label} disabled={busy} onClick={() => onRemove(id)} className="absolute top-1.5 right-1.5 w-9 h-9 flex items-center justify-center bg-slate-900/75 text-white rounded-full hover:bg-slate-900">
        <CloseIcon width={15} height={15} />
      </button>
    );
  return (
    <Section title="Your photos and video" hint={`Up to ${MAX_OWN_PHOTOS} photos and 1 video, each under ${MAX_OWN_FILE_MB} MB. We post them as they are.`}>
      <ul className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {photos.map((a, i) => (
          <li key={a.id} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={a.url} alt={`Photo ${i + 1}`} loading="lazy" className="w-full aspect-[4/5] object-contain rounded-lg bg-slate-100" />
            {removeButton(a.id, `Remove photo ${i + 1}`)}
          </li>
        ))}
        {video && (
          <li className="relative">
            <video src={video.url} controls playsInline preload="metadata" aria-label="Your video" className="w-full aspect-[4/5] object-contain rounded-lg bg-slate-900" />
            {removeButton(video.id, "Remove video")}
          </li>
        )}
        {canEdit && !locked && !full && (
          <li>
            <label
              className={`w-full aspect-[4/5] flex items-center justify-center text-center rounded-lg border-2 border-dashed p-3 text-sm font-medium focus-within:ring-2 focus-within:ring-brand-500/40 ${
                busy ? "border-slate-200 text-slate-500" : "border-slate-300 text-brand-700 cursor-pointer hover:bg-brand-50/50"
              }`}
            >
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"
                multiple
                disabled={busy}
                className="sr-only"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  if (files.length > 0) onAdd(files);
                }}
              />
              <span role="status">{progress ?? (assets.length === 0 ? "Add photos or a video" : "Add more")}</span>
            </label>
          </li>
        )}
      </ul>
      {canEdit && published && !locked && <p className="text-sm text-slate-600 mt-3">Changing these won't change what's already published.</p>}
      {locked && <p className="text-sm text-slate-600 mt-3">You can change these once publishing has finished.</p>}
    </Section>
  );
}

function PostBody() {
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const params = useParams<{ id: string }>();
  const base = `/api/orgs/${selectedOrgId}/posts/${params.id}`;
  const canEdit = roleForSelectedOrg === "OWNER" || roleForSelectedOrg === "ADMIN";
  const fileInput = useRef<HTMLInputElement>(null);
  // Checked and set at once, unlike state, so a fast double-click can't start something twice.
  const inFlight = useRef(false);

  const [detail, setDetail] = useState<PostDetail | null>(null);
  const [templates, setTemplates] = useState<PostTemplate[]>([]);
  const [listing, setListing] = useState<Listing | null>(null);
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [accounts, setAccounts] = useState<Array<{ provider: string; displayName: string | null }>>([]);
  const [videoLiveMode, setVideoLiveMode] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [channelEdits, setChannelEdits] = useState<Partial<Record<Channel, Partial<ChannelEdit>>>>({});
  const [editing, setEditing] = useState<boolean | null>(null);
  const [previewTall, setPreviewTall] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  async function refresh() {
    const next = await apiFetch<PostDetail>(base);
    setDetail(next);
    return next;
  }

  useEffect(() => {
    if (!selectedOrgId) return;
    let current = true;
    void (async () => {
      try {
        const [post, templatesRes, config, listings, tracksRes, accountsRes] = await Promise.all([
          apiFetch<PostDetail>(base),
          apiFetch<{ templates: PostTemplate[] }>("/api/post-templates"),
          apiFetch<{ videoLiveMode: boolean; demoMode: boolean }>("/api/config"),
          apiFetch<{ listings: Listing[] }>(`/api/orgs/${selectedOrgId}/listings`),
          apiFetch<{ tracks: MusicTrack[] }>("/api/music-tracks"),
          apiFetch<{ accounts: Array<{ provider: string; displayName: string | null }> }>(`/api/orgs/${selectedOrgId}/social-accounts`)
        ]);
        if (!current) return;
        setDetail(post);
        setDraft(draftOf(post));
        setTemplates(templatesRes.templates);
        setVideoLiveMode(config.videoLiveMode);
        setDemoMode(config.demoMode);
        setListing(listings.listings.find((l) => l.id === post.post.listingId) ?? null);
        setTracks(tracksRes.tracks);
        setAccounts(accountsRes.accounts);
      } catch (err) {
        if (current) setLoadError(err instanceof ApiError && err.status === 404 ? "This post doesn't exist, or belongs to another agency." : "Couldn't load this post. Please refresh the page.");
      }
    })();
    return () => {
      current = false;
    };
  }, [selectedOrgId, base]);

  const stage = detail && postStage({ status: detail.post.status, channels: detail.channels });
  const working = stage === "making" || stage === "publishing";
  useEffect(() => {
    if (!working) return;
    const interval = setInterval(() => void refresh().catch(() => undefined), 3000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working, base]);

  if (loadError) {
    return (
      <div className="space-y-3">
        <ErrorNote>{loadError}</ErrorNote>
        <Link href="/posts" className="link text-sm">Back to posts</Link>
      </div>
    );
  }
  if (!detail || !draft || !stage) return <PostSkeleton />;

  const { post } = detail;
  const photos = detail.assets.filter((a) => a.kind === "SOURCE_PHOTO");
  const hasImages = detail.assets.some((a) => a.kind === "PROCESSED_IMAGE");
  const hasVideo = detail.assets.some((a) => a.kind === "VIDEO");
  const hasFiles = stage !== "making" && (hasImages || hasVideo);
  const template = templates.find((t) => t.id === draft.templateId);
  const showEditor = canEdit && !post.ownMedia && stage !== "making" && (editing ?? !hasFiles);
  const changed = JSON.stringify(draft) !== JSON.stringify(draftOf(detail));
  const canMake = photos.length >= MIN_POST_PHOTOS && (draft.generateImages || draft.generateVideo);

  /** Runs one action at a time and shows what went wrong, if anything. */
  async function run(name: string, fallback: string, action: () => Promise<string | null>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(name);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : fallback);
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  const saveDraft = () =>
    apiFetch(`${base}/customize`, {
      method: "PATCH",
      body: JSON.stringify({ ...draft!.customization, templateId: draft!.templateId, generateImages: draft!.generateImages, generateVideo: draft!.generateVideo })
    });

  const save = () =>
    run("save", "Couldn't save your changes. Please try again.", async () => {
      await saveDraft();
      await refresh();
      return "Saved. Make the post to see your changes in the files.";
    });

  const make = () =>
    run("make", "Couldn't start making the post. Please try again.", async () => {
      await saveDraft();
      await apiFetch(`${base}/generate`, { method: "POST" });
      setEditing(null);
      await refresh();
      window.scrollTo(0, 0);
      return null;
    });

  const addPhotos = (files: File[]) =>
    run("photos", "Couldn't add one or more photos. Please try again.", async () => {
      try {
        for (const file of files) {
          const form = new FormData();
          form.append("file", file);
          // Not apiFetch: the browser has to set the multipart content type itself.
          const response = await fetch(`${base}/photos`, { method: "POST", body: form, credentials: "include" });
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          if (!response.ok) throw new ApiError(body.error ?? `Couldn't add ${file.name}.`, response.status);
        }
      } finally {
        if (fileInput.current) fileInput.current.value = "";
        await refresh();
      }
      return null;
    });

  const addOwnFiles = (files: File[]) =>
    run("media", "Couldn't add one or more files. Please try again.", async () => {
      try {
        for (const [i, file] of files.entries()) {
          if (file.size > MAX_OWN_FILE_MB * 1024 * 1024) throw new ApiError(`${file.name} is too big. Use a file under ${MAX_OWN_FILE_MB} MB.`, 413);
          setUploading(files.length === 1 ? "Uploading…" : `Uploading ${i + 1} of ${files.length}…`);
          const form = new FormData();
          form.append("file", file);
          const response = await fetch(`${base}/media`, { method: "POST", body: form, credentials: "include" });
          const body = (await response.json().catch(() => ({}))) as { error?: string };
          if (!response.ok) throw new ApiError(response.status < 500 && body.error ? `${file.name}: ${body.error}` : `Couldn't add ${file.name}. Please try again.`, response.status);
        }
      } finally {
        setUploading(null);
        await refresh();
      }
      return null;
    });

  const removeOwnFile = (id: string) =>
    run("media", "Couldn't remove that file. Please try again.", async () => {
      await apiFetch(`${base}/media/${id}`, { method: "DELETE", body: "{}" });
      await refresh();
      return null;
    });

  const removePhoto = (id: string) =>
    run("photos", "Couldn't remove that photo. Please try again.", async () => {
      await apiFetch(`${base}/photos/${id}`, { method: "DELETE" });
      await refresh();
      return null;
    });

  const oddPhotos = detail.assets
    .filter((a) => a.kind === "PROCESSED_IMAGE")
    .flatMap((a, i) => (post.ownMedia && wrongShapeForInstagram(a.aspectRatio) ? [i + 1] : []));
  const channels = detail.channels
    .map((c) => ({ ...c, ...channelEdits[c.channel] }))
    .map((c) => ({
      ...c,
      account: accounts.find((a) => a.provider === ACCOUNT_FOR[c.channel]),
      // Why it can't be published there yet, if anything.
      missing:
        c.channel === "YOUTUBE" && !hasVideo
          ? "YouTube needs a video, and this post doesn't have one."
          : c.channel === "INSTAGRAM" && post.ownMedia && oddPhotos.length > 0
            ? `Instagram doesn't accept the shape of photo ${listNames(oddPhotos.map(String))}. Use photos between tall (4:5) and wide (1.91:1).`
            : null,
      // Instagram and Facebook get the photos if there are any, otherwise the video.
      sends: c.channel === "YOUTUBE" ? "the video" : !hasImages ? (c.channel === "INSTAGRAM" ? "the video, as a reel" : "the video") : hasVideo ? "the photos, not the video" : "the photos",
      done: ["PENDING", "PUBLISHING", "PUBLISHED"].includes(c.status)
    }));
  const chosen = channels.filter((c) => c.enabled && !c.done && c.account && !c.missing);
  const editChannel = (channel: Channel, edit: Partial<ChannelEdit>) => setChannelEdits((all) => ({ ...all, [channel]: { ...all[channel], ...edit } }));

  const publish = () =>
    run("publish", "Couldn't start publishing. Please try again.", async () => {
      await apiFetch(`${base}/channels`, {
        method: "PATCH",
        body: JSON.stringify({
          // A channel that can't be used is switched off, so an old choice doesn't fail.
          channels: channels.filter((c) => !c.done).map((c) => ({ channel: c.channel, enabled: chosen.includes(c), caption: c.caption ?? "", title: c.title ?? "" }))
        })
      });
      await apiFetch(`${base}/publish`, { method: "POST" });
      setChannelEdits({});
      await refresh();
      return null;
    });

  const writePortal = (portal: string) =>
    run(portal, "Couldn't write the text. Please try again.", async () => {
      await apiFetch(`${base}/portal-export`, { method: "POST", body: JSON.stringify({ portal }) });
      await refresh();
      return null;
    });

  const setCustomization = (patch: Partial<PostCustomizationData>) => setDraft({ ...draft, customization: { ...draft.customization, ...patch } });
  const { customization } = draft;
  const hidden = customization.hiddenLayers ?? [];

  return (
    <div className="space-y-5 max-w-4xl animate-fade-in">
      <div>
        <div className="flex min-w-0 items-center gap-1.5 text-sm text-slate-500 mb-2">
          <Link href="/posts" className="hover:text-slate-800">Posts</Link>
          <ChevronRightIcon width={12} height={12} />
          <span className="truncate">{listing?.projectName ?? "Post"}</span>
        </div>
        <h1 className="page-title break-words">{listing?.projectName ?? "Post"}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-slate-600 mt-1.5">
          <PostStageBadge post={{ status: post.status, channels: detail.channels }} />
          {post.ownMedia ? OWN_FILES_NAME : templates.find((t) => t.id === post.templateId)?.name}
        </p>
      </div>

      <div aria-live="polite" className="empty:hidden space-y-3">
        {notice && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-lg px-3 py-2">{notice}</p>}
        {error && <ErrorNote>{error}</ErrorNote>}
        {stage === "failed" && <ErrorNote>The post couldn't be made{post.error ? `: ${post.error}` : ""}. Check the photos below and try again.</ErrorNote>}
      </div>

      {stage === "making" && (
        <Section title="Making your post" hint="This usually takes a minute or two. You can leave this page and come back.">
          <div role="progressbar" aria-label="Making your post" aria-valuenow={post.progress} aria-valuemin={0} aria-valuemax={100} className="h-2 rounded-full bg-brand-100 overflow-hidden">
            <div className="h-full rounded-full bg-brand-600 transition-all duration-500" style={{ width: `${Math.max(4, post.progress)}%` }} />
          </div>
          <p className="text-sm text-slate-600 mt-2 tabular-nums">{post.progress}% done</p>
        </Section>
      )}

      {post.ownMedia && (
        <OwnFiles
          assets={detail.assets}
          canEdit={canEdit}
          locked={stage === "publishing"}
          published={detail.channels.some((c) => c.status === "PUBLISHED")}
          progress={uploading}
          busy={busy !== null}
          onAdd={(files) => void addOwnFiles(files)}
          onRemove={(id) => void removeOwnFile(id)}
        />
      )}

      {hasFiles && !post.ownMedia && <FinishedFiles detail={detail} name={(listing?.projectName ?? "post").replace(/[^\w-]+/g, "-")} videoLiveMode={videoLiveMode} />}

      {hasFiles && (
        <Section title="Publish" hint={canEdit && channels.some((c) => !c.done) ? `Choose where this post goes. ${demoMode ? "Demo mode is on, so it won't really be published." : "It becomes public straight away."}` : undefined}>
          <ul className="divide-y divide-slate-100 -my-3">
            {channels.map((c) => {
              const usable = canEdit && !c.done && Boolean(c.account) && !c.missing;
              return (
                <li key={c.id} className="py-3">
                  <div className="flex items-center justify-between gap-3">
                    <label className="flex items-center gap-3 min-h-[40px] min-w-0">
                      <input type="checkbox" className="checkbox shrink-0" disabled={!usable} checked={c.done || (usable && c.enabled)} onChange={(e) => editChannel(c.channel, { enabled: e.target.checked })} />
                      <span className="min-w-0">
                        <span className="block font-medium text-slate-900">{CHANNEL_NAMES[c.channel]}</span>
                        {c.account?.displayName && <span className="block text-sm text-slate-600 truncate">{c.account.displayName}</span>}
                      </span>
                    </label>
                    {c.status === "PUBLISHED" ? (
                      <span className="badge bg-emerald-50 text-emerald-700 whitespace-nowrap">
                        Published{c.publishedAt && ` ${new Date(c.publishedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
                      </span>
                    ) : c.done ? (
                      <span className="badge bg-amber-50 text-amber-800">Publishing…</span>
                    ) : !c.account ? (
                      <Link href="/integrations" className="link text-sm whitespace-nowrap">Connect</Link>
                    ) : null}
                  </div>
                  {!c.done && c.account && c.missing && <p className="text-sm text-slate-600 ml-7">{c.missing}</p>}
                  {c.status === "FAILED" && c.error && (
                    <div className="mt-2">
                      <ErrorNote>
                        Last try didn't work: {c.error}
                      </ErrorNote>
                    </div>
                  )}
                  {usable && c.enabled && (
                    <div className="mt-2 space-y-3">
                      <p className="text-sm text-slate-600">
                        This posts {c.sends}.{c.channel !== "YOUTUBE" && hasImages && hasVideo && " To post the video here as well, make another post with only the video."}
                      </p>
                      {c.channel === "YOUTUBE" && (
                        <label className="block">
                          <span className="field-label">Video title</span>
                          <input className="field" maxLength={100} value={c.title ?? ""} onChange={(e) => editChannel(c.channel, { title: e.target.value })} />
                        </label>
                      )}
                      <label className="block">
                        <span className="field-label">{c.channel === "YOUTUBE" ? "Video description" : "Caption"}</span>
                        <textarea className="field" rows={5} value={c.caption ?? ""} onChange={(e) => editChannel(c.channel, { caption: e.target.value })} />
                      </label>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {canEdit && channels.some((c) => !c.done) && (
            <button type="button" onClick={() => void publish()} disabled={busy !== null || chosen.length === 0} className="btn-primary min-h-[44px] mt-5 whitespace-normal">
              {busy === "publish" ? "Starting…" : chosen.length > 0 ? `Publish to ${listNames(chosen.map((c) => CHANNEL_NAMES[c.channel]))}` : "Choose where to publish"}
            </button>
          )}
        </Section>
      )}

      {canEdit && hasFiles && !post.ownMedia && (
        <button type="button" aria-expanded={showEditor} onClick={() => setEditing(!showEditor)} className="card-interactive w-full p-5 flex items-center justify-between gap-3 text-left">
          <span>
            <span className="section-title block">Change photos, words or style</span>
            <span className="block text-sm text-slate-600 mt-0.5">Then make the post again.{detail.channels.some((c) => c.status === "PUBLISHED") && " What you've already published stays as it is."}</span>
          </span>
          <ChevronDownIcon width={18} height={18} className={`shrink-0 text-slate-500 transition-transform ${showEditor ? "rotate-180" : ""}`} />
        </button>
      )}

      {showEditor && (
        <>
          <Section title="Photos" hint={`${photos.length} added. Use ${MIN_POST_PHOTOS} to ${MAX_PHOTOS}.`}>
            <ul className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {photos.map((a, i) => (
                <li key={a.id} className="relative aspect-square">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={a.url} alt={`Photo ${i + 1}`} loading="lazy" className="w-full h-full object-cover rounded-lg bg-slate-100" />
                  <button
                    type="button"
                    aria-label={`Remove photo ${i + 1}`}
                    disabled={busy !== null}
                    onClick={() => void removePhoto(a.id)}
                    className="absolute top-1 right-1 w-8 h-8 flex items-center justify-center bg-slate-900/75 text-white rounded-full hover:bg-slate-900"
                  >
                    <CloseIcon width={14} height={14} />
                  </button>
                </li>
              ))}
              {photos.length < MAX_PHOTOS && (
                <li className="aspect-square">
                  <label
                    className={`w-full h-full flex items-center justify-center text-center rounded-lg border-2 border-dashed p-2 text-sm font-medium focus-within:ring-2 focus-within:ring-brand-500/40 ${
                      busy ? "border-slate-200 text-slate-500" : "border-slate-300 text-brand-700 cursor-pointer hover:bg-brand-50/50"
                    }`}
                  >
                    <input ref={fileInput} type="file" accept="image/*" multiple disabled={busy !== null} onChange={(e) => e.target.files?.length && void addPhotos(Array.from(e.target.files))} className="sr-only" />
                    {busy === "photos" ? "Working…" : "Add photos"}
                  </label>
                </li>
              )}
            </ul>
          </Section>

          <Section title="Look and words">
            <StylePicker styles={templates} value={draft.templateId} onChange={(templateId) => setDraft({ ...draft, templateId })} />
            {template && listing && (
              <div className="flex flex-col sm:flex-row gap-6 mt-5">
                <div className="shrink-0 w-[200px] mx-auto sm:mx-0">
                  <div className={`relative overflow-hidden rounded-xl bg-slate-300 ${previewTall ? "aspect-[4/5]" : "aspect-square"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {photos[0] && <img src={photos[0].url} alt="" className="absolute inset-0 w-full h-full object-cover" />}
                    <PreviewText layers={template.layers} listing={listing} customization={customization} height={previewTall ? 1350 : 1080} />
                  </div>
                  <button type="button" onClick={() => setPreviewTall(!previewTall)} className="link text-sm mt-1.5 py-1">
                    {previewTall ? "Show square" : "Show tall"}
                  </button>
                  <p className="text-xs text-slate-500">A close preview. The finished photos may differ slightly.</p>
                </div>
                <div className="flex-1 min-w-0 space-y-4">
                  {template.layers
                    .filter((l) => l.kind !== "details-block")
                    .map((l) => {
                      const visible = !hidden.includes(l.role);
                      const name = LAYER_NAMES[l.role] ?? l.role;
                      return (
                        <div key={l.role}>
                          <Check label={name} checked={visible} onChange={(on) => setCustomization({ hiddenLayers: on ? hidden.filter((r) => r !== l.role) : [...hidden, l.role] })} />
                          {visible && (
                            <input
                              aria-label={`${name} text`}
                              className="field"
                              placeholder={l.kind === "branding" ? "From your settings" : fillPlaceholders(l.defaultText ?? "", listing)}
                              value={customization.textOverrides[l.role] ?? ""}
                              onChange={(e) => setCustomization({ textOverrides: { ...customization.textOverrides, [l.role]: e.target.value } })}
                            />
                          )}
                        </div>
                      );
                    })}
                  <fieldset>
                    <legend className="field-label">Details to show</legend>
                    <div className="flex flex-wrap gap-x-5">
                      {Object.entries(DETAIL_FIELDS).map(([field, label]) => (
                        <Check
                          key={field}
                          label={label}
                          checked={customization.detailFields.includes(field)}
                          onChange={(on) => setCustomization({ detailFields: on ? [...customization.detailFields, field] : customization.detailFields.filter((f) => f !== field) })}
                        />
                      ))}
                    </div>
                  </fieldset>
                </div>
              </div>
            )}
          </Section>

          <Section title={hasFiles ? "Make it again" : "Make the post"} hint={hasFiles ? "This replaces the files above." : undefined}>
            <div className="flex flex-wrap gap-x-5">
              <Check label="Photos" checked={draft.generateImages} onChange={(generateImages) => setDraft({ ...draft, generateImages })} />
              <Check label="Video" checked={draft.generateVideo} onChange={(generateVideo) => setDraft({ ...draft, generateVideo })} />
            </div>
            {draft.generateVideo && tracks.length > 0 && (
              <label className="block mt-2 max-w-sm">
                <span className="field-label">Music for the video</span>
                <select className="field min-h-[44px]" value={customization.musicTrackId ?? ""} onChange={(e) => setCustomization({ musicTrackId: e.target.value || null })}>
                  <option value="">No music</option>
                  {tracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} ({t.moodTag})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <button type="button" onClick={() => void make()} disabled={busy !== null || !canMake} className="btn-primary min-h-[44px]">
                {busy === "make" ? "Starting…" : hasFiles ? "Make again" : "Make post"}
              </button>
              {changed && (
                <button type="button" onClick={() => void save()} disabled={busy !== null} className="btn-secondary min-h-[44px]">
                  {busy === "save" ? "Saving…" : "Save for later"}
                </button>
              )}
              {!canMake && (
                <p className="text-sm text-slate-600">
                  {photos.length < MIN_POST_PHOTOS ? `Add ${MIN_POST_PHOTOS - photos.length} more photo${MIN_POST_PHOTOS - photos.length === 1 ? "" : "s"} first.` : "Choose photos, video or both."}
                </p>
              )}
            </div>
          </Section>
        </>
      )}

      <Section title="Text for property sites" hint="These sites don't let us post for you. Copy the text and paste it into your ad there.">
        <div className="space-y-4">
          {Object.entries(PORTALS).map(([portal, name]) => {
            const text = detail.portalExports.find((p) => p.portal === portal);
            return (
              <div key={portal}>
                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-medium text-slate-900">{name}</h3>
                  {text ? (
                    <CopyButton text={`${text.title}\n\n${text.description}`} label="Copy text" ariaLabel={`Copy text for ${name}`} className="btn-secondary btn-sm min-h-[40px]" />
                  ) : (
                    <button type="button" disabled={busy !== null} onClick={() => void writePortal(portal)} aria-label={`Write text for ${name}`} className="btn-secondary btn-sm min-h-[40px]">
                      {busy === portal ? "Writing…" : "Write text"}
                    </button>
                  )}
                </div>
                {text && (
                  <div className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                    <p className="font-medium text-slate-900">{text.title}</p>
                    <p className="whitespace-pre-wrap break-words mt-1">{text.description}</p>
                    <button type="button" disabled={busy !== null} onClick={() => void writePortal(portal)} className="link mt-2 py-1">
                      Write again with the latest details
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Section>
    </div>
  );
}

function PostSkeleton() {
  return (
    <div className="animate-fade-in max-w-4xl space-y-4">
      <div className="skeleton h-7 w-56" />
      <div className="skeleton h-64" />
      <div className="skeleton h-48" />
    </div>
  );
}

export default function PostPage() {
  return (
    <Shell>
      <PostBody />
    </Shell>
  );
}
