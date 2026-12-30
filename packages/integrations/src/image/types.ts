import type { SlideLayer } from "@pt/core";

/** Normalized (0..1, top-left anchored) layer to draw over a slide's base photo. */
export type ComposeTextLayer = SlideLayer;

export interface ComposeSlideInput {
  /** An absolute, fetchable URL for the slide's base photo (a post_assets SOURCE_PHOTO url). */
  photoUrl: string;
  width: number;
  height: number;
  layers: ComposeTextLayer[];
}
