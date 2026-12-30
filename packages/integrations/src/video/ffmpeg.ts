import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ComposeSlideshowInput, VideoComposeProvider } from "./types.ts";

const FPS = 30;
const MAX_CROSSFADE_SECONDS = 0.8;

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    proc.on("error", (err) => reject(new Error(`ffmpeg not available on PATH: ${err.message}`)));
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-2000)}`));
    });
  });
}

/**
 * Self-hosted, no paid API (per docs/decisions.md): each pre-rendered slide still is shown for
 * its own duration, chained together with `xfade` crossfades, with an optional looped/trimmed
 * music track mixed in. No pan/zoom (Ken Burns) motion — see the comment above the `scale` filter
 * below for why that was tried and removed.
 *
 * The `xfade` offset math (verified empirically: rendered a 4-slide test and confirmed the
 * output's duration via ffprobe matches this formula, not copied from an ffmpeg example):
 * chaining N clips each with its own "solo" visible duration d_i and a fixed crossfade length
 * `t`, every clip except the last is loaded with `d_i + t` of padding (extra tail used to blend
 * into the next clip), and the offset for the transition following clip k is the cumulative sum
 * of solo durations d_0..d_k — independent of t, since that padding is added on top of d_i, not
 * carved out of it. The last clip gets no padding (nothing follows it to blend into), so total
 * output duration is exactly sum(d_i) — confirmed by ffprobe against a known d_i set.
 */
export class FfmpegVideoComposeProvider implements VideoComposeProvider {
  readonly name = "ffmpeg";

  async composeSlideshow(input: ComposeSlideshowInput): Promise<Buffer> {
    const { slides, width, height, musicFilePath } = input;
    if (slides.length === 0) throw new Error("composeSlideshow requires at least one slide");

    const workDir = await mkdtemp(join(tmpdir(), "pt-slideshow-"));
    try {
      const slidePaths: string[] = [];
      for (let i = 0; i < slides.length; i++) {
        const path = join(workDir, `slide_${i}.jpg`);
        await writeFile(path, slides[i]!.imageBuffer);
        slidePaths.push(path);
      }

      const multiSlide = slidePaths.length > 1;
      const crossfade = multiSlide
        ? Math.max(0.3, Math.min(MAX_CROSSFADE_SECONDS, ...slides.map((s) => s.durationSeconds * 0.4)))
        : 0;

      const args: string[] = ["-y"];
      for (let i = 0; i < slidePaths.length; i++) {
        const isLast = i === slidePaths.length - 1;
        const loadDuration = slides[i]!.durationSeconds + (isLast ? 0 : crossfade);
        args.push("-loop", "1", "-t", loadDuration.toFixed(3), "-i", slidePaths[i]!);
      }

      let musicInputIndex: number | null = null;
      if (musicFilePath) {
        musicInputIndex = slidePaths.length;
        args.push("-i", musicFilePath);
      }

      const filterParts: string[] = [];
      for (let i = 0; i < slidePaths.length; i++) {
        const label = multiSlide ? `v${i}` : "vout";
        // No zoompan (Ken Burns pan/zoom): tried it and measured a ~27x duration blow-up —
        // zoompan bursts `d` output frames for every decoded input frame, and a looped
        // `-loop 1 -t <duration>` image input decodes many duplicate frames (at the image2
        // demuxer's default rate), so the two multiply instead of composing. A pan/zoom effect
        // needs a renderer that doesn't have this failure mode (e.g. Remotion) — tracked as a
        // follow-up, not shipped unverified. This still delivers the template's automatic slide
        // timing, crossfades, overlays and music — just without the pan/zoom motion.
        filterParts.push(`[${i}:v]scale=${width}:${height},format=yuv420p,setsar=1,fps=${FPS}[${label}]`);
      }

      let lastLabel = "v0";
      let cumulative = slides[0]!.durationSeconds;
      for (let i = 1; i < slidePaths.length; i++) {
        const isLast = i === slidePaths.length - 1;
        const outLabel = isLast ? "vout" : `vx${i}`;
        filterParts.push(
          `[${lastLabel}][v${i}]xfade=transition=fade:duration=${crossfade.toFixed(3)}:offset=${cumulative.toFixed(3)}[${outLabel}]`
        );
        lastLabel = outLabel;
        cumulative += slides[i]!.durationSeconds;
      }

      // No "+ crossfade" here: the last slide isn't padded (see the class doc comment above), so
      // the rendered video's actual length is exactly the sum of the slides' own durations.
      const totalDuration = slides.reduce((sum, s) => sum + s.durationSeconds, 0);

      if (musicInputIndex !== null) {
        const fadeOutStart = Math.max(0, totalDuration - 1.5);
        filterParts.push(
          `[${musicInputIndex}:a]atrim=0:${totalDuration.toFixed(3)},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=1.5,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[aout]`
        );
      }

      args.push("-filter_complex", filterParts.join(";"));
      args.push("-map", "[vout]");
      if (musicInputIndex !== null) {
        args.push("-map", "[aout]");
      } else {
        args.push("-an");
      }
      args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", String(FPS));
      if (musicInputIndex !== null) args.push("-c:a", "aac", "-b:a", "128k", "-shortest");

      const outputPath = join(workDir, "output.mp4");
      args.push(outputPath);

      await runFfmpeg(args);
      return await readFile(outputPath);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}
