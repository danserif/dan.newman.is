/**
 * DANSCII — vanilla JS, no dependencies.
 * Turn any image into an animated ASCII canvas.
 *
 * Usage:
 *   <div id="danscii" style="width:100%"></div>
 *   <script src="danscii.js"><\/script>
 *   <script>
 *     const art = new Danscii(document.getElementById('danscii'), {
 *       src: 'your-image.jpg',
 *       fg: '#f2f2ef',
 *       hover: '#aaff00',
 *       density: 180,
 *       threshold: 0,
 *       contrast: 0
 *     });
 *     art.setSrc('other.jpg');
 *   <\/script>
 */
(function () {
	const MODE_COLORS = {
		dark: { fg: "#f2f2ef", hover: "#aaff00" },
		light: { fg: "#0a0a0a", hover: "#0044ff" },
		lime: { fg: "#0b1406", hover: "#0b1406" },
		blue: { fg: "#f2f2ef", hover: "#f2f2ef" },
	};
	const DEFAULT_RAMP = " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
	const GLYPH_POOL =
		"@#%*+=-:.,;'\"^~<>[]{}()/\\|abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789░▒▓█■▪▫".split(
			"",
		);

	class Danscii {
		constructor(container, options = {}) {
			this.container = container;
			this.options = Object.assign(
				{
					src: "",
					mode: "dark",
					density: 180,
					densityBreakpoints: [
						{ minWidth: 2661, density: 520 },
						{ minWidth: 1641, density: 440 },
						{ minWidth: 1081, density: 360 },
						{ minWidth: 0, density: 260 },
					],
					characters: "",
					threshold: 0, // 0–100: collapse toward blank (dark end, or bright end if invert)
					contrast: 0, // 0–100: local contrast / edge punch (0 = none)
					shadows: 0, // 0–100: recover detail buried in dark areas (0 = none)
					lift: 0, // 0–100: soften by skipping the heaviest glyphs (0 = off)
					blankBg: 0, // 0–100: blank areas darker than this that touch the image edge (0 = off)
					feather: 25, // 0–100: how softly dark areas dissolve into a blanked background
					invert: false, // reverse character ramp (dense glyphs on dark areas)
					fg: "", // optional custom glyph colour (overrides mode palette)
					hover: "", // optional custom hover/trail colour
					hoverCells: 4,
					hoverEnabled: true,
					persistHover: true, // keep hover trail after pointer leaves; false = fade away
					base: "ascii", // "ascii" | "image" — image rests on the photo; hover shows full ASCII plus the trail
					introDuration: 1400,
					idleBurstsPerSecond: 0.8,
					idleCells: 1,
					idleSettleMin: 4,
					idleSettleMax: 12,
					matrix: false, // cascading glyph rain through the ASCII
					matrixColor: "", // optional rain colour (falls back to hover)
					fontFamily: '"Berkeley Mono", monospace',
				},
				options,
			);
			this.mouse = { x: -9999, y: -9999 };
			this._introDone = false;
			this._running = false;
			this._visible = true;
			this._pageVisible = typeof document === "undefined" ? true : !document.hidden;
			this._hovering = false;
			this._photoAlpha = 1;
			this._dirty = true;
			this._lastW = 0;
			this._lastH = 0;
			this._objectUrl = null;
			this._syncDensityFromViewport();
			this._buildDom();
			this._bindLifecycle();
			this._loadImage();
			this._onResize = () => this._scheduleRebuild();
			window.addEventListener("resize", this._onResize);
			if (typeof ResizeObserver !== "undefined") {
				this._ro = new ResizeObserver(() => this._scheduleRebuild());
				this._ro.observe(this.container);
			}
		}

		get ramp() {
			const r = this.options.characters;
			const base = r && r.length >= 2 ? r : DEFAULT_RAMP;
			if (!this.options.invert) return base;
			return Array.from(base).reverse().join("");
		}
		get gridCols() {
			return this.options.density || 180;
		}
		get activeMode() {
			return MODE_COLORS[this.options.mode] ? this.options.mode : "dark";
		}

		// Public API ------------------------------------------------------
		setSrc(src) {
			this._revokeObjectUrl();
			if (src && String(src).indexOf("blob:") === 0) {
				this._objectUrl = src;
			}
			this.options.src = src || "";
			this._introDone = false;
			this._resetImageReveal();
			this._invalidateSizeCache();
			this._loadImage();
		}
		setMode(mode) {
			this.options.mode = mode;
			this.options.fg = "";
			this.options.hover = "";
			this.options.matrixColor = "";
			this._dirty = true;
			this._wake();
		}
		setColors(fg, hover, matrix) {
			if (fg) this.options.fg = fg;
			if (hover) this.options.hover = hover;
			if (matrix) this.options.matrixColor = matrix;
			this._dirty = true;
			this._wake();
		}
		setMatrixColor(color) {
			this.options.matrixColor = color || "";
			this._dirty = true;
			this._wake();
		}
		setDensity(density) {
			this.options.density = density;
			this.options.densityBreakpoints = null;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setThreshold(n) {
			const v = Number(n);
			this.options.threshold = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setContrast(n) {
			const v = Number(n);
			this.options.contrast = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setShadows(n) {
			const v = Number(n);
			const next = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
			if (this.options.shadows === next) return;
			this.options.shadows = next;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setLift(n) {
			const v = Number(n);
			const next = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
			if (this.options.lift === next) return;
			this.options.lift = next;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setBlankBg(n) {
			const v = Number(n);
			const next = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
			if (this.options.blankBg === next) return;
			this.options.blankBg = next;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setFeather(n) {
			const v = Number(n);
			const next = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0;
			if (this.options.feather === next) return;
			this.options.feather = next;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setCharacters(chars) {
			this.options.characters = chars;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setInvert(invert) {
			const next = !!invert;
			if (this.options.invert === next) return;
			this.options.invert = next;
			this._invalidateSizeCache();
			this._buildGrid();
			this._wake();
		}
		setHoverCells(n) {
			this.options.hoverCells = Number(n);
			this._dirty = true;
			this._wake();
		}
		setHoverEnabled(on) {
			const next = !!on;
			if (this.options.hoverEnabled === next) return;
			this.options.hoverEnabled = next;
			if (!next) {
				if (this.trail) {
					this.trail.fill(0);
					if (this.activation) this.activation.fill(0);
					if (this.display && this.target) {
						for (let i = 0; i < this.display.length; i++) {
							if (!(this.settle && this.settle[i] > 0)) this.display[i] = this.target[i];
						}
					}
				}
			}
			this._dirty = true;
			this._wake();
		}
		setPersistHover(persist) {
			this.options.persistHover = !!persist;
			this._dirty = true;
			this._wake();
		}
		setBase(base) {
			const next = base === "image" ? "image" : "ascii";
			if (this.options.base === next) return;
			this.options.base = next;
			this._resetImageReveal();
			if (next === "image") {
				this._introDone = true;
				this.revealOrder = null;
				if (this.trail) this.trail.fill(0);
				if (this.activation) this.activation.fill(0);
				if (this.display && this.target) {
					for (let i = 0; i < this.display.length; i++) this.display[i] = this.target[i];
				}
			}
			this._dirty = true;
			this._wake();
		}
		_resetImageReveal() {
			this._photoAlpha = 1;
		}
		_isImageBase() {
			return this.options.base === "image";
		}
		_hoverOn() {
			if (this.options.hoverEnabled === false) return false;
			return Number(this.options.hoverCells) > 0;
		}
		_imageRevealed() {
			return this._photoAlpha < 0.35;
		}
		_cellRevealed() {
			return !this._isImageBase() || this._imageRevealed();
		}
		setIntroDuration(ms) {
			this.options.introDuration = Number(ms);
		}
		setIdleBurstsPerSecond(rate) {
			this.options.idleBurstsPerSecond = Number(rate);
			this._wake();
		}
		setIdleCells(n) {
			this.options.idleCells = Number(n);
		}
		setIdleSettleMin(n) {
			this.options.idleSettleMin = Number(n);
		}
		setIdleSettleMax(n) {
			this.options.idleSettleMax = Number(n);
		}
		setMatrix(on) {
			const next = !!on;
			if (this.options.matrix === next) {
				if (next) this._wake();
				return;
			}
			this.options.matrix = next;
			if (next) {
				this._initMatrixDrops();
			} else {
				this._clearMatrix();
			}
			this._dirty = true;
			this._wake();
		}
		setFontFamily(family) {
			this.options.fontFamily = family || "monospace";
			this._dirty = true;
			this._wake();
		}
		getColors() {
			const mode = MODE_COLORS[this.activeMode];
			const fg = this.options.fg || mode.fg;
			const hover = this.options.hover || mode.hover;
			const matrix = this.options.matrixColor || hover;
			return { fg: fg, hover: hover, matrix: matrix };
		}
		getOptions() {
			const colors = this.getColors();
			return {
				src: this.options.src,
				mode: this.options.mode,
				fg: colors.fg,
				hover: colors.hover,
				matrixColor: colors.matrix,
				density: this.options.density,
				threshold: this.options.threshold,
				contrast: this.options.contrast,
				shadows: this.options.shadows,
				lift: this.options.lift,
				blankBg: this.options.blankBg,
				feather: this.options.feather,
				invert: !!this.options.invert,
				characters: this.options.characters || this.ramp,
				hoverCells: this.options.hoverCells,
				hoverEnabled: this._hoverOn(),
				persistHover: !!this.options.persistHover,
				base: this._isImageBase() ? "image" : "ascii",
				introDuration: this.options.introDuration,
				idleBurstsPerSecond: this.options.idleBurstsPerSecond,
				idleCells: this.options.idleCells,
				idleSettleMin: this.options.idleSettleMin,
				idleSettleMax: this.options.idleSettleMax,
				matrix: !!this.options.matrix,
				fontFamily: this.options.fontFamily,
			};
		}
		destroy() {
			this._stopLoop();
			this._clearIdleWake();
			this._revokeObjectUrl();
			if (this._rebuildRaf) cancelAnimationFrame(this._rebuildRaf);
			window.removeEventListener("resize", this._onResize);
			document.removeEventListener("visibilitychange", this._onVisibility);
			if (this._io) this._io.disconnect();
			if (this._ro) this._ro.disconnect();
			if (this.container) {
				this.container.removeEventListener("pointerdown", this._onPointerMove);
				this.container.removeEventListener("pointerenter", this._onPointerMove);
				this.container.removeEventListener("pointermove", this._onPointerMove);
				this.container.removeEventListener("pointerleave", this._onPointerLeave);
			}
			this.container.innerHTML = "";
		}

		_revokeObjectUrl() {
			if (this._objectUrl) {
				try {
					URL.revokeObjectURL(this._objectUrl);
				} catch (e) {}
				this._objectUrl = null;
			}
		}

		_invalidateSizeCache() {
			this._lastW = 0;
			this._lastH = 0;
			this._lastDensity = null;
		}

		_syncDensityFromViewport() {
			const bps = this.options.densityBreakpoints;
			if (!bps || !bps.length) return false;
			const sorted = bps.slice().sort(function (a, b) {
				return b.minWidth - a.minWidth;
			});
			const w = window.innerWidth;
			let next = sorted[sorted.length - 1].density;
			for (let i = 0; i < sorted.length; i++) {
				if (w >= sorted[i].minWidth) {
					next = sorted[i].density;
					break;
				}
			}
			if (next === this.options.density) return false;
			this.options.density = next;
			return true;
		}

		_buildDom() {
			if (!this.container.style.position) this.container.style.position = "relative";
			this.wrapper = document.createElement("div");
			Object.assign(this.wrapper.style, {
				position: "relative",
				width: "100%",
				display: "block",
				overflow: "hidden",
				background: "transparent",
			});
			this.canvas = document.createElement("canvas");
			this.canvas.style.display = "block";
			this.canvas.style.width = "100%";
			this.canvas.style.height = "auto";
			this.canvas.style.verticalAlign = "top";
			this.wrapper.appendChild(this.canvas);
			this.container.appendChild(this.wrapper);

			this._onPointerMove = (e) => {
				const rect = this.container.getBoundingClientRect();
				this.mouse.x = e.clientX - rect.left;
				this.mouse.y = e.clientY - rect.top;
				this._setHovering(true);
			};
			this._onPointerLeave = (e) => {
				const x = e.clientX;
				const y = e.clientY;
				requestAnimationFrame(() => {
					if (this._pointerStillInside(x, y)) {
						this._setHovering(true);
						return;
					}
					this._setHovering(false);
				});
			};
			this.container.addEventListener("pointerdown", this._onPointerMove);
			this.container.addEventListener("pointerenter", this._onPointerMove);
			this.container.addEventListener("pointermove", this._onPointerMove);
			this.container.addEventListener("pointerleave", this._onPointerLeave);
		}

		_pointerStillInside(x, y) {
			if (!this.container) return false;
			try {
				if (this.container.matches(":hover")) return true;
			} catch (err) {}
			if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
			const el = document.elementFromPoint(x, y);
			return !!(el && this.container.contains(el));
		}

		_setHovering(on) {
			if (on) {
				this._hovering = true;
				this._visible = true;
			} else {
				this._hovering = false;
				this.mouse.x = -9999;
				this.mouse.y = -9999;
			}
			this._dirty = true;
			this._wake();
		}

		_bindLifecycle() {
			this._onVisibility = () => {
				this._pageVisible = !document.hidden;
				if (this._pageVisible) this._wake();
				else this._stopLoop();
			};
			document.addEventListener("visibilitychange", this._onVisibility);

			if (typeof IntersectionObserver !== "undefined") {
				this._io = new IntersectionObserver(
					(entries) => {
						const entry = entries[0];
						this._visible = !!(entry && entry.isIntersecting);
						if (this._visible || this._hovering) this._wake();
						else this._stopLoop();
					},
					{ root: null, threshold: 0.01 },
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

		_emitImageError(detail) {
			if (typeof this.options.onImageError === "function") {
				try {
					this.options.onImageError(detail);
				} catch (e) {}
			}
		}

		_emitImageReady() {
			if (typeof this.options.onImageReady === "function") {
				try {
					this.options.onImageReady();
				} catch (e) {}
			}
		}

		_loadImage() {
			const src = this.options.src;
			if (!src) return;
			const img = new Image();
			img.onload = () => {
				this.img = img;
				this.container.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
				this._invalidateSizeCache();
				this._buildGrid();
				this._wake();
			};
			img.onerror = () => {
				console.warn("D@N5C1I: failed to load image", src);
				this._emitImageError({ type: "load", src: src });
			};
			img.src = src;
		}

		_buildGrid() {
			if (!this.img) return;
			const w = this.container.clientWidth || 640;
			const h =
				this.container.clientHeight ||
				Math.round(w * (this.img.naturalHeight / this.img.naturalWidth));
			if (w < 2 || h < 2) return;

			const dens = this.gridCols;
			if (w === this._lastW && h === this._lastH && dens === this._lastDensity && this.target) {
				return;
			}
			this._lastW = w;
			this._lastH = h;
			this._lastDensity = dens;

			this.cellW = w / dens;
			this.fontSize = this.cellW / 0.58;
			this.gridRows = Math.max(1, Math.round(h / (this.fontSize * 1.2)));
			this.cellH = h / this.gridRows;
			this.fontSize = this.cellH / 1.2;
			const dpr = window.devicePixelRatio || 1;
			this.canvas.style.width = "100%";
			this.canvas.style.height = "100%";
			this.canvas.width = Math.round(w * dpr);
			this.canvas.height = Math.round(h * dpr);
			this.ctx = this.canvas.getContext("2d");
			this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

			const sample = document.createElement("canvas");
			sample.width = dens;
			sample.height = this.gridRows;
			const sctx = sample.getContext("2d");
			sctx.drawImage(this.img, 0, 0, dens, this.gridRows);
			let data;
			try {
				data = sctx.getImageData(0, 0, dens, this.gridRows).data;
			} catch (err) {
				// file:// + sibling image often taints the canvas in browsers.
				console.warn(
					"D@N5C1I: cannot read image pixels (open via http, or load with a file picker / data URL).",
					err,
				);
				this._emitImageError({ type: "sample", error: err });
				return;
			}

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
			const invert = !!this.options.invert;
			const thr = Math.max(0, Math.min(95, Number(this.options.threshold) || 0)) / 100;
			// Local contrast (unsharp): boosts edges/detail without globally crushing ends
			// the way Threshold does.
			const contrastAmt = Math.max(0, Math.min(100, Number(this.options.contrast) || 0)) / 100;
			const lums = new Float32Array(len);
			for (let i = 0; i < len; i++) {
				const r = data[i * 4],
					g = data[i * 4 + 1],
					b = data[i * 4 + 2];
				lums[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
			}
			const cols = dens;
			const rows = this.gridRows;
			const pct = (n) => Math.max(0, Math.min(100, Number(n) || 0)) / 100;
			// Masks read the raw image; tone reads the shadow-recovered copy.
			const gamma = 1 - 0.7 * pct(this.options.shadows);
			const recover = (v) => v + (Math.pow(v, gamma) - v) * Math.pow(1 - v, 3); // fades out by the highlights
			const tones = gamma < 1 ? lums.map(recover) : lums;
			const lift = pct(this.options.lift);
			const blankCut = pct(this.options.blankBg);
			const featherAmt = pct(this.options.feather);
			let bg = null;
			let fade = null;
			if (blankCut > 0) {
				// The mask only depends on these, so other controls can reuse it.
				const key = [cols, rows, blankCut, featherAmt].join();
				let cache = this._bgCache;
				if (!cache || cache.img !== this.img || cache.key !== key) {
					const mask = this._backgroundMask(lums, cols, blankCut);
					cache = this._bgCache = {
						img: this.img,
						key: key,
						mask: mask,
						fade: featherAmt > 0 ? this._edgeFade(mask, cols, featherAmt) : null,
					};
				}
				bg = cache.mask;
				fade = cache.fade;
			}
			for (let i = 0; i < len; i++) {
				let lum = tones[i];
				if (contrastAmt > 0) {
					const x = i % cols;
					const y = (i / cols) | 0;
					let sum = 0;
					let n = 0;
					for (let dy = -1; dy <= 1; dy++) {
						const yy = y + dy;
						if (yy < 0 || yy >= rows) continue;
						for (let dx = -1; dx <= 1; dx++) {
							const xx = x + dx;
							if (xx < 0 || xx >= cols) continue;
							sum += tones[yy * cols + xx];
							n++;
						}
					}
					const blur = sum / n;
					lum = lum + contrastAmt * 2.2 * (lum - blur);
					if (lum < 0) lum = 0;
					else if (lum > 1) lum = 1;
				}
				// Collapse toward blank: dark end normally, bright end when ramp is reversed.
				let t = lum;
				if (thr > 0) {
					if (invert) {
						const cut = 1 - thr;
						t = lum >= cut ? 1 : lum / cut;
					} else {
						t = lum <= thr ? 0 : (lum - thr) / (1 - thr);
					}
				}
				// The heaviest glyphs sit at the dark end when inverted, the bright end otherwise.
				if (lift > 0) t = invert ? lift + (1 - lift) * t : t * (1 - lift);
				if (fade && fade[i] > 0) {
					// Only dark cells dissolve toward blank, so lit areas keep their edge.
					const dark = Math.max(0, 1 - lums[i] / 0.3);
					const f = Math.min(1, fade[i] * (0.5 + this.noise[i])) * dark;
					t = invert ? t + (1 - t) * f : t * (1 - f);
				}
				const idx = Math.min(ramp.length - 1, Math.floor(t * ramp.length));
				let ch = ramp[idx];
				if (bg && bg[i] === 1) ch = " ";
				else if (bg && bg[i] === 2) {
					// Small details on the blanked background: same glyphs as the plain, un-inverted image.
					const plain = Math.min(ramp.length - 1, Math.floor(lums[i] * ramp.length));
					ch = ramp[invert ? ramp.length - 1 - plain : plain];
				}
				this.target[i] = ch;
				this.display[i] = ch;
				if (ch && ch !== " ") this.liveCells.push(i);
			}

			this._idleAcc = 0;
			if (this.options.matrix) this._initMatrixDrops();
			else this._matrixDrops = null;
			this._dirty = true;
			this._startIntro();
			this._emitImageReady();
			if (this.wrapper && typeof this.wrapper.matches === "function") {
				try {
					if (this.wrapper.matches(":hover")) this._hovering = true;
				} catch (e) {}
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
			const offsets = [];
			for (let dy = -ry; dy <= ry; dy++) {
				for (let dx = -rx; dx <= rx; dx++) {
					const ex = dx / (rx + 0.5);
					const ey = dy / (ry + 0.5);
					if (ex * ex + ey * ey <= 1) offsets.push([dx, dy]); // round, not square
				}
			}
			const near = (i, test) => {
				const x = i % cols;
				const y = (i / cols) | 0;
				for (let n = 0; n < offsets.length; n++) {
					const xx = x + offsets[n][0];
					const yy = y + offsets[n][1];
					if (xx < 0 || xx >= cols || yy < 0 || yy >= rows) continue;
					if (test(yy * cols + xx)) return true;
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

		_prefersReducedMotion() {
			return (
				typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches
			);
		}

		_startIntro() {
			const len = this.target.length;
			const cells = [];
			for (let i = 0; i < len; i++) {
				if (this.target[i] && this.target[i] !== " ") cells.push(i);
			}
			for (let i = cells.length - 1; i > 0; i--) {
				const j = (Math.random() * (i + 1)) | 0;
				const tmp = cells[i];
				cells[i] = cells[j];
				cells[j] = tmp;
			}

			const skip =
				this._introDone ||
				this._isImageBase() ||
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
				this.display[cells[i]] = " ";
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
			if (a) {
				for (let i = 0; i < a.length; i++) {
					if (a[i] > 0.01) return true;
				}
			}
			// When trail is set to fade, keep the loop alive until paint clears.
			if (!this.options.persistHover && this.trail) {
				for (let i = 0; i < this.trail.length; i++) {
					if (this.trail[i] > 0.01) return true;
				}
			}
			if (this._isImageBase() && this._photoAlpha < 0.99) {
				return true;
			}
			return false;
		}

		_shouldAnimate() {
			if (!this._pageVisible) return false;
			if (!this._visible && !this._hovering) return false;
			if (!this.target) return false;
			if (!this._introDone) return true;
			if (this.options.matrix && !this._prefersReducedMotion()) {
				if (!this._isImageBase() || this._imageRevealed()) return true;
			}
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
			// Seed streams on a subset of columns that contain image glyphs.
			for (let col = 0; col < cols; col++) {
				let hasGlyph = false;
				for (let row = 0; row < rows; row++) {
					const ch = this.target[row * cols + col];
					if (ch && ch !== " ") {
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
					prevRow: -999,
				});
			}
			if (!drops.length) {
				// Fallback: at least a few streams so the toggle always does something.
				const step = Math.max(1, (cols / 12) | 0);
				for (let col = 0; col < cols; col += step) {
					drops.push({
						col: col,
						y: Math.random() * (rows + 8) - 8,
						speed: 1.7 + Math.random() * 2.5,
						length: 8 + ((Math.random() * 10) | 0),
						prevRow: -999,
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
			// Soft decay so trails taper behind each head.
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
					// Occasionally hop to a nearby column for organic coverage.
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
					if (!target[idx] || target[idx] === " ") continue;
					if (!this._cellRevealed(idx)) continue;
					const heat = t === 0 ? 1 : Math.max(0.12, 1 - t / drop.length);
					if (heat >= matrixHeat[idx]) matrixHeat[idx] = heat;
					// Scramble only when the head steps to a new row (not every frame).
					if (advanced && (t === 0 || Math.random() < 0.18)) {
						display[idx] = GLYPH_POOL[(Math.random() * GLYPH_POOL.length) | 0];
					}
				}
			}
			return true;
		}

		_wake() {
			if (!this._pageVisible || (!this._visible && !this._hovering)) {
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
				if (this._updatePhotoCover()) changed = true;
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
			if (this._isImageBase() && !this._imageRevealed()) return;
			const delay = Math.max(200, (1000 / rate) * (0.7 + Math.random() * 0.6));
			this._idleWakeTimer = setTimeout(() => {
				this._idleWakeTimer = null;
				if (!this._introDone || !this.liveCells || !this.liveCells.length) return;
				if (this._isImageBase() && !this._imageRevealed()) return;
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
			if (!this._introDone || !this.target || !this.liveCells || !this.liveCells.length)
				return false;
			if (this._prefersReducedMotion()) return false;
			const rate = this.options.idleBurstsPerSecond;
			if (!rate) return false;

			let changed = false;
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

			for (let i = 0; i < this.settle.length; i++) {
				if (this.settle[i] <= 0) continue;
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
			if (!this.liveCells || !this.liveCells.length) return;
			let pool = this.liveCells;
			if (this._isImageBase()) {
				pool = [];
				for (let i = 0; i < this.liveCells.length; i++) {
					const idx = this.liveCells[i];
					if (this._cellRevealed(idx)) pool.push(idx);
				}
				if (!pool.length) return;
			}
			const center = pool[(Math.random() * pool.length) | 0];
			const col0 = center % gridCols;
			const row0 = (center / gridCols) | 0;
			const baseReach = (this.options.idleCells != null ? this.options.idleCells : 1) + 0.85;
			const minS = this.options.idleSettleMin || 4;
			const maxS = this.options.idleSettleMax || 12;
			const reachPad = Math.ceil(baseReach * 1.6);

			for (
				let row = Math.max(0, row0 - reachPad);
				row <= Math.min(gridRows - 1, row0 + reachPad);
				row++
			) {
				for (
					let col = Math.max(0, col0 - reachPad);
					col <= Math.min(gridCols - 1, col0 + reachPad);
					col++
				) {
					const idx = row * gridCols + col;
					if (!target[idx] || target[idx] === " ") continue;
					if (!this._cellRevealed(idx)) continue;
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

		_updatePhotoCover() {
			if (!this._isImageBase()) return false;
			const reduced = this._prefersReducedMotion();
			let next = this._photoAlpha;

			if (!this._hovering) {
				if (next >= 1) return false;
				next = reduced ? 1 : next + (1 - next) * 0.22 + 0.03;
				if (next > 0.98) next = 1;
			} else {
				next = reduced ? 0 : next * 0.42;
				if (next < 0.02) next = 0;
			}

			if (next === this._photoAlpha) return false;
			this._photoAlpha = next;
			if (next >= 1 && this.matrixHeat) this.matrixHeat.fill(0);
			return true;
		}

		_updateActivation() {
			const { cellW, cellH, gridCols, gridRows, target, activation, trail, display, mouse } = this;
			if (!target) return false;
			if (!this._introDone) return false;
			const hovering = this._hovering;
			let changed = false;
			if (!hovering && !this._hasCoolingMotion()) return false;

			const persist = this.options.persistHover !== false;

			if (!hovering) {
				for (let idx = 0; idx < activation.length; idx++) {
					if (target[idx] === " ") continue;
					let cellChanged = false;
					if (activation[idx] > 0) {
						activation[idx] *= 0.85;
						if (activation[idx] < 0.001) activation[idx] = 0;
						cellChanged = true;
					}
					if (!persist && trail[idx] > 0) {
						trail[idx] *= 0.82;
						if (trail[idx] < 0.01) trail[idx] = 0;
						cellChanged = true;
					}
					if (!cellChanged) continue;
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

			// hoverEnabled false / hoverCells 0 = hover effect off
			const hoverCells = Number(this.options.hoverCells);
			if (!this._hoverOn() || !(hoverCells > 0)) {
				for (let idx = 0; idx < activation.length; idx++) {
					if (target[idx] === " ") continue;
					let cellChanged = false;
					if (activation[idx] > 0) {
						activation[idx] *= 0.85;
						if (activation[idx] < 0.001) activation[idx] = 0;
						cellChanged = true;
					}
					if (!persist && trail[idx] > 0) {
						trail[idx] *= 0.82;
						if (trail[idx] < 0.01) trail[idx] = 0;
						cellChanged = true;
					} else if (persist && trail[idx] > 0) {
						// Clear leftover trail when hover is disabled.
						trail[idx] = 0;
						cellChanged = true;
					}
					if (!cellChanged) continue;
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
			// hoverCells is the brush radius in grid cells (slider maps 1:1).
			const baseReach = hoverCells;

			for (let row = 0; row < gridRows; row++) {
				for (let col = 0; col < gridCols; col++) {
					const idx = row * gridCols + col;
					if (target[idx] === " ") continue;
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
						if (!persist && trail[idx] > 0) {
							trail[idx] *= 0.82;
							if (trail[idx] < 0.01) trail[idx] = 0;
						}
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
			const cssW = gridCols * cellW;
			const cssH = gridRows * cellH;
			ctx.clearRect(0, 0, cssW, cssH);

			const showPhoto = this._isImageBase() && this.img;
			const photoAlpha = showPhoto ? this._photoAlpha : 0;
			if (showPhoto && photoAlpha >= 0.99) {
				ctx.drawImage(this.img, 0, 0, cssW, cssH);
				return;
			}

			const c = this.getColors();
			ctx.font = `${this.fontSize}px ${this.options.fontFamily || "monospace"}`;
			ctx.textBaseline = "middle";
			ctx.textAlign = "center";
			for (let row = 0; row < gridRows; row++) {
				for (let col = 0; col < gridCols; col++) {
					const idx = row * gridCols + col;
					const ch = display[idx];
					if (!ch || ch === " ") continue;
					const hoverLit =
						(activation && activation[idx] > 0.04) || (trail && trail[idx] > 0);
					const matrixLit = matrixHeat && matrixHeat[idx] > 0.04;
					ctx.fillStyle = hoverLit ? c.hover : matrixLit ? c.matrix : c.fg;
					ctx.fillText(ch, col * cellW + cellW / 2, row * cellH + cellH / 2);
				}
			}

			if (showPhoto && photoAlpha > 0) {
				ctx.globalAlpha = photoAlpha;
				ctx.drawImage(this.img, 0, 0, cssW, cssH);
				ctx.globalAlpha = 1;
			}
		}

		/**
		 * Render a PNG canvas of the current ASCII (includes hover trail).
		 * @param {{ scale?: number, background?: string }} [options]
		 * @returns {HTMLCanvasElement|null}
		 */
		exportCanvas(options = {}) {
			const chars = this.display || this.target;
			if (!chars || !this.gridCols || !this.gridRows) return null;
			const scale = options.scale > 0 ? Number(options.scale) : 2;
			const background = options.background || "#000000";
			const cellW = this.cellW * scale;
			const cellH = this.cellH * scale;
			const fontSize = this.fontSize * scale;
			const canvas = document.createElement("canvas");
			canvas.width = Math.max(1, Math.round(this.gridCols * cellW));
			canvas.height = Math.max(1, Math.round(this.gridRows * cellH));
			const ctx = canvas.getContext("2d");
			ctx.fillStyle = background;
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.font = `${fontSize}px ${this.options.fontFamily || "monospace"}`;
			ctx.textBaseline = "middle";
			ctx.textAlign = "center";
			const c = this.getColors();
			const { activation, trail, matrixHeat } = this;
			for (let row = 0; row < this.gridRows; row++) {
				for (let col = 0; col < this.gridCols; col++) {
					const idx = row * this.gridCols + col;
					const ch = chars[idx];
					if (!ch || ch === " ") continue;
					const hoverLit =
						(activation && activation[idx] > 0.04) || (trail && trail[idx] > 0);
					const matrixLit = matrixHeat && matrixHeat[idx] > 0.04;
					ctx.fillStyle = hoverLit ? c.hover : matrixLit ? c.matrix : c.fg;
					ctx.fillText(ch, col * cellW + cellW / 2, row * cellH + cellH / 2);
				}
			}
			return canvas;
		}
	}

	window.Danscii = Danscii;
})();
