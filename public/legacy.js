function draw({ theme, seed, shape }) {
  const c = document.createElement("canvas"),
    g = c.getContext("2d");
  c.width = shape === "Portrait" ? 720 : 1080;
  c.height = shape === "Landscape" ? 675 : 1080;
  const w = c.width,
    h = c.height;
  const [top, bottom, light, ink] = [
    ["#50215f", "#ff865a", "#ffebaf", "#200f3a"],
    ["#092850", "#4be5d0", "#c3ffea", "#031730"],
    ["#261454", "#bf89ff", "#ffccf8", "#140d38"],
  ][theme];
  const sky = g.createLinearGradient(0, 0, 0, h * 0.8);
  sky.addColorStop(0, top);
  sky.addColorStop(1, bottom);
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  g.fillStyle = light;
  for (let j = 0; j < 190; j++) {
    const r = rand() * 2.5;
    g.fillRect(rand() * w, rand() * h * 0.55, r, r);
  }
  g.shadowColor = light;
  g.shadowBlur = 48;
  g.beginPath();
  g.arc(
    w * (0.32 + rand() * 0.36),
    h * 0.38,
    Math.min(w, h) * 0.193,
    0,
    Math.PI * 2,
  );
  g.fill();
  g.shadowBlur = 0;
  for (let j = 0; j < 7; j++) {
    const phase = rand() * 6;
    g.beginPath();
    g.moveTo(0, h);
    for (let x = 0; x <= w; x += 2) {
      const t = x / w;
      const wave =
        Math.sin(t * 6 + phase) * 0.09 + Math.sin(t * 15 + phase) * 0.024;
      g.lineTo(
        x,
        h *
          (0.49 +
            j * 0.071 +
            wave +
            (theme === 2
              ? Math.sin(t * 43 + phase) * 0.02 + rand() * 0.012
              : 0)),
      );
    }
    g.lineTo(w, h);
    g.fillStyle = ink;
    g.globalAlpha = 0.17 + j * 0.125;
    g.fill();
  }
  return c.toDataURL("image/png");
}
