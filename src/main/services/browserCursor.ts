export interface CursorUpdate {
  action: 'center' | 'move' | 'click' | 'press' | 'release' | 'show' | 'hide' | 'remove'
  x?: number
  y?: number
  /** Also frame the page in a blue glow, for the browser view. Computer use leaves it off. */
  glow?: boolean
  /** Remove the overlay when Chrome puts the document in its back/forward cache. */
  removeOnPageHide?: boolean
}

// Runs in an isolated world inside the browser, above page content.
// A renderer overlay would sit behind WebContentsView and would not be visible.
// Computer use runs the same script in a transparent window of its own above the desktop.
export function agentCursorScript(update: CursorUpdate): string {
  return `(() => {
    const update = ${JSON.stringify(update)};
    const key = '__galaxyAgentCursor';
    const size = 30;
    const hotspot = 4.21875;
    if (update.action === 'hide') {
      globalThis[key]?.hide();
      return 0;
    }
    if (update.action === 'remove') {
      globalThis[key]?.remove();
      return 0;
    }
    if (!globalThis[key] || !globalThis[key].host.isConnected) {
      globalThis[key]?.remove();
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('inert', '');
      for (const [name, value] of Object.entries({
        all: 'initial', position: 'fixed', inset: '0', width: '100%', height: '100%',
        margin: '0', padding: '0', border: '0', background: 'transparent',
        overflow: 'visible', 'pointer-events': 'none', 'z-index': '2147483647'
      })) host.style.setProperty(name, value, 'important');
      const shadow = host.attachShadow({ mode: 'closed' });
      const node = (styles) => {
        const el = document.createElement('div');
        Object.assign(el.style, { position: 'absolute', pointerEvents: 'none', ...styles });
        shadow.append(el);
        return el;
      };
      // The same glow full control puts along a display's edges: four gradients, a thin ring and a slow pulse.
      const glow = node({ inset: '0', opacity: '0', transition: 'opacity 260ms ease', zIndex: '1' });
      const pulse = document.createElement('div');
      Object.assign(pulse.style, { position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none' });
      for (const side of ['top', 'bottom', 'left', 'right']) {
        const edge = document.createElement('div');
        const across = side === 'top' || side === 'bottom';
        const toward = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }[side];
        Object.assign(edge.style, { position: 'absolute', [side]: '0', [across ? 'height' : 'width']: '44px', ...(across ? { left: '0', right: '0' } : { top: '0', bottom: '0' }), background: 'linear-gradient(to ' + toward + ', rgba(37,139,255,.55), rgba(37,139,255,.33) 18%, rgba(37,139,255,.16) 38%, rgba(37,139,255,.06) 62%, rgba(37,139,255,0))' });
        pulse.append(edge);
      }
      glow.append(pulse);
      const pulseAnimation = matchMedia('(prefers-reduced-motion: reduce)').matches ? null : pulse.animate([{ opacity: 1 }, { opacity: .65 }, { opacity: 1 }], { duration: 2400, iterations: Infinity, easing: 'ease-in-out' });
      const cursor = node({ left: '0', top: '0', width: size + 'px', height: size + 'px', opacity: '0', transition: 'opacity 180ms ease', willChange: 'transform', zIndex: '2' });
      const glyph = document.createElement('div');
      Object.assign(glyph.style, { width: size + 'px', height: size + 'px', transformOrigin: hotspot + 'px ' + hotspot + 'px', pointerEvents: 'none' });
      cursor.append(glyph);
      const svgNode = (tag, attrs) => {
        const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
        return el;
      };
      const svg = svgNode('svg', { width: String(size), height: String(size), viewBox: '0 0 32 32', fill: 'none' });
      svg.style.overflow = 'visible';
      const defs = svgNode('defs', {});
      const filter = svgNode('filter', { id: 'blue-glow', x: '-80%', y: '-80%', width: '260%', height: '260%' });
      filter.append(svgNode('feGaussianBlur', { stdDeviation: '2.2' }));
      defs.append(filter);
      svg.append(defs);
      const d = 'M6.8 4.5 C5.2 3.9 4.1 5.1 4.7 6.8 L10.6 22 C11.1 23.3 12.5 23.2 13 21.9 L15.1 16.6 C15.4 15.9 15.9 15.4 16.6 15.1 L21.9 13 C23.2 12.5 23.3 11.1 22 10.6 Z';
      svg.append(svgNode('path', { d, fill: 'none', stroke: '#258BFF', 'stroke-opacity': '.3', 'stroke-width': '4.2', 'stroke-linejoin': 'round', filter: 'url(#blue-glow)' }));
      svg.append(svgNode('path', { d, fill: '#050505', stroke: '#FFFFFF', 'stroke-width': '1.6', 'stroke-linejoin': 'round' }));
      glyph.append(svg);
      document.documentElement.append(host);
      // The top layer keeps the cursor above site dialogs without taking focus.
      try { host.setAttribute('popover', 'manual'); host.showPopover(); } catch { host.removeAttribute('popover'); }
      let position = { x: innerWidth / 2, y: innerHeight / 2 };
      let waitingAtCenter = true;
      let motion = null;
      let press = null;
      const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
      const transform = (point) => 'translate3d(' + (point.x - hotspot) + 'px,' + (point.y - hotspot) + 'px,0)';
      cursor.style.transform = transform(position);
      const resize = () => {
        if (!waitingAtCenter || !host.isConnected) return;
        position = { x: innerWidth / 2, y: innerHeight / 2 };
        cursor.style.transform = transform(position);
      };
      const remove = () => {
        motion?.cancel();
        press?.cancel();
        pulseAnimation?.cancel();
        removeEventListener('resize', resize);
        removeEventListener('pagehide', remove);
        host.remove();
        delete globalThis[key];
      };
      addEventListener('resize', resize);
      if (update.removeOnPageHide) addEventListener('pagehide', remove, { once: true });
      globalThis[key] = {
        host,
        remove,
        hide() { cursor.style.opacity = '0'; glow.style.opacity = '0'; },
        glow(on) { glow.style.opacity = on ? '1' : '0'; },
        center() { return this.move(innerWidth / 2, innerHeight / 2, false, true); },
        move(x, y, animate = true, keepCentered = false) {
          waitingAtCenter = keepCentered;
          let from = position;
          if (motion && motion.playState === 'running') {
            const matrix = new DOMMatrixReadOnly(getComputedStyle(cursor).transform);
            from = { x: matrix.m41 + hotspot, y: matrix.m42 + hotspot };
          }
          motion?.cancel();
          position = { x, y };
          cursor.style.opacity = '1';
          cursor.style.transform = transform(position);
          const distance = Math.hypot(x - from.x, y - from.y);
          const duration = !animate || reduced() || distance < 2 ? 0 : Math.min(420, (160 + distance * 0.22) * (0.9 + Math.random() * 0.3));
          if (duration) {
            // Each move bows a different way and by a different amount, like a hand would.
            const bow = Math.min(120, distance * (0.06 + Math.random() * 0.14)) * (Math.random() < 0.5 ? -1 : 1);
            const control = { x: (from.x + x) / 2 - ((y - from.y) / distance) * bow, y: (from.y + y) / 2 + ((x - from.x) / distance) * bow };
            const frames = Array.from({ length: 17 }, (_, index) => {
              const t = index / 16;
              return { transform: transform({
                x: (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * control.x + t * t * x,
                y: (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * control.y + t * t * y
              }) };
            });
            motion = cursor.animate(frames, { duration, easing: 'cubic-bezier(.22,1,.36,1)' });
          }
          return duration;
        },
        click(x, y) {
          this.move(x, y, false);
          press?.cancel();
          if (!reduced()) press = glyph.animate([{ transform: 'scale(1)' }, { transform: 'scale(.78)', offset: .35 }, { transform: 'scale(1)' }], { duration: 240, easing: 'cubic-bezier(.2,.8,.2,1)' });
        },
        press(x, y) {
          this.move(x, y, false);
          press?.cancel();
          if (!reduced()) press = glyph.animate([{ transform: 'scale(1)' }, { transform: 'scale(.78)' }], { duration: 110, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
        },
        release() {
          press?.cancel();
          if (!reduced()) press = glyph.animate([{ transform: 'scale(.78)' }, { transform: 'scale(1)' }], { duration: 140, easing: 'cubic-bezier(.2,.8,.2,1)' });
        }
      };
    }
    const api = globalThis[key];
    if (update.glow) api.glow(true);
    if (update.action === 'center') return api.center();
    if (update.action === 'click') { api.click(update.x, update.y); return 0; }
    if (update.action === 'press') { api.press(update.x, update.y); return 0; }
    if (update.action === 'release') { api.release(); return 0; }
    return api.move(update.x, update.y, update.action === 'move');
  })()`
}
