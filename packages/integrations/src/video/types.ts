export interface VideoSlideInput {
  /** A pre-rendered still (same width/height as the output) — produced by image/compose.ts so
   * the slideshow renderer never has to know about text layers, branding, etc. itself. */
  imageBuffer: Buffer;
  durationSeconds: number;
}

export interface ComposeSlideshowInput {
  slides: VideoSlideInput[];
  width: number;
  height: number;
  /** A local filesystem path to an already-downloaded track (see packages/db music_tracks),
   * or undefined for a silent video. */
  musicFilePath?: string;
}

export interface VideoComposeProvider {
  readonly name: string;
  composeSlideshow(input: ComposeSlideshowInput): Promise<Buffer>;
}
