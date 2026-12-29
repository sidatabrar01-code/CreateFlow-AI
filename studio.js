"use strict";
const $ = (selector) => document.querySelector(selector);
const provider = $("#provider"),
  input = $("textarea"),
  thread = $("#thread"),
  file = $("[type=file]");
let db,
  chats = [],
  current = null,
  referenceURL = "",
  busy = false;
let noticeTimer;
function notice(text, temporary = false) {
  clearTimeout(noticeTimer);
  $("#notice").textContent = text;
  if (temporary) noticeTimer = setTimeout(() => notice(""), 6500);
}
input.addEventListener("input", () => notice(""));
const labels = {
  generate: "Cloudflare · FLUX",
  agent: "fal Agent",
  demo: "Local sample",
};
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("createflow-public-demo-v1", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("chats", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function store(method, value) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
      "chats",
      method === "getAll" ? "readonly" : "readwrite",
    );
    const table = transaction.objectStore("chats");
    const request = method === "getAll" ? table.getAll() : table[method](value);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}
async function persist(chat) {
  try {
    await store("put", chat);
  } catch {
    $("#storage").textContent =
      "Save failed · download your image before leaving";
  }
}
function element(tag, text, style) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (style) el.className = style;
  return el;
}
function action(label, fn) {
  const b = element("button", label);
  b.onclick = () => {
    if (!busy) fn();
  };
  return b;
}
function download(media) {
  const link = element("a", "Download");
  link.href = media.url;
  link.addEventListener("click", () => {
    if (!busy) notice("");
  });
  if (media.url.startsWith("data:"))
    link.download =
      "CreateFlow-" +
      Date.now() +
      (media.mime === "image/png"
        ? ".png"
        : media.mime === "image/webp"
          ? ".webp"
          : ".jpg");
  else {
    link.textContent = "Open original";
    link.target = "_blank";
    link.rel = "noopener";
  }
  return link;
}
function zoom(media, before) {
  const image = new Image();
  image.src = media.url;
  image.alt = "Full size result";
  $("#large").replaceChildren(image, download(media));
  if (before) {
    const stage = element("div", null, "split"),
      original = new Image();
    original.alt = "Before editing";
    original.src = before;
    image.alt = "After editing";
    stage.append(image, original);
    const slider = element("input");
    slider.type = "range";
    slider.value = 50;
    slider.setAttribute("aria-label", "Before and after split");
    slider.oninput = () =>
      stage.style.setProperty("--split", slider.value + "%");
    $("#large").replaceChildren(
      stage,
      element("div", "Before ↔ After"),
      slider,
      download(media),
    );
  }
  $("dialog").showModal();
}
$("#close").onclick = () => $("dialog").close();
function mediaOf(turn) {
  if (turn.theme !== undefined) return [{ url: draw(turn), mime: "image/png" }];
  return turn.media || [];
}
async function removeImage(turn, media) {
  if (
    !current ||
    !confirm(
      "Delete this result from this browser? Other edits retain their own reference copies.",
    )
  )
    return;
  const chat = current;
  const turns = chat.turns.flatMap((t) =>
    t !== turn
      ? [t]
      : t.media?.length > 1
        ? [{ ...t, media: t.media.filter((m) => m !== media) }]
        : [],
  );
  const next = { ...chat, turns };
  lock(true);
  try {
    if (db)
      await store(
        turns.length ? "put" : "delete",
        turns.length ? next : chat.id,
      );
    chats = chats.flatMap((c) =>
      c !== chat ? [c] : turns.length ? [next] : [],
    );
    const draft = input.value;
    show(turns.length ? next : null);
    input.value = draft;
  } catch {
    notice("Could not delete this result.");
  } finally {
    lock(false);
  }
}
async function crop(media, ratio) {
  const image = new Image();
  image.src = media.url;
  await image.decode();
  if (ratio === "1:1" && image.width === image.height) return media;
  const [w, h] = ratio.split(":").map(Number);
  const unit = Math.floor(Math.min(image.width / w, image.height / h));
  const c = element("canvas");
  c.width = w * unit;
  c.height = h * unit;
  c.getContext("2d").drawImage(
    image,
    Math.round((c.width - image.width) / 2),
    Math.round((c.height - image.height) / 2),
  );
  return { mime: "image/jpeg", url: c.toDataURL("image/jpeg", 0.96) };
}
function renderTurn(turn) {
  thread.append(element("p", turn.prompt, "user"));
  const figure = element("figure");
  figure.append(element("small", labels[turn.provider] || labels.demo));
  if (turn.edited) figure.append(element("p", "Reference edit · FLUX.2 Klein"));
  if (turn.message) figure.append(element("p", turn.message));
  for (const media of mediaOf(turn)) {
    const video = media.mime.startsWith("video/");
    const item = element(video ? "video" : "img");
    item.onerror = () =>
      item.replaceWith(
        element("p", "Media unavailable. The original URL may have expired."),
      );
    item.src = media.url;
    if (video) item.controls = true;
    else {
      item.alt = turn.prompt;
      item.tabIndex = 0;
      item.onclick = () => zoom(media);
      item.onkeydown = (e) => {
        if (e.key === "Enter") zoom(media);
      };
    }
    figure.append(item, download(media));
    if (!video) {
      figure.append(action("Full screen", () => zoom(media)));
      if (media.url.startsWith("data:image/"))
        figure.append(action("Make video", () => makeClip(media.url)));
      if (turn.before)
        figure.append(action("Compare", () => zoom(media, turn.before)));
      figure.append(action("Delete image", () => removeImage(turn, media)));
    }
    if (turn.provider === "generate" && !video)
      figure.append(
        action("Edit image", () => {
          clearReference();
          selectReference(media.url);
          input.value = "";
          input.focus();
        }),
      );
  }
  if (turn.provider === "generate") {
    figure.append(
      action("Copy prompt", async () => {
        try {
          await navigator.clipboard.writeText(turn.resolved || turn.prompt);
          notice("Prompt copied", true);
        } catch {
          input.value = turn.resolved || turn.prompt;
          input.select();
          notice("Press Ctrl+C to copy.");
        }
      }),
    );
    if (!turn.edited || turn.before)
      figure.append(
        action("Regenerate", () =>
          generate(turn.resolved || turn.prompt, turn),
        ),
      );
    if (turn.resolved !== turn.prompt) {
      const details = element("details");
      details.append(
        element("summary", "Prompt used"),
        element("p", turn.resolved),
      );
      figure.append(details);
    }
  }
  figure.append(
    action("Reuse prompt", () => {
      input.value = turn.resolved || turn.prompt;
      $("#follow input").checked = false;
      input.focus();
    }),
  );
  thread.append(figure);
}
function clearReference() {
  URL.revokeObjectURL(referenceURL);
  referenceURL = "";
  file.value = "";
  $("#reference").hidden = true;
  controls();
}
file.onchange = () => {
  const image = file.files[0];
  if (!image) return clearReference();
  if (
    image.size > 5242880 ||
    !["image/png", "image/webp", "image/jpeg"].includes(image.type)
  ) {
    clearReference();
    notice("Choose a JPEG, PNG or WebP up to 5 MB.");
    return;
  }
  URL.revokeObjectURL(referenceURL);
  referenceURL = URL.createObjectURL(image);
  selectReference(referenceURL);
};
function selectReference(url) {
  referenceURL = url;
  $("#reference img").src = referenceURL;
  $("#reference").hidden = false;
  controls();
  notice("");
}
$("#clear").onclick = clearReference;
function controls() {
  const mode = provider.value;
  $("#shape").hidden = mode !== "demo";
  $("#attach").hidden = mode === "demo";
  $("#enhance").hidden = mode !== "generate";
  $("#follow").hidden = mode !== "generate" || !current;
  $("#send").textContent = mode === "demo" ? "Preview ↑" : "Generate ↑";
  $("#hint").textContent = {
    generate:
      "Cloudflare · Non-square formats use a center crop. Follow-ups redraw from the last prompt.",
    agent: "fal Agent · Requests and reference uploads may incur charges.",
    demo: "Preview draws a landscape · Try teal or violet · No AI calls",
  }[mode];
  const editing = mode === "generate" && !!referenceURL;
  $("#ratio").hidden = mode !== "generate" || editing;
  input.placeholder = editing
    ? "What should change in this image?"
    : "Try violet mountains or a teal ocean…";
  if (editing) {
    $("#enhance").hidden = true;
    $("#follow").hidden = true;
    $("#send").textContent = "Apply edit ↑";
    $("#hint").textContent =
      "FLUX.2 Klein · Apply edit sends a reduced copy to Cloudflare.";
  }
}
function show(chat, gallery = false) {
  current = chat;
  clearReference();
  notice("");
  input.value = "";
  $("aside").classList.remove("open");
  $("#title").textContent = gallery
    ? "Gallery"
    : chat?.turns[0].prompt || "Image studio";
  $("#remove").hidden = !chat;
  $("footer").hidden = gallery;
  $("#welcome").hidden = !!chat || gallery;
  $("nav").replaceChildren();
  for (const item of chats) {
    const b = action(item.turns[0].prompt, () => show(item));
    if (item === chat) b.className = "active";
    $("nav").append(b);
  }
  thread.replaceChildren();
  if (gallery) {
    const grid = element("div", "", "grid");
    for (const item of chats) {
      for (const turn of [...item.turns].reverse()) {
        for (const media of mediaOf(turn)) {
          const b = action("Open chat", () => show(item));
          if (media.mime.startsWith("image/")) {
            const img = new Image();
            img.loading = "lazy";
            img.src = media.url;
            img.alt = turn.prompt;
            b.prepend(img);
          } else b.textContent = "▷ Open video chat";
          grid.append(b);
        }
      }
    }
    thread.append(
      grid.childElementCount
        ? grid
        : element(
            "p",
            "Your gallery is empty. Start a new chat to create an image.",
          ),
    );
  } else if (chat) {
    provider.value = chat.provider;
    for (const turn of chat.turns) renderTurn(turn);
  }
  $("#follow input").checked = !!chat;
  controls();
  $("#feed").scrollTop = gallery || !chat ? 0 : $("#feed").scrollHeight;
}
$("#gallery").onclick = () => {
  if (!busy) show(null, true);
};
$("#fresh").onclick = () => {
  if (!busy) show(null);
};
$("#menu").onclick = () => $("aside").classList.toggle("open");
$("main").addEventListener("click", (event) => {
  if (!event.target.closest("#menu")) $("aside").classList.remove("open");
});
$("#remove").onclick = async () => {
  if (busy || !current || !confirm("Delete this chat and its saved results?"))
    return;
  const selected = current;
  lock(true);
  try {
    if (db) await store("delete", selected.id);
    chats = chats.filter((c) => c !== selected);
    show(null);
  } catch {
    notice("Could not delete chat. Try again.");
  } finally {
    lock(false);
  }
};
provider.onchange = () => {
  const draft = input.value;
  show(null);
  input.value = draft;
};
function lock(value) {
  busy = value;
  $("form").classList.toggle("working", value);
  for (const el of document.querySelectorAll(
    "form button,form input,form select,textarea,#provider,#fresh,#gallery,#remove,nav button,#samples button",
  ))
    el.disabled = value;
}
async function request(mode, body) {
  throw Error("Provider requests are disabled in this demo.");
}
function previousPrompt() {
  if (!current || !$("#follow input").checked) return "";
  const last = current.turns.at(-1);
  return last.resolved || last.prompt;
}
$("#enhance").onclick = async () => {
  if (!input.value.trim()) return notice("Enter a description first.");
  lock(true);
  notice("Refining your prompt with Gemma…");
  try {
    const data = await request("generate", {
      prompt: input.value,
      previous: previousPrompt(),
      enhance: true,
    });
    input.value = data.prompt;
    $("#follow input").checked = false;
    notice(
      data.localDraft
        ? "Local draft ready. Review before generating."
        : "Gemma enhanced your prompt. Review before generating.",
      true,
    );
  } catch (e) {
    notice(e.message);
  } finally {
    lock(false);
  }
};
async function generate(prompt, repeat = false) {
  if (busy || !prompt.trim()) return;
  const mode = provider.value;
  const chat = current || {
    id: crypto.randomUUID(),
    provider: mode,
    turns: [],
  };
  const turn = { prompt, provider: mode };
  lock(true);
  notice(mode === "demo" ? "Drawing…" : "Waiting for " + labels[mode] + "…");
  try {
    if (mode === "demo") {
      turn.theme = /purple|violet|mountain/i.test(prompt)
        ? 2
        : /teal|blue|ocean/i.test(prompt)
          ? 1
          : 0;
      turn.seed = Math.floor(Math.random() * 4294967296);
      turn.shape = $("#shape").value;
    } else if (mode === "generate" && (repeat ? repeat.before : referenceURL)) {
      notice("Editing your reference with FLUX.2 Klein…");
      const image = new Image();
      image.src = repeat ? repeat.before : referenceURL;
      await image.decode();
      const scale = Math.min(1, 504 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas
        .getContext("2d")
        .drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) throw Error("Unable to prepare the reference.");
      const form = new FormData();
      form.set("image", blob, "reference.png");
      form.set("prompt", prompt);
      const data = await request("edit", form);
      turn.before = canvas.toDataURL("image/png");
      turn.edited = true;
      turn.resolved = prompt;
      turn.media = [
        { mime: data.mime, url: "data:" + data.mime + ";base64," + data.image },
      ];
    } else if (mode === "generate") {
      const data = await request(mode, {
        prompt,
        previous: repeat ? "" : previousPrompt(),
      });
      if (data.localDraft) {
        input.value = data.prompt;
        $("#follow input").checked = false;
        notice(
          "Local draft ready. Review the combined prompt and click Generate again.",
          true,
        );
        return;
      }
      if (!data.image) throw Error("No image received.");
      turn.ratio = repeat ? repeat.ratio || "1:1" : $("#ratio").value;
      turn.resolved = data.prompt || prompt;
      turn.media = [
        { mime: "image/jpeg", url: "data:image/jpeg;base64," + data.image },
      ];
      turn.media[0] = await crop(turn.media[0], turn.ratio);
    } else {
      const form = new FormData();
      form.set("prompt", prompt);
      if (file.files[0]) form.set("image", file.files[0]);
      if (chat.conversation) form.set("conversation", chat.conversation);
      const data = await request(mode, form);
      if (data.phase === "waiting_for_input")
        throw Error(
          "fal paused for a question or approval. This version cannot resume it. Check fal before submitting another request.",
        );
      if (!data.success)
        throw Error(data.message || "fal could not finish this request.");
      turn.message = data.message;
      turn.media = (data.artifacts || [])
        .flatMap((a) => a.files || [])
        .filter(
          (f) =>
            /^https:\/\//.test(f.url) && /^(image|video)\//.test(f.mime_type),
        )
        .map((f) => ({ url: f.url, mime: f.mime_type }));
      if (!turn.message && !turn.media.length)
        throw Error("No displayable result received.");
      chat.conversation = data.conversationId;
    }
    chat.turns.push(turn);
    chat.updated = Date.now();
    chats = [chat, ...chats.filter((c) => c !== chat)];
    await persist(chat);
    const draft = input.value;
    show(chat);
    if (repeat) input.value = draft;
  } catch (e) {
    notice(e.message);
  } finally {
    lock(false);
  }
}
$("form").onsubmit = (e) => {
  e.preventDefault();
  generate(input.value.trim());
};
input.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("form").requestSubmit();
  }
};
async function sample(name, title) {
  if (busy) return;
  lock(true);
  try {
    const img = new Image();
    img.src = name + ".webp";
    await img.decode();
    const canvas = element("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    canvas.getContext("2d").drawImage(img, 0, 0);
    const chat = {
      id: crypto.randomUUID(),
      provider: "demo",
      updated: Date.now(),
      turns: [
        {
          provider: "demo",
          prompt: title + " · Sample photo",
          media: [
            { mime: "image/jpeg", url: canvas.toDataURL("image/jpeg", 0.96) },
          ],
        },
      ],
    };
    chats.unshift(chat);
    await persist(chat);
    show(chat);
  } catch {
    notice("Sample unavailable. Try the landscape preview.");
  } finally {
    lock(false);
  }
}
$("#car").onclick = () => sample("car", "Neon streets");
$("#perfume").onclick = () => sample("perfume", "Studio lighting");
$("#art").onclick = () => {
  input.value =
    "A glowing moon over violet mountains, layered paper illustration at twilight";
  input.focus();
};
$("#art span").style.backgroundImage =
  "url(" + draw({ theme: 2, seed: 987654 }) + ")";
async function init() {
  lock(true);
  try {
    db = await openDatabase();
    chats = await store("getAll");
    chats.sort((a, b) => b.updated - a.updated);
  } catch {
    $("#storage").textContent =
      "Storage unavailable. Download results before leaving.";
  }
  show(null);
  lock(false);
}
init();

function makeClip(url) {
  const panel = element("dialog", null, "clip");
  panel.innerHTML = `<section>
 <header><strong>Motion studio</strong><button aria-label="Close video editor">✕</button></header>
 <canvas aria-label="Motion preview"></canvas>
 <div class="clipTools">
 <label>Movement<select><option>Zoom in</option><option>Pull back</option><option>Pan right</option><option>Pan left</option></select></label>
 <label>Duration<select><option>3 seconds</option><option selected>5 seconds</option><option>8 seconds</option></select></label>
 <label>Transition<select><option>Fade</option><option>Cut</option></select></label>
 </div>
 <label class="second">Optional second shot <input type="file" accept="image/png,image/jpeg,image/webp"></label>
 <button class="resetShot" hidden>Remove second shot</button>
 <p role="status"></p><progress max="1" value="0"></progress>
 <div class="clipTools"><button class="play">Preview</button><button class="save">Export WebM</button><a hidden>Download video ↓</a></div>
 </section>`;
  document.body.append(panel);
  const q = (s) => panel.querySelector(s),
    c = q("canvas"),
    ctx = c.getContext("2d"),
    [motion, duration, transition] = panel.querySelectorAll("select"),
    link = q("a"),
    progress = q("progress"),
    fileInput = q("input"),
    status = q("p"),
    first = new Image();
  let second,
    frame,
    rec,
    stream,
    output,
    version = 0;
  const mime =
    window.MediaRecorder &&
    ["video/webm;codecs=vp8", "video/webm"].find((m) =>
      MediaRecorder.isTypeSupported(m),
    );
  const supported = !!(mime && c.captureStream);
  function enable(active) {
    for (const el of panel.querySelectorAll(
      "select,input,.play,.save,.resetShot",
    ))
      el.disabled = !active;
    if (!supported) q(".save").disabled = true;
  }
  function release() {
    cancelAnimationFrame(frame);
    if (rec?.state === "recording") rec.stop();
    stream?.getTracks().forEach((t) => t.stop());
  }
  function reset() {
    version++;
    release();
    if (output) URL.revokeObjectURL(output);
    output = null;
    link.hidden = true;
    progress.value = 0;
    status.textContent = supported
      ? c.width + " × " + c.height + " · Silent video · Rendered on this device"
      : "Export requires WebM recording. Try Chrome or Edge.";
    paint(0.05);
  }
  function drawShot(img, t, alpha) {
    const u = (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;
    const mode = motion.selectedIndex;
    const scale =
      Math.max(c.width / img.width, c.height / img.height) *
      (1 + 0.16 * (mode === 0 ? u : mode === 1 ? 1 - u : 1));
    const w = img.width * scale,
      h = img.height * scale;
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      img,
      (c.width - w) * (mode === 2 ? u : mode === 3 ? 1 - u : 0.5),
      (c.height - h) / 2,
      w,
      h,
    );
    ctx.globalAlpha = 1;
  }
  function paint(t) {
    ctx.fillStyle = "#0b0a10";
    ctx.fillRect(0, 0, c.width, c.height);
    const fade = transition.selectedIndex === 0;
    drawShot(first, second ? t / 0.6 : t, 1);
    if (second && t >= 0.4)
      drawShot(
        second,
        (t - 0.4) / 0.6,
        fade ? Math.min(1, (t - 0.4) * 5) : Number(t >= 0.5),
      );
    if (fade) {
      ctx.globalAlpha = Math.max(0, 1 - Math.min(t, 1 - t) * 20) * 0.93;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.globalAlpha = 1;
    }
  }
  function run(save) {
    reset();
    enable(false);
    const id = version,
      ms = parseInt(duration.value) * 1000;
    function fail() {
      if (id !== version) return;
      version++;
      release();
      enable(true);
      status.textContent =
        "Export interrupted. Keep this tab visible and try again.";
    }
    if (save) {
      try {
        stream = c.captureStream(24);
        rec = new MediaRecorder(stream, {
          mimeType: mime,
          videoBitsPerSecond: 2800000,
        });
        const chunks = [];
        rec.ondataavailable = (e) => {
          if (e.data.size) chunks.push(e.data);
        };
        rec.onerror = fail;
        rec.onstop = () => {
          if (id !== version) return;
          if (chunks.reduce((n, b) => n + b.size, 0) < 512) return fail();
          output = URL.createObjectURL(
            new Blob(chunks, { type: "video/webm" }),
          );
          link.href = output;
          link.download = "CreateFlow-" + Date.now() + ".webm";
          link.hidden = false;
          enable(true);
          status.textContent = "Video ready. Download before closing.";
        };
        rec.start(250);
      } catch {
        return fail();
      }
    }
    status.textContent = save
      ? "Exporting… Keep this tab visible."
      : "Playing preview…";
    const start = performance.now();
    function tick() {
      if (document.hidden) return fail();
      const t = Math.min(1, (performance.now() - start) / ms);
      paint(t);
      progress.value = t;
      if (t < 1) frame = requestAnimationFrame(tick);
      else if (save) release();
      else {
        enable(true);
        status.textContent = "Preview complete.";
      }
    }
    tick();
  }
  q("header button").onclick = () => panel.close();
  panel.onclose = () => {
    version++;
    release();
    if (output) URL.revokeObjectURL(output);
    panel.remove();
  };
  q(".play").onclick = () => run(false);
  q(".save").onclick = () => run(true);
  for (const sel of panel.querySelectorAll("select")) sel.onchange = reset;
  q(".resetShot").onclick = () => {
    second = null;
    fileInput.value = "";
    q(".resetShot").hidden = true;
    reset();
  };
  fileInput.onchange = async () => {
    const f = fileInput.files[0];
    if (!f) return;
    const img = new Image(),
      src = URL.createObjectURL(f);
    enable(false);
    try {
      img.src = src;
      await img.decode();
      second = img;
      q(".resetShot").hidden = false;
      reset();
    } catch {
      status.textContent = "Choose a readable image.";
      fileInput.value = "";
    } finally {
      URL.revokeObjectURL(src);
      enable(true);
    }
  };
  enable(false);
  panel.showModal();
  first.src = url;
  first
    .decode()
    .then(() => {
      const scale = 720 / Math.max(first.width, first.height);
      c.width = Math.max(2, 2 * Math.round((first.width * scale) / 2));
      c.height = Math.max(2, 2 * Math.round((first.height * scale) / 2));
      reset();
      enable(true);
    })
    .catch(() => (status.textContent = "Could not open this image."));
}
