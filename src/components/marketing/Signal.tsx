import { useTheme } from 'next-themes';
import { useEffect, useRef } from 'react';

// Draw a folded ribbon with a fixed number of strands, independent of screen density.
function drawSignal(ctx: CanvasRenderingContext2D, time: number, dark: boolean) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  const spectrum = ctx.createLinearGradient(0, 0, width, 0);
  spectrum.addColorStop(0, dark ? '#4363ff00' : '#0068ed00');
  spectrum.addColorStop(0.18, dark ? '#52ddff' : '#008edb');
  spectrum.addColorStop(0.39, dark ? '#536eff' : '#2952ef');
  spectrum.addColorStop(0.62, dark ? '#ad71ff' : '#8130e8');
  spectrum.addColorStop(0.83, dark ? '#ff89ce' : '#d42b92');
  spectrum.addColorStop(1, dark ? '#ffaed000' : '#ea479a00');
  ctx.strokeStyle = spectrum;
  // Additive blending makes overlapping strands glow on navy but washes them out on white.
  ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
  ctx.lineWidth = Math.max(1, height / 245);
  const phase = Math.sin(time * 0.8);
  for (let i = 0; i < 64; i++) {
    const strand = i / 63;
    ctx.globalAlpha = i % 12 === 0 ? 0.8 : 0.24;
    ctx.beginPath();
    for (let j = 0; j <= 150; j++) {
      const x = j / 150;
      const envelope = Math.sin(x * Math.PI);
      const wave = Math.sin(x * 11 - 0.8 + strand * 3.4 + phase * 0.7);
      const fold = Math.cos(x * 17 + time * 0.85 - strand * 2.4);
      const y = 0.5 + envelope * (0.31 * wave + 0.095 * fold + 0.13 * (strand - 0.5));
      ctx.lineTo(x * width, y * height);
    }
    ctx.stroke();
  }
}

export function Signal({ playing }: { playing: boolean }) {
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === 'dark';
  const canvas = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);

  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext('2d');
    if (!node || !ctx) return;
    const compact = window.matchMedia('(max-width: 768px)');
    const resize = new ResizeObserver(() => {
      const scale = Math.min(window.devicePixelRatio, compact.matches ? 1.5 : 2);
      node.width = Math.round(node.clientWidth * scale);
      node.height = Math.round(node.clientHeight * scale);
      drawSignal(ctx, elapsed.current, dark);
    });
    resize.observe(node);
    let frame = 0;
    let last = performance.now();
    function visibility() {
      if (document.hidden) cancelAnimationFrame(frame);
      else if (playing) {
        last = performance.now();
        frame = requestAnimationFrame(animate);
      }
    }
    const animate = (now: number) => {
      if (now - last >= 1000 / (compact.matches ? 20 : 30) - 1) {
        elapsed.current += Math.min(now - last, 80) / 1000;
        drawSignal(ctx, elapsed.current, dark);
        last = now;
      }
      frame = requestAnimationFrame(animate);
    };
    visibility();
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [playing, dark]);

  return <canvas ref={canvas} className="signal" aria-hidden="true" />;
}
