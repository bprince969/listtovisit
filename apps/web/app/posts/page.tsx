"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import Shell from "../../components/Shell.tsx";
import { FilterTabs, SearchBox, matchesSearch, rememberFilter } from "../../components/filters.tsx";
import { PlusIcon, PostIcon } from "../../components/icons.tsx";
import { timeAgo } from "../../components/lead-ui.tsx";
import { ErrorNote } from "../../components/listing-ui.tsx";
import { CHANNEL_NAMES, OWN_FILES_NAME, PostStageBadge, StylePicker, postGroup, postStage, type PostGroup, type PostState, type PostStyle } from "../../components/post-ui.tsx";
import { useAuth } from "../../lib/auth-context.tsx";
import { apiFetch } from "../../lib/api.ts";
import { MIN_POST_PHOTOS } from "../../lib/listings.ts";

interface Post extends PostState {
  id: string;
  projectName: string;
  templateId: string;
  progress: number;
  coverUrl: string | null;
  coverIsVideo: boolean;
  ownMedia: boolean;
  createdAt: string;
}

interface ListingOption {
  id: string;
  projectName: string;
  locality: string;
  photoKeys: string[];
}

const PAGE_SIZE = 24;
const GROUPS: Array<{ id: PostGroup; label: string }> = [
  { id: "ready", label: "Ready to publish" },
  { id: "published", label: "Published" },
  { id: "unfinished", label: "Not finished" }
];

function NewPostForm({ orgId, startWith, listings, styles, onClose }: { orgId: string; startWith: string | null; listings: ListingOption[]; styles: PostStyle[]; onClose: () => void }) {
  const router = useRouter();
  const [listingId, setListingId] = useState(listings.length === 1 ? listings[0]!.id : (listings.find((l) => l.id === startWith)?.id ?? ""));
  const [own, setOwn] = useState(false);
  const [style, setStyle] = useState("");
  const [video, setVideo] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listing = listings.find((l) => l.id === listingId);
  const hasPhotos = (listing?.photoKeys.length ?? 0) >= MIN_POST_PHOTOS;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!listing || (!own && !style) || creating) return;
    setCreating(true);
    setError(null);
    try {
      const { post } = own
        ? await apiFetch<{ post: { id: string } }>(`/api/orgs/${orgId}/posts`, { method: "POST", body: JSON.stringify({ listingId: listing.id, ownMedia: true }) })
        : hasPhotos
        ? await apiFetch<{ post: { id: string } }>(`/api/orgs/${orgId}/listings/${listing.id}/posts`, {
            method: "POST",
            body: JSON.stringify({ templateId: style, generateImages: true, generateVideo: video })
          })
        : await apiFetch<{ post: { id: string } }>(`/api/orgs/${orgId}/posts`, { method: "POST", body: JSON.stringify({ listingId: listing.id, templateId: style }) });
      router.push(`/posts/${post.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't make the post. Please try again.");
      setCreating(false);
    }
  }

  return (
    <form onSubmit={submit} className="card p-5 mb-5 space-y-4 animate-slide-up">
      <fieldset>
        <legend className="field-label">What would you like to post?</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {[
            { own: false, title: "Make a post for me", about: "We add your words and style to the property's photos, and can make a video." },
            { own: true, title: "Use my own files", about: "Your photos or video are finished. Upload them and publish." }
          ].map((o) => (
            <label
              key={o.title}
              className={`flex items-start gap-3 rounded-xl p-3.5 text-sm border cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-brand-500/40 ${
                own === o.own ? "border-brand-500 bg-brand-50/60" : "border-slate-200 hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <input type="radio" name="kind" className="mt-0.5 accent-brand-600" checked={own === o.own} onChange={() => setOwn(o.own)} />
              <span className="min-w-0">
                <span className="block font-medium text-slate-900">{o.title}</span>
                <span className="block text-slate-600 mt-0.5">{o.about}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block">
        <span className="field-label">{own ? "Which property is it about?" : "Property"}</span>
        <select required className="field min-h-[44px]" value={listingId} onChange={(e) => setListingId(e.target.value)}>
          <option value="">Choose a property</option>
          {listings.map((l) => (
            <option key={l.id} value={l.id}>
              {l.projectName}, {l.locality}
            </option>
          ))}
        </select>
      </label>
      {!own && <StylePicker styles={styles} value={style} onChange={setStyle} />}
      {own && <p className="text-sm text-slate-700">We'll write a caption from the property's details. You can change it before you publish.</p>}
      {listing &&
        !own &&
        (hasPhotos ? (
          <div className="text-sm text-slate-700 space-y-2">
            <p>We'll use this property's {listing.photoKeys.length} photos. You can change them later.</p>
            <label className="flex items-center gap-2.5 min-h-[40px]">
              <input type="checkbox" className="checkbox" checked={video} onChange={(e) => setVideo(e.target.checked)} />
              Make a video too
            </label>
          </div>
        ) : (
          <p className="text-sm text-slate-700">
            This property has fewer than {MIN_POST_PHOTOS} photos, so you'll add photos for the post in the next step.
          </p>
        ))}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex gap-2">
        <button type="submit" disabled={creating || !listing || (!own && !style)} className="btn-primary min-h-[44px]">
          {creating ? "Starting…" : own ? "Next: add your files" : listing && !hasPhotos ? "Next: add photos" : "Make post"}
        </button>
        <button type="button" onClick={onClose} className="btn-ghost min-h-[44px]">
          Cancel
        </button>
      </div>
    </form>
  );
}

function PostCard({ post, styleName }: { post: Post; styleName: string }) {
  const stage = postStage(post);
  const live = post.channels.filter((c) => c.status === "PUBLISHED").map((c) => CHANNEL_NAMES[c.channel]);
  return (
    <li>
      <Link href={`/posts/${post.id}`} className="card-interactive overflow-hidden flex sm:flex-col h-full">
        <span className="relative block shrink-0 w-28 sm:w-full aspect-[4/5] bg-slate-100">
          {post.coverUrl && post.coverIsVideo ? (
            // Only the first frame is loaded, as a picture.
            <video src={`${post.coverUrl}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden className="absolute inset-0 w-full h-full object-cover pointer-events-none" />
          ) : post.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={post.coverUrl} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center text-slate-400">
              <PostIcon width={28} height={28} />
            </span>
          )}
        </span>
        <span className="flex flex-col items-start gap-1 p-4 min-w-0">
          <PostStageBadge post={post} />
          <span className="font-medium text-slate-900 break-words max-w-full mt-0.5">{post.projectName}</span>
          <span className="text-sm text-slate-600">{styleName}</span>
          <span className="text-xs text-slate-500">
            {stage === "making" ? `${post.progress}% done` : live.length > 0 ? `On ${live.join(", ")}` : `${stage === "draft" ? "Started" : "Made"} ${timeAgo(post.createdAt)}`}
          </span>
        </span>
      </Link>
    </li>
  );
}

function PostsBody() {
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const params = useSearchParams();
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [listings, setListings] = useState<ListingOption[]>([]);
  const [styles, setStyles] = useState<PostStyle[]>([]);
  const [failed, setFailed] = useState(false);
  // A property's page links here with ?new=<its id>.
  const [startWith] = useState(params.get("new"));
  const [adding, setAdding] = useState(startWith !== null);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [shown, setShown] = useState(PAGE_SIZE);
  const canEdit = roleForSelectedOrg === "OWNER" || roleForSelectedOrg === "ADMIN";
  const group = GROUPS.find((g) => g.id === params.get("show"));
  const busy = posts?.some((p) => ["making", "publishing"].includes(postStage(p))) ?? false;

  useEffect(() => {
    if (!selectedOrgId) return;
    let current = true;
    async function load() {
      try {
        const [postsRes, listingsRes, stylesRes] = await Promise.all([
          apiFetch<{ posts: Post[] }>(`/api/orgs/${selectedOrgId}/posts`),
          apiFetch<{ listings: ListingOption[] }>(`/api/orgs/${selectedOrgId}/listings`),
          apiFetch<{ templates: PostStyle[] }>("/api/post-templates")
        ]);
        if (!current) return;
        setPosts(postsRes.posts);
        setListings(listingsRes.listings);
        setStyles(stylesRes.templates);
        setFailed(false);
      } catch {
        if (current) setFailed(true);
      }
    }
    void load();
    const interval = setInterval(load, busy ? 4_000 : 30_000);
    return () => {
      current = false;
      clearInterval(interval);
    };
  }, [selectedOrgId, busy]);

  function filter(show: PostGroup | undefined, q: string) {
    setSearch(q);
    setShown(PAGE_SIZE);
    rememberFilter("/posts", show, q);
  }

  if (!posts || !selectedOrgId) {
    return failed ? <ErrorNote>Couldn't load your posts. Trying again…</ErrorNote> : <PostsSkeleton />;
  }

  const styleName = (p: Post) => (p.ownMedia ? OWN_FILES_NAME : (styles.find((s) => s.id === p.templateId)?.name ?? "Post"));
  const found = posts.filter((p) => matchesSearch(search, { name: styleName(p), projectName: p.projectName }));
  const visible = group ? found.filter((p) => postGroup(p) === group.id) : found;

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
        <div className="min-w-0">
          <h1 className="page-title">Posts</h1>
          <p className="page-subtitle">Post to Instagram, Facebook and YouTube. We can make the post, or you can use your own photos and video.</p>
        </div>
        {canEdit && listings.length > 0 && !adding && (
          <button type="button" onClick={() => setAdding(true)} className="btn-primary min-h-[40px]">
            <PlusIcon width={16} height={16} />
            New post
          </button>
        )}
      </div>

      {failed && (
        <div className="mb-4">
          <ErrorNote>Couldn't refresh your posts, so this list may be out of date. Trying again…</ErrorNote>
        </div>
      )}
      {adding && canEdit && listings.length > 0 && (
        <NewPostForm
          orgId={selectedOrgId}
          startWith={startWith}
          listings={listings}
          styles={styles}
          onClose={() => {
            setAdding(false);
            rememberFilter("/posts", group?.id, search);
          }}
        />
      )}

      {posts.length === 0 ? (
        !adding && (
          <div className="card p-10 text-center">
            <div className="w-12 h-12 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto mb-3">
              <PostIcon width={22} height={22} />
            </div>
            <p className="text-sm font-medium text-slate-800">No posts yet</p>
            {listings.length === 0 ? (
              <>
                <p className="text-sm text-slate-600 mt-1">Add a property first. Its photos become your post.</p>
                {canEdit && (
                  <Link href="/listings/new" className="btn-primary min-h-[44px] mt-4">
                    Add a property
                  </Link>
                )}
              </>
            ) : (
              <p className="text-sm text-slate-600 mt-1">Choose New post to make your first one.</p>
            )}
          </div>
        )
      ) : (
        <>
          <SearchBox label="Search posts" placeholder="Search by property or style" value={search} onChange={(q) => filter(group?.id, q)} />
          <FilterTabs
            label="Show posts"
            active={group?.id}
            onChange={(id) => filter(id, search)}
            tabs={[{ id: undefined, label: "All", count: found.length }, ...GROUPS.map((g) => ({ ...g, count: found.filter((p) => postGroup(p) === g.id).length }))]}
          />
          {visible.length === 0 ? (
            <div className="card p-8 text-center text-sm text-slate-600">
              {search.trim() ? "No posts match your search here." : "No posts here right now."}
              <button type="button" className="link ml-2" onClick={() => filter(undefined, "")}>
                Show all posts
              </button>
            </div>
          ) : (
            <ul className="grid grid-cols-1 sm:grid-cols-3 xl:grid-cols-4 gap-4">
              {visible.slice(0, shown).map((p) => (
                <PostCard key={p.id} post={p} styleName={styleName(p)} />
              ))}
            </ul>
          )}
          {visible.length > shown && (
            <button type="button" onClick={() => setShown(shown + PAGE_SIZE)} className="btn-secondary mt-4 mx-auto flex min-h-[44px]">
              Show more ({visible.length - shown} left)
            </button>
          )}
        </>
      )}
    </div>
  );
}

function PostsSkeleton() {
  return (
    <div className="animate-fade-in">
      <div className="skeleton h-7 w-24 mb-6" />
      <div className="skeleton h-11 max-w-sm mb-3" />
      <div className="grid grid-cols-1 sm:grid-cols-3 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="skeleton h-36 sm:h-80" />
        ))}
      </div>
    </div>
  );
}

export default function PostsPage() {
  return (
    <Shell>
      <Suspense fallback={<PostsSkeleton />}>
        <PostsBody />
      </Suspense>
    </Shell>
  );
}
