import type { ComposeSlideshowInput, VideoComposeProvider } from "./types.ts";

/** Used when DEMO_MODE=true — ffmpeg encoding is slow and not needed to exercise the rest of the
 * post pipeline (generation status, publish flow) in tests/demo. */
export class FakeVideoComposeProvider implements VideoComposeProvider {
  readonly name = "fake";

  async composeSlideshow(_input: ComposeSlideshowInput): Promise<Buffer> {
    return Buffer.from("fake-mp4-stub");
  }
}
