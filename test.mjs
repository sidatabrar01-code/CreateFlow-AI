import { models, default as worker } from "./worker.mjs";
import assert from "node:assert/strict";
const origin = "https://example.com",
  pass = "test-only-000000000";
const env = {
  REVIEW_PASSWORD: pass,
  FAL_KEY: "fake:test",
  LIMITS: {
    idFromName: (x) => x,
    get: () => ({ fetch: () => new Response(null, { status: 204 }) }),
  },
};
assert.equal((await worker.fetch(new Request(origin), env)).status, 401);
let calls = 0;
for (const model of [...models, "unsupported"]) {
  const edit = model.endsWith("/edit");
  global.fetch = async (url, opts) => {
    if (String(url) === "https://fal.media/test")
      return new Response(Buffer.from("ffd8ff", "hex"), {
        headers: { "Content-Type": "image/jpeg" },
      });
    calls++;
    assert.equal(String(url), "https://fal.run/" + model);
    assert.equal(JSON.parse(opts.body).num_images, 1);
    assert.equal(JSON.parse(opts.body).sync_mode, true);
    assert.equal(
      new Headers(opts.headers).get("authorization"),
      "Key fake:test",
    );
    return Response.json({
      images: [
        {
          url: edit
            ? "https://fal.media/test"
            : "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
        },
      ],
    });
  };
  const form = new FormData();
  form.set("model", model);
  form.set("prompt", "photo");
  form.set(
    "image",
    new Blob(
      [
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
          "base64",
        ),
      ],
      { type: "image/png" },
    ),
    "test.png",
  );
  const req = new Request(origin + (edit ? "/api/edit" : "/api/generate"), {
    method: "POST",
    headers: {
      origin,
      authorization:
        "Basic " + Buffer.from("reviewer:" + pass).toString("base64"),
    },
    body: edit ? form : JSON.stringify({ model, prompt: "photo" }),
  });
  if (!edit) req.headers.set("content-type", "application/json");
  req.headers.set(
    "content-length",
    (await req.clone().arrayBuffer()).byteLength,
  );
  const result = await worker.fetch(req, env);
  console.log(model, result.status);
  assert.equal(result.status, model === "unsupported" ? 400 : 200);
}
assert.equal(calls, 6);
async function check(mock, expected) {
  let n = 0;
  global.fetch = async () => {
    n++;
    return mock();
  };
  const body = JSON.stringify({ model: models[0], prompt: "car" });
  const r = await worker.fetch(
    new Request(origin + "/api/generate", {
      method: "POST",
      headers: {
        origin,
        authorization:
          "Basic " + Buffer.from("reviewer:" + pass).toString("base64"),
        "content-type": "application/json",
        "content-length": String(body.length),
      },
      body,
    }),
    env,
  );
  const { message } = await r.json();
  console.log(message);
  assert.match(message, expected);
  assert.equal(n, 1);
}
await check(() => Response.json({}, { status: 403 }), /denied/);
await check(() => Response.json({}, { status: 500 }), /HTTP 500/);
await check(
  () => Response.json({ images: [{ url: "https://example.com/file" }] }),
  /unrecognized/,
);
await check(() => {
  throw Error("private");
}, /Connection/);
