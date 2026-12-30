import type { FastifyReply } from "fastify";

/** iPhones only play a video whose server answers requests for part of the file. */
export function sendVideo(reply: FastifyReply, file: Buffer, range: string | undefined, cache: "public" | "private" = "public", type = "video/mp4") {
  reply.type(type).header("accept-ranges", "bytes").header("cache-control", `${cache}, max-age=3600`).header("x-content-type-options", "nosniff");
  const match = /^bytes=(\d*)-(\d*)$/.exec(range?.trim() ?? "");
  if (!match || (!match[1] && !match[2])) return reply.send(file);

  // "bytes=-500" means the last 500 bytes.
  const start = match[1] ? Number(match[1]) : Math.max(0, file.length - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), file.length - 1) : file.length - 1;
  if (start > end) return reply.code(416).header("content-range", `bytes */${file.length}`).send();
  return reply.code(206).header("content-range", `bytes ${start}-${end}/${file.length}`).send(file.subarray(start, end + 1));
}
