"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Shell from "../../../components/Shell.tsx";
import { ChevronRightIcon } from "../../../components/icons.tsx";
import { CopyButton, ErrorNote } from "../../../components/listing-ui.tsx";
import { draftToPayload, EMPTY_DRAFT, ListingFields, PhotoGrid } from "../../../components/listing-fields.tsx";
import { useAuth } from "../../../lib/auth-context.tsx";
import { apiFetch, ApiError } from "../../../lib/api.ts";
import { MAX_PHOTOS, MIN_POST_PHOTOS, previewUrl, uploadListingPhoto, whatsappShareUrl, type Listing } from "../../../lib/listings.ts";

interface LocalPhoto {
  id: string;
  src: string;
  file: File;
}

function AddProperty() {
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [images, setImages] = useState(true);
  const [video, setVideo] = useState(true);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<{ listing: Listing; postId: string | null; postError: string | null } | null>(null);
  // If a step fails, pressing Publish again carries on from here instead of adding the property twice.
  const saved = useRef<{ orgId: string; id: string; uploaded: Set<string> } | null>(null);

  useEffect(() => {
    apiFetch<{ templates: { id: string; name: string }[] }>("/api/post-templates")
      .then((data) => {
        setTemplates(data.templates);
        setTemplateId((id) => id || data.templates[0]?.id || "");
      })
      .catch(() => setTemplates([]));
  }, []);

  const canMakeFiles = photos.length >= MIN_POST_PHOTOS && templateId !== "";

  async function publish(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrgId || progress) return;
    const result = draftToPayload(draft);
    if ("error" in result) return setError(result.error);
    if (photos.length === 0) return setError("Add at least one photo.");
    setError(null);
    setProgress("Saving…");
    const orgId = saved.current?.orgId ?? selectedOrgId;
    try {
      // Stays hidden from buyers until every photo is up.
      if (!saved.current) {
        const { listing } = await apiFetch<{ listing: Listing }>(`/api/orgs/${orgId}/listings`, { method: "POST", body: JSON.stringify({ ...result.payload, active: false }) });
        saved.current = { orgId, id: listing.id, uploaded: new Set() };
      }
      const { id, uploaded } = saved.current;
      for (const [i, photo] of photos.entries()) {
        if (uploaded.has(photo.id)) continue;
        setProgress(`Uploading photo ${i + 1} of ${photos.length}…`);
        await uploadListingPhoto(orgId, id, photo.file);
        uploaded.add(photo.id);
      }
      setProgress("Publishing…");
      const { listing } = await apiFetch<{ listing: Listing }>(`/api/orgs/${orgId}/listings/${id}`, { method: "PATCH", body: JSON.stringify({ ...result.payload, active: true }) });

      let postId: string | null = null;
      let postError: string | null = null;
      if (canMakeFiles && (images || video)) {
        try {
          const { post } = await apiFetch<{ post: { id: string } }>(`/api/orgs/${orgId}/listings/${id}/posts`, {
            method: "POST",
            body: JSON.stringify({ templateId, generateImages: images, generateVideo: video })
          });
          postId = post.id;
        } catch (err) {
          postError = `The property is live, but its post wasn't made. ${err instanceof ApiError ? err.message : "You can make it from Posts."}`;
        }
      }
      setLive({ listing, postId, postError });
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Press Publish to carry on from where it stopped.");
    } finally {
      setProgress(null);
    }
  }

  if (live) return <LiveProperty orgId={saved.current!.orgId} {...live} />;

  if (roleForSelectedOrg === "VIEWER") return <ErrorNote>Only the owner and admins can add properties.</ErrorNote>;

  const started = saved.current !== null;
  return (
    <form onSubmit={publish} className="animate-fade-in space-y-5">
      <div>
        <div className="flex min-w-0 items-center gap-1.5 text-sm text-slate-500 mb-2">
          <Link href="/listings" className="hover:text-slate-800">Listings</Link>
          <ChevronRightIcon width={12} height={12} />
          <span className="truncate">Add property</span>
        </div>
        <h1 className="page-title">Add property</h1>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] gap-5 items-start">
        <div className="space-y-5 min-w-0">
          <section className="card p-5 space-y-4">
            <div>
              <h2 className="section-title">Photos</h2>
              <p className="text-sm text-slate-600">Up to {MAX_PHOTOS}. The first one is the cover.</p>
            </div>
            <PhotoGrid
              photos={photos}
              max={MAX_PHOTOS}
              busy={progress !== null || started}
              onAdd={(files) => setPhotos((p) => [...p, ...files.map((file) => ({ id: `${Date.now()}-${Math.random()}`, src: URL.createObjectURL(file), file }))])}
              onRemove={(id) => setPhotos((p) => p.filter((x) => x.id !== id))}
              onMakeCover={(id) => setPhotos((p) => [...p.filter((x) => x.id === id), ...p.filter((x) => x.id !== id)])}
            />
          </section>
          <section className="card p-5 space-y-4">
            <h2 className="section-title">Details</h2>
            <ListingFields draft={draft} onChange={setDraft} />
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-6">
          <section className="card p-5 space-y-4">
            <div>
              <h2 className="section-title">Make a post too</h2>
              <p className="text-sm text-slate-600">{canMakeFiles ? "We'll make it from the photos you added." : `Add at least ${MIN_POST_PHOTOS} photos to make one.`}</p>
            </div>
            <fieldset disabled={!canMakeFiles} className="space-y-3 disabled:opacity-60">
              <label className="flex gap-3 text-sm">
                <input type="checkbox" className="checkbox mt-0.5 shrink-0" checked={images} onChange={(e) => setImages(e.target.checked)} />
                <span><span className="block font-medium">Photos</span><span className="text-slate-600">For Instagram and Facebook</span></span>
              </label>
              <label className="flex gap-3 text-sm">
                <input type="checkbox" className="checkbox mt-0.5 shrink-0" checked={video} onChange={(e) => setVideo(e.target.checked)} />
                <span><span className="block font-medium">Video</span><span className="text-slate-600">A short slideshow, also shown on the property's page</span></span>
              </label>
              <label className="block">
                <span className="field-label">Style</span>
                <select className="field min-h-[44px]" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            </fieldset>
          </section>
          {error && <ErrorNote>{error}</ErrorNote>}
          <button type="submit" disabled={progress !== null} className="btn-primary w-full min-h-[48px]">
            {progress ?? "Publish and get link"}
          </button>
        </aside>
      </div>
    </form>
  );
}

function LiveProperty({ orgId, listing, postId, postError }: { orgId: string; listing: Listing; postId: string | null; postError: string | null }) {
  return (
    <div className="animate-fade-in space-y-5">
      <div>
        <div className="flex min-w-0 items-center gap-1.5 text-sm text-slate-500 mb-2">
          <Link href="/listings" className="hover:text-slate-800">Listings</Link>
          <ChevronRightIcon width={12} height={12} />
          <span className="truncate">{listing.projectName}</span>
        </div>
        <h1 className="page-title break-words">{listing.projectName} is live</h1>
      </div>
      <section className="card p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="section-title">Share this link</h2>
          <p className="text-base break-all">{listing.publicUrl.replace(/^https?:\/\//, "")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={listing.publicUrl} className="btn-primary min-h-[44px]" />
          <a href={whatsappShareUrl(listing)} target="_blank" rel="noopener noreferrer" className="btn-secondary min-h-[44px]">Send on WhatsApp</a>
          <a href={previewUrl(listing)} target="_blank" rel="noopener noreferrer" className="btn-secondary min-h-[44px]">View page</a>
        </div>
      </section>
      {postError && <ErrorNote>{postError}</ErrorNote>}
      {postId && <PostProgress orgId={orgId} postId={postId} />}
    </div>
  );
}

function PostProgress({ orgId, postId }: { orgId: string; postId: string }) {
  const [post, setPost] = useState<{ status: string; progress: number } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    async function poll() {
      const next = await apiFetch<{ post: { status: string; progress: number } }>(`/api/orgs/${orgId}/posts/${postId}`).catch(() => null);
      if (stopped) return;
      if (next) setPost(next.post);
      if (!next || next.post.status === "DRAFT" || next.post.status === "GENERATING") timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [orgId, postId]);

  const ready = post?.status === "READY";
  const failed = post?.status === "FAILED";
  return (
    <section className="card p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0">
        <h2 className="section-title" role="status">{ready ? "Your post is ready" : failed ? "The post couldn't be made" : "Making your post"}</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          {ready ? "Check it, then download or publish it." : failed ? "Open it to see what went wrong and try again." : `${post?.progress ?? 0}% done. This usually takes a minute or two, and you can leave this page.`}
        </p>
      </div>
      <Link href={`/posts/${postId}`} className={`${ready ? "btn-primary" : "btn-secondary"} min-h-[44px]`}>Open post</Link>
    </section>
  );
}

export default function AddPropertyPage() {
  return (
    <Shell>
      <AddProperty />
    </Shell>
  );
}
