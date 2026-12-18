import { useEffect, useRef } from 'react';

// Draw a folded ribbon with a fixed number of strands, independent of screen density.
function drawSignal(ctx: CanvasRenderingContext2D, time: number) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  const spectrum = ctx.createLinearGradient(0, 0, width, 0);
  spectrum.addColorStop(0, '#4363ff00');
  spectrum.addColorStop(0.18, '#52ddff');
  spectrum.addColorStop(0.39, '#536eff');
  spectrum.addColorStop(0.62, '#ad71ff');
  spectrum.addColorStop(0.83, '#ff89ce');
  spectrum.addColorStop(1, '#ffaed000');
  ctx.strokeStyle = spectrum;
  ctx.globalCompositeOperation = 'lighter';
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
  const canvas = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);

  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext('2d');
    if (!node || !ctx) return;
    const resize = new ResizeObserver(() => {
      const scale = Math.min(window.devicePixelRatio, 2);
      node.width = Math.round(node.clientWidth * scale);
      node.height = Math.round(node.clientHeight * scale);
      drawSignal(ctx, elapsed.current);
    });
    resize.observe(node);
    let frame = 0;
    let last = performance.now();
    if (playing) {
      const animate = (now: number) => {
        if (now - last >= 1000 / 30) {
          elapsed.current += Math.min(now - last, 80) / 1000;
          drawSignal(ctx, elapsed.current);
          last = now;
        }
        frame = requestAnimationFrame(animate);
      };
      frame = requestAnimationFrame(animate);
    }
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [playing]);

  return <canvas ref={canvas} className="signal" aria-hidden="true" />;
}
