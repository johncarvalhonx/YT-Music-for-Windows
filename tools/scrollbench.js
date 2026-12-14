// scrolls the page 150 frames (down and back) and measures the interval between frames
new Promise((resolve) => {
  const el = document.scrollingElement;
  const start = el.scrollTop;
  const times = [];
  let i = 0, last = performance.now();
  function step(now) {
    times.push(now - last); last = now;
    const N = window.__frames || 150, half = N / 2;
    el.scrollTop = start + ((i % 150) < 75 ? (i % 150) * 14 : (150 - (i % 150)) * 14);
    if (++i < N) requestAnimationFrame(step);
    else {
      el.scrollTop = start;
      const t = times.slice(2), avg = t.reduce((a, b) => a + b, 0) / t.length;
      const slow = t.filter((x) => x > 25).length, worst = Math.max(...t);
      resolve(`FPS medio ${(1000 / avg).toFixed(1)} | quadros lentos (>25ms) ${slow}/${t.length} | pior ${worst.toFixed(0)}ms`);
    }
  }
  requestAnimationFrame((n) => { last = n; requestAnimationFrame(step); });
})
