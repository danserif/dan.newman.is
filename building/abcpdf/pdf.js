/* ABC.PDF — PDF export
 * Builds the invoice as a real PDF with pdfmake, loaded only on the first export.
 * The layout mirrors .invoice-sheet in abcpdf.css (section 6): change one, change both.
 * Sizes are in points: 1pt = 1.333px, so 1rem = 12pt. */
(function () {
	"use strict";

	const PDFMAKE_URL = "/building/abcpdf/vendor/pdfmake.min.js";

	/* Fonts: swap these to change the PDF typeface. There's no bold italic file,
	 * so text that's both comes out bold. */
	const FONT_REGULAR = "/filing/v5/fonts/berkeley-mono-regular.woff2";
	const FONT_BOLD = "/filing/v5/fonts/berkeley-mono-bold.woff2";
	const FONT_ITALIC = "/filing/v5/fonts/berkeley-mono-italic.woff2";
	const FONTS = {
		normal: FONT_REGULAR,
		bold: FONT_BOLD,
		italics: FONT_ITALIC,
		bolditalics: FONT_BOLD,
	};

	/* Characters in the fonts above. Anything else (e.g. Japanese) would come out blank,
	 * so the app falls back to the print window. Update this with the font. */
	const UNSUPPORTED =
		/[^\n\x20-\x7e\xa0-\xac\xae-\xb1\xb4-\xb8\xba\xbb\xbf-\u0107\u010a-\u0113\u0116-\u011b\u011e-\u0123\u0126\u0127\u012a\u012b\u012e-\u0133\u0136\u0137\u0139-\u013e\u0141-\u0148\u014c\u014d\u0150-\u015b\u015e-\u0165\u016a\u016b\u016e-\u017e\u0192\u0218-\u021b\u1e80-\u1e85\u1e9e\u1ef2\u1ef3\u2010\u2013\u2014\u2017-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u20ac\u20b9\u20bd\u2122\u2190-\u2199\u2202\u220f\u2211\u2212\u221a\u221e\u222b\u2248\u2260\u2261\u2264\u2265]/;

	const LINE = 0.75; // 1px
	const LINE_HEIGHT = 1.15; // × the font's own 1.2 = 1.38, as in the CSS
	const MARGIN = 45.35; // 16mm, as in @page

	let ink = "#000"; // text: white on a black PDF
	let line = "#ddd"; // table and rules: the same greys as the form (--control-border)
	let ready = null;

	function loadScript(src) {
		return new Promise((resolve, reject) => {
			const script = document.createElement("script");
			script.src = src;
			script.onload = resolve;
			script.onerror = () => reject(new Error("Could not load " + src));
			document.head.appendChild(script);
		});
	}

	async function loadFont(url) {
		const res = await fetch(url);
		if (!res.ok) throw new Error("Could not load " + url);
		const bytes = new Uint8Array(await res.arrayBuffer());
		let binary = "";
		for (const b of bytes) binary += String.fromCharCode(b);
		return { data: btoa(binary), encoding: "base64" };
	}

	function load() {
		if (!ready) {
			ready = (async () => {
				const urls = [...new Set(Object.values(FONTS))];
				const [files] = await Promise.all([
					Promise.all(urls.map(loadFont)),
					window.pdfMake ? null : loadScript(PDFMAKE_URL),
				]);
				const vfs = {};
				urls.forEach((url, i) => {
					vfs[url.split("/").pop()] = files[i];
				});
				const invoiceFont = {};
				for (const key of Object.keys(FONTS)) invoiceFont[key] = FONTS[key].split("/").pop();
				window.pdfMake.addVirtualFileSystem(vfs);
				window.pdfMake.addFonts({ Invoice: invoiceFont });
			})();
			// Let the next export try again.
			ready.catch(() => {
				ready = null;
			});
		}
		return ready;
	}

	/** Normalise spaces the font doesn't have, and stop on characters it can't draw. */
	function clean(value) {
		const text = String(value ?? "")
			.replace(/\r\n?/g, "\n")
			.replace(/\t/g, "    ")
			.replace(/[\u2000-\u200a\u202f\u205f\u3000]/g, "\u00a0")
			.replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060\ufeff]/g, "");
		if (UNSUPPORTED.test(text)) throw new Error("Character not in the PDF font");
		return text;
	}

	/* —— Notes: sanitised HTML → pdfmake —— */

	const BLOCKS = /^(P|DIV|UL|OL|PRE|BLOCKQUOTE|H[1-6]|HR|TABLE)$/;

	function inlineRuns(node, style) {
		const runs = [];
		for (const child of node.childNodes) {
			if (child.nodeType === 3) {
				const text = clean(child.nodeValue).replace(/[ \n]+/g, " ");
				if (text) runs.push({ ...style, text });
				continue;
			}
			if (child.nodeType !== 1) continue;
			const tag = child.tagName;
			if (tag === "BR") {
				runs.push({ ...style, text: "\n" });
				continue;
			}
			if (tag === "IMG") {
				const alt = clean(child.getAttribute("alt"));
				if (alt) runs.push({ ...style, text: alt });
				continue;
			}
			const next = { ...style };
			if (tag === "STRONG" || tag === "B" || tag === "TH") next.bold = true;
			if (tag === "EM" || tag === "I") next.italics = true;
			if (tag === "DEL" || tag === "S") next.decoration = "lineThrough";
			if (tag === "A") {
				next.decoration = "underline";
				const href = child.getAttribute("href") || "";
				if (/^(https?:|mailto:|tel:)/i.test(href)) next.link = href;
			}
			runs.push(...inlineRuns(child, next));
		}
		return runs;
	}

	/** Trim the whitespace HTML would collapse at the edges of a block and around line breaks. */
	function textBlock(runs, extra) {
		const out = [];
		let atStart = true;
		for (const run of runs) {
			const text = atStart ? run.text.replace(/^ +/, "") : run.text;
			if (!text) continue;
			out.push({ ...run, text });
			atStart = text.endsWith("\n");
		}
		return out.length ? { text: out, ...extra } : null;
	}

	function blocks(node) {
		const out = [];
		let inline = [];
		const flush = () => {
			const block = textBlock(inline, {});
			if (block) out.push(block);
			inline = [];
		};
		for (const child of node.childNodes) {
			if (child.nodeType === 1 && BLOCKS.test(child.tagName)) {
				flush();
				const block = blockFor(child);
				if (block) out.push(block);
			} else {
				inline.push(...inlineRuns({ childNodes: [child] }, {}));
			}
		}
		flush();
		return out;
	}

	function blockFor(el) {
		const tag = el.tagName;
		const kids = Array.from(el.childNodes);
		if (tag === "P") return textBlock(inlineRuns(el, {}), { margin: [0, 0, 0, 3.85] });
		if (/^H[1-6]$/.test(tag)) {
			return textBlock(inlineRuns(el, { bold: true }), { margin: [0, 4.5, 0, 2.5] });
		}
		if (tag === "UL" || tag === "OL") {
			const bullet = tag === "UL" && { width: 8.05, text: "·", bold: true }; // 1.15em, as in the CSS
			const items = kids
				.filter((k) => k.tagName === "LI")
				.map((li) => {
					const item = { stack: blocks(li), margin: [0, 0, 0, 1.75] };
					return bullet ? { columns: [{ ...bullet }, { width: "*", ...item }] } : item;
				});
			if (!items.length) return null;
			const list = { margin: [0, 2.8, 0, 3.85] };
			if (bullet) return { stack: items, ...list };
			return { ol: items, start: Number(el.getAttribute("start")) || 1, ...list };
		}
		if (tag === "PRE") {
			return {
				table: {
					widths: ["*"],
					body: [
						[
							{
								text: clean(el.textContent).replace(/\n$/, ""),
								fontSize: 6.5,
								preserveLeadingSpaces: true,
							},
						],
					],
				},
				layout: gridLayout(3.6, 3.3),
				margin: [0, 3.15, 0, 3.15],
			};
		}
		if (tag === "BLOCKQUOTE") {
			return {
				table: { widths: ["*"], body: [[{ stack: blocks(el) }]] },
				layout: {
					hLineWidth: () => 0,
					vLineWidth: (i) => (i === 0 ? 1.5 : 0),
					vLineColor: line,
					paddingLeft: () => 4.55,
					paddingRight: () => 0,
					paddingTop: () => 0,
					paddingBottom: () => 0,
				},
				margin: [0, 3.15, 0, 3.15],
			};
		}
		if (tag === "HR") return rule(6, 0.35); // 4.2 above, with a paragraph's own 3.85
		if (tag === "TABLE") {
			const rows = Array.from(el.querySelectorAll("tr")).map((tr) =>
				Array.from(tr.childNodes)
					.filter((c) => c.tagName === "TH" || c.tagName === "TD")
					.map((c) => ({ text: inlineRuns({ childNodes: [c] }, {}) })),
			);
			const cols = Math.max(0, ...rows.map((r) => r.length));
			if (!cols) return null;
			rows.forEach((r) => {
				while (r.length < cols) r.push("");
			});
			return {
				table: { widths: Array(cols).fill("auto"), body: rows },
				layout: gridLayout(2.5, 3),
				margin: [0, 3.15, 0, 3.15],
			};
		}
		const inner = blocks(el);
		return inner.length ? { stack: inner } : null;
	}

	/* —— Invoice —— */

	function gridLayout(padY, padX) {
		return {
			hLineWidth: () => LINE,
			vLineWidth: () => LINE,
			hLineColor: line,
			vLineColor: line,
			paddingTop: () => padY,
			paddingBottom: () => padY,
			paddingLeft: () => padX,
			paddingRight: () => padX,
		};
	}

	/** Full-width line, for "---" in notes. */
	function rule(spaceBelow, spaceAbove) {
		return {
			table: { widths: ["*"], body: [[""]] },
			layout: {
				hLineWidth: (i) => (i === 0 ? LINE : 0),
				vLineWidth: () => 0,
				hLineColor: line,
				paddingTop: () => 0,
				paddingBottom: () => 0,
			},
			fontSize: 0.1,
			margin: [0, spaceAbove, 0, spaceBelow],
		};
	}

	function heading(text, fontSize, letterSpacing, extra) {
		return {
			text: clean(text).toUpperCase(),
			bold: true,
			fontSize,
			characterSpacing: letterSpacing * fontSize,
			...extra,
		};
	}

	function party(label, lines) {
		return {
			width: "*",
			stack: [heading(label, 6.75, 0.1, { margin: [0, 0, 0, 4.2] }), clean(lines) || "—"],
		};
	}

	function metaRow(label, value) {
		return [
			{ text: label, bold: true },
			{ text: clean(value) || "—", margin: [15, 0, 0, 0] },
		];
	}

	function itemsTable(items) {
		const th = (text, alignment) => heading(text, 6.5, 0.04, { alignment });
		const right = (text) => ({ text: clean(text), alignment: "right" });
		const body = [
			[
				th("Item type"),
				th("Description"),
				th("Qty", "right"),
				th("Unit price", "right"),
				th("Amount", "right"),
			],
		];
		for (const it of items) {
			body.push([clean(it.type), clean(it.description), right(it.quantity), right(it.unitPrice), right(it.amount)]);
		}
		return {
			table: {
				headerRows: 1,
				dontBreakRows: true,
				widths: ["22%", "41%", "8%", "14%", "15%"],
				body,
			},
			layout: gridLayout(3.6, 4.2),
			fontSize: 7.75,
			margin: [0, 0, 0, 12],
		};
	}

	function totalsTable(totals) {
		const last = totals.length - 1;
		const body = totals.map(([label, value], i) => {
			const extra = { bold: i === last, noWrap: true };
			return [
				{ text: label, ...extra },
				{ text: clean(value), alignment: "right", ...extra },
			];
		});
		return {
			columns: [
				{ width: "*", text: "" },
				{
					width: 162,
					table: { widths: ["*", "auto"], dontBreakRows: true, body },
					layout: {
						hLineWidth: (i) => (i === 0 ? 0 : i === totals.length ? 1.5 : LINE),
						vLineWidth: () => 0,
						hLineColor: line,
						paddingTop: (i) => (i === last ? 3.6 : 1.8),
						paddingBottom: () => 1.8,
						paddingLeft: () => 0,
						paddingRight: () => 0,
					},
				},
			],
			fontSize: 7.75,
			margin: [0, 0, 0, 3],
		};
	}

	const FOOTER_SIZE = 7;
	const FOOTER_LINE = FOOTER_SIZE * 1.38;
	const FOOTER_GAP = 24; // clear space above it

	/** Lines the footer takes once wrapped. The font is monospaced (0.6em), so counting works. */
	function footerLines(text) {
		const max = Math.floor((595.28 - 2 * MARGIN) / (FOOTER_SIZE * 0.6));
		let lines = 0;
		for (const line of text.split("\n")) {
			let used = 0;
			lines += 1;
			for (const word of line.split(/\s+/)) {
				if (used && used + 1 + word.length > max) {
					lines += 1;
					used = 0;
				}
				used += (used ? 1 : 0) + word.length;
				lines += Math.floor((used - 1) / max);
				if (used > max) used = used % max || max;
			}
		}
		return lines;
	}

	function blackPage(page, size) {
		return { canvas: [{ type: "rect", x: 0, y: 0, w: size.width, h: size.height, color: "#000" }] };
	}

	/**
	 * @param {object} data Ready-to-print strings from app.js, plus notesRoot:
	 * an element holding the sanitised notes HTML (or null).
	 */
	function docDefinition(data) {
		ink = data.black ? "#fff" : "#000";
		line = data.black ? "#1a1a1a" : "#ddd";
		const content = [
			heading("Invoice", 11, 0.06, { margin: [0, 0, 0, 24] }),
			{
				columns: [party("From", data.from), party("To", data.to)],
				columnGap: 18,
				margin: [0, 0, 0, 24],
			},
			{
				table: {
					widths: ["auto", "*"],
					body: [
						metaRow("Invoice ID", data.invoiceId),
						metaRow("Issue date", data.issueDate),
						metaRow("Due", data.dueDate),
					],
				},
				layout: {
					hLineWidth: () => 0,
					vLineWidth: () => 0,
					paddingTop: (i) => (i ? 2.4 : 0),
					paddingBottom: () => 0,
					paddingLeft: () => 0,
					paddingRight: () => 0,
				},
				fontSize: 7.5,
				margin: [0, 0, 0, 24],
			},
			{ text: clean(data.subject), bold: true, margin: [0, 0, 0, 7.8] },
			itemsTable(data.items),
			totalsTable(data.totals),
		];
		const notes = data.notesRoot ? blocks(data.notesRoot) : [];
		if (notes.length) {
			content.push({
				stack: notes,
				fontSize: 7,
				margin: [0, 36, 0, 0],
			});
		}
		const footer = clean(data.footer);
		const mark = data.initials ? `\u00a0${clean(data.initials)}\u00a0` : "";
		const footerText = mark
			? [{ text: mark, background: ink, color: data.black ? "#000" : "#fff", preserveLeadingSpaces: true }, "   " + footer]
			: footer;
		const hasFooter = Boolean(mark || footer);
		const footerHeight = hasFooter ? Math.ceil(footerLines(mark + "   " + footer) * FOOTER_LINE) : 0;
		return {
			pageSize: "A4",
			pageMargins: [MARGIN, MARGIN, MARGIN, MARGIN + (hasFooter ? footerHeight + FOOTER_GAP : 0)],
			// On every page, ending level with the page margin.
			footer: hasFooter ? () => ({ text: footerText, fontSize: FOOTER_SIZE, margin: [MARGIN, FOOTER_GAP, MARGIN, 0] }) : undefined,
			info: { title: String(data.title || "Invoice") },
			defaultStyle: { font: "Invoice", fontSize: 8.25, lineHeight: LINE_HEIGHT, color: ink },
			background: data.black ? blackPage : undefined,
			content,
		};
	}

	/** Resolves to a PDF Blob. Rejects if anything can't be loaded or drawn. */
	async function createBlob(data) {
		const definition = docDefinition(data);
		await load();
		return window.pdfMake.createPdf(definition).getBlob();
	}

	window.abcpdfExport = { createBlob, docDefinition };
})();
