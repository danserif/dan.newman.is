/**
 * AsciiPortrait — vanilla JS, no dependencies.
 *
 * Usage:
 *   <div id="ascii-portraits" style="width:100%;max-width:640px;"></div>
 *   <script src="ascii-portraits.js"></script>
 *   <script>
 *     const portrait = new AsciiPortrait(document.getElementById('ascii-portraits'), {
 *       src: '/images/dan-newman.jpg',
 *       mode: 'dark' // 'dark' | 'light' | 'lime' | 'blue'
 *     });
 *     // when your site's theme changes:
 *     portrait.setMode(newTheme);
 *   </script>
 */
(function () {
  const MODE_COLORS = {
    dark: { fg: '#f2f2ef', hover: '#aaff00' },
    light: { fg: '#000000', hover: '#0044ff' },
    lime: { fg: '#000000', hover: '#000000' },
    blue: { fg: '#f2f2ef', hover: '#f2f2ef' }
  };
  const DEFAULT_RAMP =
    " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
  const GLYPH_POOL =
    '@#%*+=-:.,;\'"^~<>[]{}()/\\|abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789░▒▓█■▪▫'.split('');

  class AsciiPortrait {
    constructor(container, options = {}) {
      this.container = container;
      this.options = Object.assign(
        {
          src: '',
          mode: 'dark',
          density: 180, // grid columns (overridden by densityBreakpoints when set)
          // Matches site layout breakpoints: ≤1080 / 1081 / 1641 / 2661
          densityBreakpoints: [
            { minWidth: 2661, density: 520 },
            { minWidth: 1641, density: 440 },
            { minWidth: 1081, density: 360 },
            { minWidth: 0, density: 260 }
          ],
          characters: '', // custom ramp string; falls back to DEFAULT_RAMP
          invert: false, // reverse character ramp (dense glyphs on dark areas)
          contrast: 0, // 0–100: local contrast / edge punch (0 = none)
          shadows: 0, // 0–100: recover detail buried in dark areas (0 = none)
          lift: 0, // 0–100: cap the darkest tone so the heaviest glyphs are skipped (0 = off)
          blankBg: 0, // 0–100: blank areas darker than this that touch the image edge (0 = off)
          feather: 0, // 0–100: dissolve dark areas into the blanked background (0 = hard edge)
          modes: null, // per-mode overrides, e.g. { light: { invert: true, contrast: 45, shadows: 80, lift: 25, blankBg: 3, feather: 25 } }
          hoverCells: 2, // base hover reach, in grid cells
          introDuration: 1400, // ms for random glyph reveal on first load
          idleBurstsPerSecond: 0.35, // ambient clustered glyph flickers
          idleCells: 1, // cluster radius (smaller than hover)
          idleSettleMin: 4,
          idleSettleMax: 12,
          matrix: false, // cascading glyph rain through the ASCII
          matrixColor: '' // optional rain colour (falls back to hover)
        },
        options
      );
      this.mouse = { x: -9999, y: -9999 };
      this._introDone = false;
      this._running = false;
      this._visible = true;
      this._pageVisible = typeof document === 'undefined' ? true : !document.hidden;
      this._hovering = false;
      this._dirty = true;
      this._lastW = 0;
      this._lastH = 0;
      this._baseHoverCells = this.options.hoverCells;
      this._syncDensityFromViewport();
      this._buildDom();
      this._bindLifecycle();
      this._loadImage();
      this._onResize = () => this._scheduleRebuild();
      window.addEventListener('resize', this._onResize);
      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(() => this._scheduleRebuild());
        this._ro.observe(this.container);
      }
    }

    get ramp() {
      const r = this.options.characters;
      const base = r && r.length >= 2 ? r : DEFAULT_RAMP;
      return this.tone.invert ? Array.from(base).reverse().join('') : base;
    }
    // Invert, contrast, shadows, lift, blankBg + feather for the active mode (per-mode overrides win).
    get tone() {
      const o = this.options;
      const m = (o.modes && o.modes[this.activeMode]) || {};
      const contrast = Number(m.contrast != null ? m.contrast : o.contrast) || 0;
      const shadows = Number(m.shadows != null ? m.shadows : o.shadows) || 0;
      const lift = Number(m.lift != null ? m.lift : o.lift) || 0;
      const blankBg = Number(m.blankBg != null ? m.blankBg : o.blankBg) || 0;
      const feather = Number(m.feather != null ? m.feather : o.feather) || 0;
      return {
        invert: !!(m.invert != null ? m.invert : o.invert),
        contrast: Math.max(0, Math.min(100, contrast)),
        shadows: Math.max(0, Math.min(100, shadows)),
        lift: Math.max(0, Math.min(100, lift)),
        blankBg: Math.max(0, Math.min(100, blankBg)),
        feather: Math.max(0, Math.min(100, feather))
      };
    }
    get gridCols() {
      return this.options.density || 180;
    }
    get activeMode() {
      return MODE_COLORS[this.options.mode] ? this.options.mode : 'dark';
    }

    // Public API ------------------------------------------------------
    setMode(mode) {
      if (mode === this.options.mode) return;
      this.options.mode = mode;
      // Replay the page-load reveal so every switch animates the same way.
      this._introDone = false;
      this._pendingRampTransition = null;
      this._lastW = 0; // force a rebuild at the same size
      this._buildGrid();
      this._dirty = true;
      this._wake();
    }
    setDensity(density) {
      this.options.density = density;
      this.options.densityBreakpoints = null; // lock to manual density
      this._buildGrid();
      this._wake();
    }
    setCharacters(chars) {
      if (chars === this.options.characters) return;
      this.options.characters = chars;
      this._remap();
      this._wake();
    }
    // Re-map the image to glyphs, scrambling from the current ones.
    _remap() {
      // Keep current glyphs for a short settle scramble into the new ramp.
      const prevDisplay = this.display;
      this._pendingRampTransition =
        this._introDone &&
        prevDisplay &&
        prevDisplay.length &&
        !this._prefersReducedMotion()
          ? prevDisplay.slice()
          : null;
      // Size/density may be unchanged — force remap so the new ramp applies.
      this._lastW = 0;
      this._buildGrid();
    }
    setMatrix(on) {
      const next = !!on;
      if (this.options.matrix === next) {
        if (next) this._wake();
        return;
      }
      this.options.matrix = next;
      if (next) this._initMatrixDrops();
      else this._clearMatrix();
      this._dirty = true;
      this._wake();
    }
    setMatrixColor(color) {
      this.options.matrixColor = color || '';
      this._dirty = true;
      this._wake();
    }
    getColors() {
      const mode = MODE_COLORS[this.activeMode];
      const fg = mode.fg;
      const hover = mode.hover;
      // Default matrix rain to glyph colour (override with matrixColor if set).
      const matrix = this.options.matrixColor || fg;
      return { fg: fg, hover: hover, matrix: matrix };
    }
    destroy() {
      this._stopLoop();
      this._clearIdleWake();
      if (this._rebuildRaf) cancelAnimationFrame(this._rebuildRaf);
      window.removeEventListener('resize', this._onResize);
      document.removeEventListener('visibilitychange', this._onVisibility);
      if (this._io) this._io.disconnect();
      if (this._ro) this._ro.disconnect();
      this.canvas.removeEventListener('mousemove', this._onPointerMove);
      this.canvas.removeEventListener('mouseleave', this._onPointerLeave);
      this.canvas.removeEventListener('touchstart', this._onTouchMove);
      this.canvas.removeEventListener('touchmove', this._onTouchMove);
      this.container.innerHTML = '';
    }

    _syncDensityFromViewport() {
      const bps = this.options.densityBreakpoints;
      if (!bps || !bps.length) return false;
      const sorted = bps.slice().sort(function (a, b) {
        return b.minWidth - a.minWidth;
      });
      const w = window.innerWidth;
      let match = sorted[sorted.length - 1];
      for (let i = 0; i < sorted.length; i++) {
        if (w >= sorted[i].minWidth) {
          match = sorted[i];
          break;
        }
      }
      this.options.hoverCells =
        match.hoverCells != null ? match.hoverCells : this._baseHoverCells;
      if (match.density == null || match.density === this.options.density) return false;
      this.options.density = match.density;
      return true;
    }

    // Internal ----------------------------------------------------------
    _buildDom() {
      this.wrapper = document.createElement('div');
      Object.assign(this.wrapper.style, {
        position: 'relative',
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        background: 'transparent'
      });
      this.canvas = document.createElement('canvas');
      this.canvas.style.display = 'block';
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.wrapper.appendChild(this.canvas);
      this.container.appendChild(this.wrapper);

      this._onPointerMove = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        this.mouse.x = e.clientX - rect.left;
        this.mouse.y = e.clientY - rect.top;
        this._hovering = true;
        this._dirty = true;
        this._wake();
      };
      this._onPointerLeave = () => {
        this.mouse.x = -9999;
        this.mouse.y = -9999;
        this._hovering = false;
        this._dirty = true;
        this._wake();
      };
      this._onTouchMove = (e) => {
        const t = e.touches[0];
        if (t) this._onPointerMove(t);
      };
      this.canvas.addEventListener('mousemove', this._onPointerMove);
      this.canvas.addEventListener('mouseleave', this._onPointerLeave);
      this.canvas.addEventListener('touchstart', this._onTouchMove, { passive: true });
      this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: true });
    }

    _bindLifecycle() {
      this._onVisibility = () => {
        this._pageVisible = !document.hidden;
        if (this._pageVisible) this._wake();
        else this._stopLoop();
      };
      document.addEventListener('visibilitychange', this._onVisibility);

      if (typeof IntersectionObserver !== 'undefined') {
        this._io = new IntersectionObserver(
          (entries) => {
            const entry = entries[0];
            this._visible = !!(entry && entry.isIntersecting);
            if (this._visible) this._wake();
            else this._stopLoop();
          },
          { root: null, threshold: 0.01 }
        );
        this._io.observe(this.container);
      }
    }

    _scheduleRebuild() {
      if (this._rebuildRaf) return;
      this._rebuildRaf = requestAnimationFrame(() => {
        this._rebuildRaf = null;
        this._syncDensityFromViewport();
        this._buildGrid();
        this._wake();
      });
    }

    _loadImage() {
      const img = new Image();
      img.onload = () => {
        this.img = img;
        this.container.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
        this._buildGrid();
        this._wake();
      };
      img.src = this.options.src;
    }

    _buildGrid() {
      if (!this.img) return;
      const w = this.container.clientWidth || 640;
      const h =
        this.container.clientHeight ||
        Math.round(w * (this.img.naturalHeight / this.img.naturalWidth));
      if (w < 2 || h < 2) return;

      // Skip no-op rebuilds (ResizeObserver often fires without a real size change).
      const dens = this.gridCols;
      if (w === this._lastW && h === this._lastH && dens === this._lastDensity && this.target) {
        return;
      }
      this._lastW = w;
      this._lastH = h;
      this._lastDensity = dens;

      this.cellW = w / dens;
      this.fontSize = this.cellW / 0.58;
      this.gridRows = Math.max(1, Math.round(h / (this.fontSize * 1.15)));
      this.cellH = h / this.gridRows;
      this.fontSize = this.cellH / 1.15;
      // Full device DPR — capping made glyphs soft/gray vs the previous crisp white.
      const dpr = window.devicePixelRatio || 1;
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.ctx = this.canvas.getContext('2d');
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const sample = document.createElement('canvas');
      sample.width = dens;
      sample.height = this.gridRows;
      const sctx = sample.getContext('2d');
      sctx.drawImage(this.img, 0, 0, dens, this.gridRows);
      const data = sctx.getImageData(0, 0, dens, this.gridRows).data;

      const len = dens * this.gridRows;
      this.target = new Array(len);
      this.display = new Array(len);
      this.activation = new Float32Array(len);
      this.trail = new Float32Array(len);
      this.matrixHeat = new Float32Array(len);
      this.noise = new Float32Array(len);
      this.settle = new Int16Array(len);
      this.liveCells = [];
      for (let i = 0; i < len; i++) this.noise[i] = Math.random();
      const ramp = this.ramp;
      const tone = this.tone;
      const contrastAmt = tone.contrast / 100;
      const lift = tone.lift / 100;
      const lums = new Float32Array(len);
      for (let i = 0; i < len; i++) {
        const r = data[i * 4],
          g = data[i * 4 + 1],
          b = data[i * 4 + 2];
        lums[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      }
      const bg = tone.blankBg > 0 ? this._backgroundMask(lums, dens, tone.blankBg / 100) : null;
      const fade = bg && tone.feather > 0 ? this._edgeFade(bg, dens, tone.feather / 100) : null;
      // Masks read the raw photo; tone reads the shadow-recovered copy.
      const gamma = 1 - 0.7 * (tone.shadows / 100);
      const recover = (v) => v + (Math.pow(v, gamma) - v) * Math.pow(1 - v, 3); // fades out by the highlights
      const tones = gamma < 1 ? lums.map(recover) : lums;
      for (let i = 0; i < len; i++) {
        let lum = tones[i];
        // Local contrast (unsharp, 3×3), same as danscii.js.
        if (contrastAmt > 0) {
          const x = i % dens;
          const y = (i / dens) | 0;
          let sum = 0;
          let n = 0;
          for (let yy = Math.max(0, y - 1); yy <= Math.min(this.gridRows - 1, y + 1); yy++) {
            for (let xx = Math.max(0, x - 1); xx <= Math.min(dens - 1, x + 1); xx++) {
              sum += tones[yy * dens + xx];
              n++;
            }
          }
          lum = Math.max(0, Math.min(1, lum + contrastAmt * 2.2 * (lum - sum / n)));
        }
        if (lift > 0) lum = lift + (1 - lift) * lum;
        if (fade && fade[i] > 0) {
          // Only dark cells dissolve, so lit skin keeps its edge.
          const dark = Math.max(0, 1 - lums[i] / 0.3);
          const f = Math.min(1, fade[i] * (0.5 + this.noise[i]));
          lum += (1 - lum) * f * dark;
        }
        const idx = Math.min(ramp.length - 1, Math.floor(lum * ramp.length));
        let ch = ramp[idx];
        if (bg && bg[i] === 1) ch = ' ';
        else if (bg && bg[i] === 2) {
          // Small details on the blanked background: same glyphs as the plain, un-inverted image.
          const plain = Math.min(ramp.length - 1, Math.floor(lums[i] * ramp.length));
          ch = ramp[tone.invert ? ramp.length - 1 - plain : plain];
        }
        this.target[i] = ch;
        this.display[i] = ch;
        if (ch && ch !== ' ') this.liveCells.push(i);
      }

      this._idleAcc = 0;
      if (this.options.matrix) this._initMatrixDrops();
      else this._matrixDrops = null;
      this._dirty = true;

      const prev = this._pendingRampTransition;
      this._pendingRampTransition = null;
      if (prev && prev.length === len && this._introDone) {
        for (let i = 0; i < len; i++) this.display[i] = prev[i];
        this._seedRampTransition();
      } else {
        this._startIntro();
      }
    }

    // Returns 0 = subject, 1 = background, 2 = small detail on the background.
    // Flood fill inwards from the image edges through cells darker than `cut`.
    // Gaps narrower than ~2% of the width (glasses frames, strands) aren't entered.
    _backgroundMask(lums, cols, cut) {
      const len = lums.length;
      const rows = len / cols;
      const rx = Math.max(1, Math.round(cols / 100));
      const ry = Math.max(1, Math.round(rx / 2)); // cells are about twice as tall as wide
      const near = (i, test) => {
        const x = i % cols;
        const y = (i / cols) | 0;
        for (let yy = Math.max(0, y - ry); yy <= Math.min(rows - 1, y + ry); yy++) {
          for (let xx = Math.max(0, x - rx); xx <= Math.min(cols - 1, x + rx); xx++) {
            const ex = (xx - x) / (rx + 0.5);
            const ey = (yy - y) / (ry + 0.5);
            if (ex * ex + ey * ey > 1) continue; // round, not square
            if (test(yy * cols + xx)) return true;
          }
        }
        return false;
      };
      const isLit = (i) => lums[i] >= cut;
      const core = new Uint8Array(len);
      const stack = [];
      const visit = (i) => {
        if (core[i] || near(i, isLit)) return;
        core[i] = 1;
        stack.push(i);
      };
      for (let i = 0; i < len; i++) {
        const x = i % cols;
        if (x === 0 || x === cols - 1 || i < cols || i >= len - cols) visit(i);
      }
      while (stack.length) {
        const i = stack.pop();
        const x = i % cols;
        if (x > 0) visit(i - 1);
        if (x < cols - 1) visit(i + 1);
        if (i >= cols) visit(i - cols);
        if (i < len - cols) visit(i + cols);
      }
      // Grow back to the real outline.
      const mask = new Uint8Array(len);
      const inCore = (i) => core[i] === 1;
      for (let i = 0; i < len; i++) {
        if (!isLit(i) && near(i, inCore)) mask[i] = 1;
      }
      // Mark small islands (jacket buttons etc., under 0.5% of the grid) as 2.
      const seen = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        if (mask[i] || seen[i]) continue;
        const island = [i];
        seen[i] = 1;
        for (let n = 0; n < island.length; n++) {
          const x = island[n] % cols;
          const y = (island[n] / cols) | 0;
          for (let yy = Math.max(0, y - 1); yy <= Math.min(rows - 1, y + 1); yy++) {
            for (let xx = Math.max(0, x - 1); xx <= Math.min(cols - 1, x + 1); xx++) {
              const j = yy * cols + xx;
              if (mask[j] || seen[j]) continue;
              seen[j] = 1;
              island.push(j);
            }
          }
        }
        if (island.length < len * 0.005) {
          for (let n = 0; n < island.length; n++) mask[island[n]] = 2;
        }
      }
      return mask;
    }

    // 1 next to the blanked background, easing to 0 further in (up to 8% of the width).
    _edgeFade(mask, cols, amount) {
      const len = mask.length;
      const reach = Math.max(1, cols * 0.08 * amount);
      const dist = new Float32Array(len).fill(Infinity);
      const relax = (i, j, cost) => {
        if (dist[j] + cost < dist[i]) dist[i] = dist[j] + cost;
      };
      // Two-pass distance transform; rows count double as cells are about twice as tall as wide.
      for (let i = 0; i < len; i++) {
        if (mask[i]) dist[i] = 0;
        const x = i % cols;
        if (x > 0) relax(i, i - 1, 1);
        if (i >= cols) relax(i, i - cols, 2);
        if (i >= cols && x > 0) relax(i, i - cols - 1, 2.24);
        if (i >= cols && x < cols - 1) relax(i, i - cols + 1, 2.24);
      }
      for (let i = len - 1; i >= 0; i--) {
        const x = i % cols;
        if (x < cols - 1) relax(i, i + 1, 1);
        if (i < len - cols) relax(i, i + cols, 2);
        if (i < len - cols && x > 0) relax(i, i + cols - 1, 2.24);
        if (i < len - cols && x < cols - 1) relax(i, i + cols + 1, 2.24);
      }
      const fade = new Float32Array(len);
      for (let i = 0; i < len; i++) fade[i] = Math.max(0, 1 - dist[i] / reach);
      return fade;
    }

    _seedRampTransition() {
      const len = this.target.length;
      for (let i = 0; i < len; i++) {
        const next = this.target[i];
        const prev = this.display[i];
        // Keep the current ramp on screen; settle ticks scramble, then land on `next`.
        if (next === prev) {
          if (next && next !== ' ' && Math.random() < 0.18) {
            this.settle[i] = 10 + ((Math.random() * 14) | 0);
          }
          continue;
        }
        this.display[i] = prev;
        this.settle[i] = 14 + ((Math.random() * 22) | 0);
      }
      this._dirty = true;
    }

    _prefersReducedMotion() {
      return (
        typeof matchMedia === 'function' &&
        matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    }

    _startIntro() {
      const len = this.target.length;
      const cells = [];
      for (let i = 0; i < len; i++) {
        if (this.target[i] && this.target[i] !== ' ') cells.push(i);
      }
      // Shuffle reveal order
      for (let i = cells.length - 1; i > 0; i--) {
        const j = (Math.random() * (i + 1)) | 0;
        const tmp = cells[i];
        cells[i] = cells[j];
        cells[j] = tmp;
      }

      const skip =
        this._introDone ||
        this._prefersReducedMotion() ||
        !this.options.introDuration ||
        cells.length === 0;

      if (skip) {
        this._introDone = true;
        this.revealOrder = null;
        this.revealCount = cells.length;
        this._dirty = true;
        return;
      }

      for (let i = 0; i < cells.length; i++) {
        this.display[cells[i]] = ' ';
        this.settle[cells[i]] = 0;
      }
      this.revealOrder = cells;
      this.revealCount = 0;
      this.introStart = performance.now();
      this._dirty = true;
    }

    _updateIntro() {
      if (this._introDone || !this.revealOrder) return false;
      const duration = this.options.introDuration || 1400;
      const elapsed = performance.now() - this.introStart;
      // Ease-out so denser glyphs arrive toward the end without a hard stop.
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 2.4);
      const targetCount = Math.floor(eased * this.revealOrder.length);
      let changed = false;

      while (this.revealCount < targetCount) {
        const idx = this.revealOrder[this.revealCount++];
        this.display[idx] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
        this.settle[idx] = 4 + ((Math.random() * 8) | 0);
        changed = true;
      }

      for (let i = 0; i < this.settle.length; i++) {
        if (this.settle[i] <= 0) continue;
        this.settle[i]--;
        changed = true;
        if (this.settle[i] === 0) {
          this.display[i] = this.target[i];
        } else if (Math.random() < 0.65) {
          this.display[i] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
        }
      }

      if (t >= 1 && this.revealCount >= this.revealOrder.length) {
        let settling = false;
        for (let i = 0; i < this.settle.length; i++) {
          if (this.settle[i] > 0) {
            settling = true;
            break;
          }
        }
        if (!settling) {
          this._introDone = true;
          this.revealOrder = null;
          changed = true;
        }
      }
      return changed;
    }

    _hasActiveSettle() {
      const s = this.settle;
      if (!s) return false;
      for (let i = 0; i < s.length; i++) {
        if (s[i] > 0) return true;
      }
      return false;
    }

    _hasCoolingMotion() {
      const a = this.activation;
      if (!a) return false;
      // Trail is a persistent paint and must not keep the loop alive.
      for (let i = 0; i < a.length; i++) {
        if (a[i] > 0.01) return true;
      }
      return false;
    }

    _shouldAnimate() {
      if (!this._pageVisible || !this._visible) return false;
      if (!this.target) return false;
      if (!this._introDone) return true;
      if (this.options.matrix && !this._prefersReducedMotion()) return true;
      if (this._hovering) return true;
      if (this._hasActiveSettle()) return true;
      if (this._hasCoolingMotion()) return true;
      return false;
    }

    _initMatrixDrops() {
      if (!this.target || !this.gridCols || !this.gridRows) {
        this._matrixDrops = [];
        return;
      }
      const cols = this.gridCols;
      const rows = this.gridRows;
      const drops = [];
      for (let col = 0; col < cols; col++) {
        let hasGlyph = false;
        for (let row = 0; row < rows; row++) {
          const ch = this.target[row * cols + col];
          if (ch && ch !== ' ') {
            hasGlyph = true;
            break;
          }
        }
        if (!hasGlyph) continue;
        if (Math.random() > 0.72) continue;
        drops.push({
          col: col,
          y: Math.random() * (rows + 12) - 12,
          speed: 1.6 + Math.random() * 2.8,
          length: 6 + ((Math.random() * 12) | 0),
          prevRow: -999
        });
      }
      if (!drops.length) {
        const step = Math.max(1, (cols / 12) | 0);
        for (let col = 0; col < cols; col += step) {
          drops.push({
            col: col,
            y: Math.random() * (rows + 8) - 8,
            speed: 1.7 + Math.random() * 2.5,
            length: 8 + ((Math.random() * 10) | 0),
            prevRow: -999
          });
        }
      }
      this._matrixDrops = drops;
      this._matrixLast = performance.now();
      if (!this.matrixHeat || this.matrixHeat.length !== this.target.length) {
        this.matrixHeat = new Float32Array(this.target.length);
      } else {
        this.matrixHeat.fill(0);
      }
    }

    _clearMatrix() {
      this._matrixDrops = null;
      if (this.matrixHeat) this.matrixHeat.fill(0);
      if (!this.display || !this.target) return;
      for (let i = 0; i < this.display.length; i++) {
        if (this.activation && this.activation[i] > 0.04) continue;
        if (this.settle && this.settle[i] > 0) continue;
        this.display[i] = this.target[i];
      }
    }

    _updateMatrix() {
      if (!this.options.matrix || !this._introDone || !this.target) return false;
      if (this._prefersReducedMotion()) return false;
      if (!this._matrixDrops || !this._matrixDrops.length) this._initMatrixDrops();
      if (!this.matrixHeat || this.matrixHeat.length !== this.target.length) {
        this.matrixHeat = new Float32Array(this.target.length);
      }

      const now = performance.now();
      if (!this._matrixLast) this._matrixLast = now;
      const dt = Math.min(0.05, (now - this._matrixLast) / 1000);
      this._matrixLast = now;

      const { gridCols, gridRows, target, display, matrixHeat } = this;
      for (let i = 0; i < matrixHeat.length; i++) {
        if (matrixHeat[i] <= 0) continue;
        matrixHeat[i] *= 0.9;
        if (matrixHeat[i] < 0.02) {
          matrixHeat[i] = 0;
          if (
            !(this.activation && this.activation[i] > 0.04) &&
            !(this.settle && this.settle[i] > 0)
          ) {
            display[i] = target[i];
          }
        }
      }

      const drops = this._matrixDrops;
      for (let d = 0; d < drops.length; d++) {
        const drop = drops[d];
        drop.y += drop.speed * dt;
        if (drop.y - drop.length > gridRows + 2) {
          drop.y = -2 - Math.random() * 10;
          drop.speed = 1.6 + Math.random() * 2.8;
          drop.length = 6 + ((Math.random() * 12) | 0);
          drop.prevRow = -999;
          if (Math.random() < 0.35) {
            const hop = ((Math.random() * 5) | 0) - 2;
            drop.col = Math.max(0, Math.min(gridCols - 1, drop.col + hop));
          }
        }
        const headRow = drop.y | 0;
        const advanced = headRow !== drop.prevRow;
        drop.prevRow = headRow;
        for (let t = 0; t < drop.length; t++) {
          const row = headRow - t;
          if (row < 0 || row >= gridRows) continue;
          const idx = row * gridCols + drop.col;
          if (!target[idx] || target[idx] === ' ') continue;
          const heat = t === 0 ? 1 : Math.max(0.12, 1 - t / drop.length);
          if (heat >= matrixHeat[idx]) matrixHeat[idx] = heat;
          if (advanced && (t === 0 || Math.random() < 0.18)) {
            display[idx] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
          }
        }
      }
      return true;
    }

    _wake() {
      if (!this._pageVisible || !this._visible) {
        this._scheduleIdleWake();
        return;
      }
      this._clearIdleWake();
      if (!this._running) this._startLoop();
    }

    _startLoop() {
      if (this._running) return;
      this._running = true;
      this._idleLast = performance.now();
      const tick = () => {
        if (!this._running) return;
        this.rafId = requestAnimationFrame(tick);

        let changed = false;
        if (this._updateIntro()) changed = true;
        if (this._updateActivation()) changed = true;
        if (this._updateIdle()) changed = true;
        if (this._updateMatrix()) changed = true;

        if (changed || this._dirty) {
          this._draw();
          this._dirty = false;
        }

        if (!this._shouldAnimate()) {
          this._stopLoop();
          this._scheduleIdleWake();
        }
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _stopLoop() {
      this._running = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
    }

    _scheduleIdleWake() {
      this._clearIdleWake();
      if (!this._pageVisible || !this._visible) return;
      if (this._prefersReducedMotion()) return;
      const rate = this.options.idleBurstsPerSecond;
      if (!rate || !this._introDone) return;
      // Wake roughly when the next ambient burst is due.
      const delay = Math.max(200, (1000 / rate) * (0.7 + Math.random() * 0.6));
      this._idleWakeTimer = setTimeout(() => {
        this._idleWakeTimer = null;
        if (!this._introDone || !this.liveCells || !this.liveCells.length) return;
        this._sparkIdleCluster();
        this._dirty = true;
        this._wake();
      }, delay);
    }

    _clearIdleWake() {
      if (this._idleWakeTimer) {
        clearTimeout(this._idleWakeTimer);
        this._idleWakeTimer = null;
      }
    }

    _updateIdle() {
      if (!this._introDone || !this.target || !this.settle) return false;
      if (this._prefersReducedMotion()) return false;

      let changed = false;
      const rate = this.options.idleBurstsPerSecond;
      if (rate && this.liveCells && this.liveCells.length) {
        const now = performance.now();
        if (!this._idleLast) this._idleLast = now;
        const dt = Math.min(0.05, (now - this._idleLast) / 1000);
        this._idleLast = now;
        this._idleAcc = (this._idleAcc || 0) + rate * dt;

        while (this._idleAcc >= 1) {
          this._idleAcc -= 1;
          this._sparkIdleCluster();
          changed = true;
        }
      }

      for (let i = 0; i < this.settle.length; i++) {
        if (this.settle[i] <= 0) continue;
        // Hover/cluster activation owns the glyph while hot; keep settle for the fade-out.
        if (this.activation[i] > 0.04) continue;
        if (this.matrixHeat && this.matrixHeat[i] > 0.04) continue;
        this.settle[i]--;
        changed = true;
        if (this.settle[i] === 0) {
          this.display[i] = this.target[i];
        } else if (Math.random() < 0.55) {
          this.display[i] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
        }
      }
      return changed;
    }

    _sparkIdleCluster() {
      const { gridCols, gridRows, target, display, noise, settle } = this;
      const center = this.liveCells[(Math.random() * this.liveCells.length) | 0];
      const col0 = center % gridCols;
      const row0 = (center / gridCols) | 0;
      const baseReach = (this.options.idleCells != null ? this.options.idleCells : 1) + 0.85;
      const minS = this.options.idleSettleMin || 4;
      const maxS = this.options.idleSettleMax || 12;
      const reachPad = Math.ceil(baseReach * 1.6);

      for (let row = Math.max(0, row0 - reachPad); row <= Math.min(gridRows - 1, row0 + reachPad); row++) {
        for (let col = Math.max(0, col0 - reachPad); col <= Math.min(gridCols - 1, col0 + reachPad); col++) {
          const idx = row * gridCols + col;
          if (!target[idx] || target[idx] === ' ') continue;
          const dx = col - col0;
          const dy = row - row0;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const jaggedReach = baseReach * (0.4 + noise[idx] * 1.2);
          if (dist > jaggedReach) continue;
          display[idx] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
          settle[idx] = minS + ((Math.random() * (maxS - minS + 1)) | 0);
        }
      }
    }

    _updateActivation() {
      const { cellW, cellH, gridCols, gridRows, target, activation, trail, display, mouse } = this;
      if (!target) return false;
      // Let the intro own display values until glyphs have settled.
      if (!this._introDone) return false;
      const hovering = this._hovering;
      let changed = false;
      // When not hovering and nothing is cooling, skip the O(n) scan.
      if (!hovering && !this._hasCoolingMotion()) return false;

      if (!hovering) {
        // Pointer left: cool activation only. Trail stays painted (accent kept).
        for (let idx = 0; idx < activation.length; idx++) {
          if (target[idx] === ' ') continue;
          if (activation[idx] <= 0) continue;
          activation[idx] *= 0.85;
          if (activation[idx] < 0.001) activation[idx] = 0;
          changed = true;
          if (activation[idx] > 0.04) {
            if (Math.random() < activation[idx] * 0.6) {
              display[idx] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
            }
          } else if (
            !(this.settle && this.settle[idx] > 0) &&
            !(this.matrixHeat && this.matrixHeat[idx] > 0.04)
          ) {
            display[idx] = target[idx];
          }
        }
        return changed;
      }

      const hoverCol = mouse.x / cellW;
      const hoverRow = mouse.y / cellH;
      const baseReach = this.options.hoverCells + 1.5;

      for (let row = 0; row < gridRows; row++) {
        for (let col = 0; col < gridCols; col++) {
          const idx = row * gridCols + col;
          if (target[idx] === ' ') continue;
          const dx = col - hoverCol,
            dy = row - hoverRow;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const jaggedReach = baseReach * (0.4 + this.noise[idx] * 1.2);
          const near = dist <= jaggedReach;
          if (near) {
            activation[idx] = Math.min(1, activation[idx] + 0.35);
            trail[idx] = 1;
          } else {
            activation[idx] *= 0.85;
            if (activation[idx] < 0.001) activation[idx] = 0;
          }
          changed = true;
          if (activation[idx] > 0.04) {
            if (Math.random() < activation[idx] * 0.6) {
              display[idx] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
            }
          } else if (
            !(this.settle && this.settle[idx] > 0) &&
            !(this.matrixHeat && this.matrixHeat[idx] > 0.04)
          ) {
            display[idx] = target[idx];
          }
        }
      }
      return changed;
    }

    _draw() {
      const ctx = this.ctx;
      if (!ctx || !this.display) return;
      const { cellW, cellH, gridCols, gridRows, display, activation, trail, matrixHeat } = this;
      const c = this.getColors();
      ctx.clearRect(0, 0, gridCols * cellW, gridRows * cellH);
      ctx.font = `${this.fontSize}px "Berkeley Mono", monospace`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      for (let row = 0; row < gridRows; row++) {
        for (let col = 0; col < gridCols; col++) {
          const idx = row * gridCols + col;
          const ch = display[idx];
          if (!ch || ch === ' ') continue;
          const hoverLit =
            (activation && activation[idx] > 0.04) || (trail && trail[idx] > 0);
          const matrixLit = matrixHeat && matrixHeat[idx] > 0.04;
          ctx.fillStyle = hoverLit ? c.hover : matrixLit ? c.matrix : c.fg;
          ctx.fillText(ch, col * cellW + cellW / 2, row * cellH + cellH / 2);
        }
      }
    }
  }

  window.AsciiPortrait = AsciiPortrait;
})();
