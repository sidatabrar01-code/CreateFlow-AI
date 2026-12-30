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
  generate: "fal · Image studio",
  agent: "fal Agent",
  demo: "Local sample",
};
function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("createflow-fal-v1", 1);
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
  figure.append(
    element("small", turn.model || labels[turn.provider] || labels.demo),
  );
  if (turn.edited) figure.append(element("p", "Reference edit"));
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
function sourceImage() {
  return (
    referenceURL ||
    ($("#follow input").checked ? current?.turns.at(-1)?.media?.[0]?.url : "")
  );
}
$("#follow input").onchange = controls;
function controls() {
  const mode = provider.value;
  $("#shape").hidden = mode !== "demo";
  $("#attach").hidden = mode === "demo";
  $("#enhance").hidden = mode !== "generate";
  $("#follow").hidden = mode !== "generate" || !current;
  $("#send").textContent = mode === "demo" ? "Preview ↑" : "Generate ↑";
  $("#hint").textContent = {
    generate:
      "10 AI attempts/day shared · Wait 15s between calls · Non-square outputs cropped.",
    agent: "fal Agent · Requests and reference uploads may incur charges.",
    demo: "Offline sample landscape · No AI requests",
  }[mode];
  const editing = mode === "generate" && !!sourceImage();
  $("#gen").hidden = editing || mode === "demo";
  $("#editModel").hidden = !editing;
  $("#ratio").hidden = mode !== "generate" || editing;
  input.placeholder = editing
    ? "What should change in this image?"
    : "Describe your image…";
  if (editing) {
    $("#enhance").hidden = true;
    $("#follow").hidden = !!referenceURL;
    $("#send").textContent = "Apply edit ↑";
    $("#hint").textContent =
      "Apply edit sends a reduced image to fal · 1 shared attempt · Wait 15s between calls.";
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
  $("#follow input").checked = false;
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
  const multipart = body instanceof FormData;
  const response = await fetch("/api/" + mode, {
    method: "POST",
    headers: multipart ? {} : { "Content-Type": "application/json" },
    body: multipart ? body : JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw Error(result?.message || "Server unavailable. Check the terminal.");
  return result;
}
$("#enhance").onclick = () => {
  if (!input.value.trim()) return notice("Describe an image first.");
  input.value = (
    input.value.trim() +
    " — Soft directional light, balanced framing and finely textured surfaces."
  ).slice(0, 1200);
  notice("Local suggestion added. Review before generating.", true);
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
  if (mode === "generate")
    turn.model = repeat
      ? repeat.model
      : sourceImage()
        ? $("#editModel").value
        : $("#gen").value;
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
    } else if (
      mode === "generate" &&
      (repeat ? repeat.before : sourceImage())
    ) {
      notice("Editing with fal…");
      const image = new Image();
      image.src = repeat ? repeat.before : sourceImage();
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
      form.set("model", turn.model);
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
        model: turn.model,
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
        { mime: data.mime, url: "data:" + data.mime + ";base64," + data.image },
      ];
      turn.media[0] = await crop(turn.media[0], turn.ratio);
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
  provider.value = "demo";
  show(null);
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
