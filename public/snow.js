export function startSnow(canvas) {
  const ctx = canvas.getContext("2d");
  let flakes = [];
  let running = true;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  function resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = reduced ? 16 : Math.round(Math.min(90, Math.max(28, (w * h) / 18000)));
    flakes = Array.from({ length: count }, () => make(w, h, true));
  }

  function make(w, h, anywhere) {
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -8,
      r: 0.6 + Math.random() * 1.8,
      s: 12 + Math.random() * 22,
      drift: -8 + Math.random() * 16,
      a: 0.18 + Math.random() * 0.45,
    };
  }

  let last = performance.now();
  function frame(now) {
    if (!running) return;
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#F4F7FF";
    for (const flake of flakes) {
      flake.y += flake.s * dt;
      flake.x += flake.drift * dt;
      if (flake.y > h + 6) Object.assign(flake, make(w, h, false));
      if (flake.x < -6) flake.x = w + 4;
      if (flake.x > w + 6) flake.x = -4;
      ctx.globalAlpha = flake.a;
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }

  resize();
  addEventListener("resize", resize);
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(resize).observe(canvas);
  requestAnimationFrame(frame);
  return () => {
    running = false;
  };
}
