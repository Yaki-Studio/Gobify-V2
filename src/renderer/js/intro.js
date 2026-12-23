const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789//';

function scrambleText(el, target, duration = 750) {
  const start = performance.now();
  const frame = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const revealed = Math.floor(progress * target.length);
    let out = '';
    for (let i = 0; i < target.length; i++) {
      if (target[i] === ' ') out += ' ';
      else if (i < revealed) out += target[i];
      else out += SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
    }
    el.textContent = out;
    if (progress < 1) requestAnimationFrame(frame);
    else el.textContent = target;
  };
  requestAnimationFrame(frame);
}

export function setIntroStatus(label) {
  const el = document.getElementById('intro-status-label');
  if (el && label) el.textContent = label;
}

export function playIntro() {
  return new Promise((resolve) => {
    const overlay = document.getElementById('intro-overlay');
    const canvas = document.getElementById('intro-canvas');
    const subtitleEl = document.getElementById('intro-subtitle');

    if (!overlay || !canvas) {
      resolve();
      return;
    }

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      overlay.remove();
      resolve();
      return;
    }

    let phase = 'calibrate';
    let finished = false;
    let raf = 0;
    const timers = [];

    const cleanup = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onSkip);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      overlay.remove();
      resolve();
    };

    const onSkip = () => cleanup();
    overlay.addEventListener('click', onSkip);
    window.addEventListener('keydown', onSkip);

    const ctx = canvas.getContext('2d');
    let w = 0;
    let h = 0;
    let mx = 0.5;
    let my = 0.5;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const onMove = (e) => {
      mx = e.clientX / Math.max(1, w);
      my = e.clientY / Math.max(1, h);
    };
    window.addEventListener('pointermove', onMove, { passive: true });

    const accentColor = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e50914';
    const start = performance.now();
    const draw = (now) => {
      const t = (now - start) / 1000;
      ctx.clearRect(0, 0, w, h);

      const gap = 46;
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      for (let x = (w % gap) / 2; x < w; x += gap) {
        for (let y = (h % gap) / 2; y < h; y += gap) {
          const dist = Math.hypot(x - mx * w, y - my * h);
          const r = dist < 160 ? 1.6 : 0.85;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const ampScale = phase === 'calibrate' ? 1 : phase === 'forge' ? 0.28 : 0.05;
      const cy = h * 0.5;

      for (let layer = 0; layer < 2; layer++) {
        ctx.beginPath();
        ctx.strokeStyle =
          layer === 0 ? 'rgba(245, 245, 247, 0.72)' : accentColor;
        ctx.globalAlpha = layer === 0 ? 1 : 0.72;
        ctx.lineWidth = layer === 0 ? 1.8 : 1.1;

        for (let x = 0; x <= w; x += 5) {
          const norm = x / w;
          const envelope = Math.sin(norm * Math.PI);
          const freq = layer === 0 ? 14 : 22;
          const speed = layer === 0 ? 6.5 : -4.8;
          const y =
            cy +
            Math.sin(norm * freq + t * speed) * (h * 0.09 * ampScale * envelope) +
            Math.cos(norm * 31 - t * 9) * (h * 0.025 * ampScale * envelope);

          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    requestAnimationFrame(() => {
      overlay.classList.add('is-ready', 'is-calibrate');
    });

    timers.push(
      setTimeout(() => {
        phase = 'forge';
        overlay.classList.remove('is-calibrate');
        overlay.classList.add('is-forge');
        if (subtitleEl) scrambleText(subtitleEl, 'YAKI STUDIO', 750);
      }, 850)
    );

    timers.push(
      setTimeout(() => {
        phase = 'aperture';
        overlay.classList.remove('is-forge');
        overlay.classList.add('is-aperture');
      }, 2400)
    );

    // Guaranteed cleanup even if CSS transitions are interrupted
    timers.push(setTimeout(cleanup, 3250));
  });
}
