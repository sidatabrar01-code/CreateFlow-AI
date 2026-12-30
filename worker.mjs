const reply = (message, status) =>
  Response.json(
    { message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
export class DailyLimit {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS usage (id INTEGER PRIMARY KEY, day TEXT, count INTEGER, last INTEGER)",
    );
  }
  async fetch() {
    const now = Date.now(),
      day = new Date(now).toISOString().slice(0, 10);
    const row = this.sql.exec("SELECT * FROM usage WHERE id=1").toArray()[0];
    const count = row?.day === day ? row.count : 0;
    if (count >= 10)
      return reply(
        "Today's public limit has been reached. Return after midnight UTC.",
        429,
      );
    if (row && now - row.last < 15000)
      return reply("The studio is busy. Try again in 15 seconds.", 429);
    this.sql.exec(
      "INSERT OR REPLACE INTO usage VALUES(1,?,?,?)",
      day,
      count + 1,
      now,
    );
    return new Response(null, { status: 204 });
  }
}
import { createFalClient } from "@fal-ai/client";
import { timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
export const models = [
  "fal-ai/flux/schnell",
  "fal-ai/flux/dev",
  "google/nano-banana-2.1",
  "openai/gpt-image-2",
  "google/nano-banana-2.1/edit",
  "openai/gpt-image-2/edit",
];
export default {
  async fetch(req, env) {
    const pass = env.REVIEW_PASSWORD;
    if (!pass || pass.length < 16)
      return reply("Review access is not configured.", 503);
    const expected = Buffer.from(
        "Basic " + Buffer.from("reviewer:" + pass).toString("base64"),
      ),
      received = Buffer.from(req.headers.get("authorization") || "");
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    )
      return new Response("Sign in to CreateFlow", {
        status: 401,
        headers: {
          "WWW-Authenticate": 'Basic realm="CreateFlow", charset="UTF-8"',
          "Cache-Control": "no-store",
        },
      });
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) {
      const response = await env.ASSETS.fetch(
        new Request(req.url, { method: "GET" }),
      );
      const out = new Response(response.body, response);
      out.headers.set("Cache-Control", "private, no-store");
      out.headers.set(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' blob: data:; media-src blob: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      );
      return out;
    }
    const edit = url.pathname === "/api/edit";
    if (!edit && url.pathname !== "/api/generate")
      return reply("Unknown operation.", 404);
    if (req.method !== "POST" || req.headers.get("origin") !== url.origin)
      return reply("Open the studio to generate.", 403);
    if (!env.FAL_KEY) return reply("Server key is missing.", 503);
    const size = Number(req.headers.get("content-length"));
    if (
      !size ||
      size > (edit ? 1600000 : 8192) ||
      req.headers.get("content-type")?.split(";")[0] !==
        (edit ? "multipart/form-data" : "application/json")
    )
      return reply("Invalid payload.", 400);
    const body = await (edit ? req.formData() : req.json()).catch(() => null);
    const field = (k) => (edit ? body?.get(k) : body?.[k]);
    const model = field("model"),
      raw = field("prompt");
    if (
      !(edit ? models.slice(4) : models.slice(0, 4)).includes(model) ||
      typeof raw !== "string" ||
      !raw.trim() ||
      raw.length > 1200
    )
      return reply("Choose a supported model and describe your image.", 400);
    const input = { prompt: raw.trim(), num_images: 1, sync_mode: true };
    if (model.startsWith("openai/")) input.quality = "low";
    if (model.startsWith("fal-ai/")) input.image_size = "square_hd";
    if (edit) {
      const file = field("image");
      if (!file || file.type !== "image/png" || file.size < 33)
        return reply("Select an image.", 400);
      const png = Buffer.from(await file.arrayBuffer());
      if (
        png.toString("hex", 0, 8) !== "89504e470d0a1a0a" ||
        png.readUInt32BE(16) > 504 ||
        png.readUInt32BE(20) > 504
      )
        return reply("Invalid PNG.", 400);
      input.image_urls = ["data:image/png;base64," + png.toString("base64")];
    }
    const key = env.FAL_KEY.trim();
    if (!/^[^:\s]+:[^:\s]+$/.test(key) || key.startsWith("FAL_KEY="))
      return reply(
        "Server key format invalid. Store only the fal key value.",
        503,
      );
    let stage = "quota",
      status = 0;
    try {
      const check = await env.LIMITS.get(env.LIMITS.idFromName("review")).fetch(
        "https://quota/check",
      );
      if (!check.ok) return check;
      stage = "client";
      let sent = false;
      const client = createFalClient({
        credentials: key,
        retry: { retryableStatusCodes: [] },
        fetch: async (u, o) => {
          if (
            sent ||
            new URL(u).origin !== "https://fal.run" ||
            new URL(u).pathname !== "/" + model
          )
            return new Response("Blocked", { status: 400 });
          sent = true;
          stage = "connection";
          const response = await fetch(u, { ...o, redirect: "manual" });
          status = response.status;
          stage = "response";
          return response;
        },
      });
      const { data } = await client.run(model, { input });
      stage = "output";
      const url = data?.images?.[0]?.url;
      if (typeof url !== "string")
        return reply(
          "fal returned no image. Check the prompt and request history.",
          502,
        );
      let image, mime;
      if (url.startsWith("data:")) {
        const header = /^data:image\/(png|webp|jpeg|jpg);base64,/i.exec(url);
        if (!header)
          return reply("Unsupported inline image format from fal.", 502);
        image = url.slice(header[0].length);
      } else {
        stage = "media";
        let address = new URL(url);
        for (let i = 0; i < 4; i++) {
          if (
            address.protocol !== "https:" ||
            address.username ||
            address.password ||
            address.port ||
            !(
              address.hostname === "fal.media" ||
              address.hostname.endsWith(".fal.media")
            )
          )
            return reply(
              "fal returned an unrecognized image host. No new generation was requested.",
              502,
            );
          const img = await fetch(address, { redirect: "manual" });
          if (
            [301, 302, 303, 307, 308].includes(img.status) &&
            img.headers.has("location")
          ) {
            address = new URL(img.headers.get("location"), address);
            continue;
          }
          if (!img.ok)
            return reply(
              "fal returned a result but the image download failed (HTTP " +
                img.status +
                ").",
              502,
            );
          image = Buffer.from(await img.arrayBuffer()).toString("base64");
          break;
        }
      }
      if (!image)
        return reply(
          "Image missing after download. Check fal history before retrying.",
          502,
        );
      const sig = Buffer.from(image.slice(0, 24), "base64");
      mime =
        sig.toString("hex", 0, 3) === "ffd8ff"
          ? "image/jpeg"
          : sig.toString("hex", 0, 8) === "89504e470d0a1a0a"
            ? "image/png"
            : sig.toString("ascii", 0, 4) === "RIFF" &&
                sig.toString("ascii", 8, 12) === "WEBP"
              ? "image/webp"
              : null;
      if (!mime)
        return reply(
          "fal returned an unreadable image. Check request history before retrying.",
          502,
        );
      return Response.json(
        { prompt: input.prompt, image, mime },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch {
      const reason = {
        401: "fal rejected the server key.",
        402: "Insufficient fal credit.",
        403: "fal denied model access. Check key permissions and credit.",
        422: "fal rejected the input.",
        429: "fal rate limit reached.",
      }[status];
      const detail = {
        quota: "Usage counter unavailable. No fal call made.",
        client: "Client setup failed before contacting fal.",
        connection:
          "Connection to fal failed. Check request history before retrying.",
        response:
          "fal response error (HTTP " +
          status +
          "). Check request history before retrying.",
        output: "Could not decode the fal image.",
        media:
          "fal returned a result but the download failed. Check history before retrying.",
      }[stage];
      return reply(reason || detail, 502);
    }
  },
};
