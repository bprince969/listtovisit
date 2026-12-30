"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Shell from "../../../../components/Shell.tsx";
import { ChevronRightIcon } from "../../../../components/icons.tsx";
import { ErrorNote } from "../../../../components/listing-ui.tsx";
import { draftFromListing, draftToPayload, ListingFields, PhotoGrid, type ListingDraft } from "../../../../components/listing-fields.tsx";
import { useAuth } from "../../../../lib/auth-context.tsx";
import { apiFetch, ApiError } from "../../../../lib/api.ts";
import { MAX_PHOTOS, uploadListingPhoto, type Listing } from "../../../../lib/listings.ts";

function EditProperty() {
  const { id } = useParams<{ id: string }>();
  const { selectedOrgId, roleForSelectedOrg } = useAuth();
  const router = useRouter();
  const [listing, setListing] = useState<Listing | null>(null);
  const [draft, setDraft] = useState<ListingDraft | null>(null);
  const [busy, setBusy] = useState<"photos" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const base = `/api/orgs/${selectedOrgId}/listings/${id}`;

  useEffect(() => {
    if (!selectedOrgId) return;
    apiFetch<{ listing: Listing }>(base)
      .then((data) => {
        setListing(data.listing);
        setDraft(draftFromListing(data.listing));
      })
      .catch(() => setError("Couldn't load this property. Please refresh the page."));
  }, [base, selectedOrgId]);

  async function changePhotos(change: () => Promise<void>) {
    setBusy("photos");
    setPhotoError(null);
    try {
      await change();
    } catch (err) {
      setPhotoError(err instanceof ApiError ? err.message : "Couldn't change the photos. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || busy) return;
    const result = draftToPayload(draft);
    if ("error" in result) return setError(result.error);
    setBusy("saving");
    setError(null);
    try {
      await apiFetch(base, { method: "PATCH", body: JSON.stringify(result.payload) });
      router.push(`/listings/${id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "That didn't save. Please try again.");
      setBusy(null);
    }
  }

  if (roleForSelectedOrg === "VIEWER") return <ErrorNote>Only the owner and admins can change properties.</ErrorNote>;
  if (!listing || !draft) return error ? <ErrorNote>{error}</ErrorNote> : <div className="skeleton h-96" />;

  return (
    <form onSubmit={save} className="animate-fade-in space-y-5 max-w-3xl">
      <div>
        <div className="flex min-w-0 items-center gap-1.5 text-sm text-slate-500 mb-2">
          <Link href="/listings" className="hover:text-slate-800">Listings</Link>
          <ChevronRightIcon width={12} height={12} />
          <Link href={`/listings/${id}`} className="truncate hover:text-slate-800">{listing.projectName}</Link>
        </div>
        <h1 className="page-title">Edit property</h1>
      </div>
      <section className="card p-5 space-y-4">
        <div>
          <h2 className="section-title">Photos</h2>
          <p className="text-sm text-slate-600">Up to {MAX_PHOTOS}. Photo changes save straight away.</p>
        </div>
        <PhotoGrid
          photos={listing.photoUrls.map((src, i) => ({ src, id: listing.photoKeys[i]! }))}
          max={MAX_PHOTOS}
          busy={busy !== null}
          onAdd={(files) =>
            void changePhotos(async () => {
              for (const file of files) setListing(await uploadListingPhoto(selectedOrgId!, id, file));
            })
          }
          onRemove={(key) => void changePhotos(async () => setListing((await apiFetch<{ listing: Listing }>(`${base}/photos/${key}`, { method: "DELETE", body: "{}" })).listing))}
          onMakeCover={(key) => void changePhotos(async () => setListing((await apiFetch<{ listing: Listing }>(`${base}/photos/${key}/cover`, { method: "POST", body: "{}" })).listing))}
        />
        {photoError && <ErrorNote>{photoError}</ErrorNote>}
      </section>
      <section className="card p-5 space-y-4">
        <h2 className="section-title">Details</h2>
        <ListingFields draft={draft} onChange={setDraft} />
      </section>
      {error && <ErrorNote>{error}</ErrorNote>}
      <button type="submit" disabled={busy !== null} className="btn-primary min-h-[48px] px-6">
        {busy === "saving" ? "Saving…" : "Save changes"}
      </button>
    </form>
  );
}

export default function EditPropertyPage() {
  return (
    <Shell>
      <EditProperty />
    </Shell>
  );
}
