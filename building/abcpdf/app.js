/* ABC.PDF — /building/abcpdf/
 * Keep the storage keys and backup format stable, so saved invoices and old backups still load. */
(function () {
	"use strict";

	const STORAGE_KEY = "abcpdf_invoices_v1";
	const SETTINGS_KEY = "abcpdf_settings_v1";
	const BACKUP_LOG_KEY = "abcpdf_backup_log_v1";

	const config = {
		from: {
			name: "",
			company: "",
			address: "",
		},
		currency: "USD",
		defaultDue: "Upon receipt",
		dateFormat: "YMD_DASH",
		pdfColour: "white",
		defaultNotes: "",
		footer: "",
		initials: "",
	};

	/** Example shown on a first visit only (no saved invoices). New invoices use config / Settings. */
	const sampleInvoice = {
		from: {
			name: "Ada Lovelace",
			company: "Lovelace Limited",
			address: "12 St James’s Square\nSt James’s, London",
		},
		to: {
			name: "Charles Babbage",
			company: "Difference Engine Company",
			address: "1 Dorset Street\nMarylebone, London",
		},
		invoiceId: "ADA-001",
		issueDate: "1843-08-14", // the summer she finished the Notes
		subject: "Notes on the Analytical Engine",
		currency: "GBP",
		items: [
			{ type: "Translation", description: "Sketch of the Analytical Engine", quantity: 1, unitPrice: 400 },
			{ type: "Writing", description: "Notes A to G", quantity: 7, unitPrice: 120 },
			{ type: "Code", description: "Bernoulli numbers program", quantity: 1, unitPrice: 603 },
		],
		notes: [
			"**Terms:**",
			"",
			"Includes one round of corrections. Engine not included.",
			"",
			"**Details:**",
			"",
			"- Bank: Harcourt, Finch & Co., Lombard Street, London",
			"- Account name: Lovelace Limited",
			"- Account number: 1843-0814",
			"- Reference: ADA-001",
			"",
			"Cheques and banker’s drafts accepted. No punched cards.",
			"",
			"With thanks, A.A.L.",
		].join("\n"),
	};
	const sampleFooter = "Augusta Ada Lovelace · Programming since 1843 · London, England";
	const sampleInitials = "A.A.L."; // in a box before the footer

	function sanitizeDateFormat(value) {
		return value === "DMY_SLASH" ? "DMY_SLASH" : "YMD_DASH";
	}

	function sanitizePdfColour(value) {
		return value === "black" ? "black" : "white";
	}

	function issueDateParts(value) {
		const raw = value != null ? String(value).trim() : "";
		if (!raw) return null;
		const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
		if (!m) return null;
		return { yyyy: m[1], mm: m[2], dd: m[3] };
	}

	function isoFromLocalDate(date) {
		const y = date.getFullYear();
		const m = String(date.getMonth() + 1).padStart(2, "0");
		const d = String(date.getDate()).padStart(2, "0");
		return `${y}-${m}-${d}`;
	}

	/** Today in the local time zone (toISOString() is UTC, which is yesterday on a NZ morning). */
	function todayIso() {
		return isoFromLocalDate(new Date());
	}

	function formatIssueDateForDisplay(value) {
		const parts = issueDateParts(value);
		if (!parts) {
			const raw = value != null ? String(value).trim() : "";
			return raw || "—";
		}
		const { yyyy, mm, dd } = parts;
		if (sanitizeDateFormat(config.dateFormat) === "DMY_SLASH") return `${dd}/${mm}/${yyyy}`;
		return `${yyyy}-${mm}-${dd}`;
	}

	function loadUserConfig() {
		try {
			const raw = localStorage.getItem(SETTINGS_KEY);
			if (!raw) return;
			const s = JSON.parse(raw);
			if (s.from && typeof s.from === "object") {
				config.from = {
					name: s.from.name != null ? String(s.from.name) : config.from.name,
					company: s.from.company != null ? String(s.from.company) : config.from.company,
					address: s.from.address != null ? String(s.from.address) : config.from.address,
				};
			}
			if (typeof s.currency === "string" && /^[A-Za-z]{3}$/.test(s.currency.trim())) {
				config.currency = s.currency.trim().toUpperCase();
			}
			if (s.defaultDue !== undefined && s.defaultDue !== null) {
				config.defaultDue = String(s.defaultDue);
			}
			if (s.dateFormat !== undefined && s.dateFormat !== null) {
				config.dateFormat = sanitizeDateFormat(s.dateFormat);
			}
			if (s.pdfColour !== undefined && s.pdfColour !== null) {
				config.pdfColour = sanitizePdfColour(s.pdfColour);
			}
			if (s.defaultNotes !== undefined && s.defaultNotes !== null) {
				config.defaultNotes = String(s.defaultNotes);
			}
			if (s.footer !== undefined && s.footer !== null) {
				config.footer = String(s.footer);
			}
			if (s.initials !== undefined && s.initials !== null) {
				config.initials = String(s.initials);
			}
		} catch (_) {
			/* ignore corrupt settings */
		}
	}

	function sanitizeInvoiceCurrency(value) {
		const s = String(value ?? "")
			.trim()
			.toUpperCase();
		if (/^[A-Z]{3}$/.test(s)) return s;
		const d = String(config.currency || "USD")
			.trim()
			.toUpperCase();
		return /^[A-Z]{3}$/.test(d) ? d : "USD";
	}

	/** Active invoice display currency (ISO 4217). */
	function invoiceCurrency(inv) {
		if (!inv) return sanitizeInvoiceCurrency(config.currency);
		return sanitizeInvoiceCurrency(inv.currency);
	}

	function createEmptyInvoice() {
		return {
			from: { ...config.from },
			to: { name: "", company: "", address: "" },
			invoiceId: "",
			issueDate: todayIso(),
			dueDate: config.defaultDue,
			subject: "",
			currency: sanitizeInvoiceCurrency(config.currency),
			items: [emptyLineItem()],
			taxRate: 0,
			discount: null,
			notes: config.defaultNotes ? String(config.defaultNotes) : "",
		};
	}

	function emptyLineItem() {
		return {
			type: "",
			description: "",
			quantity: 1,
			unitPrice: 0,
			amount: 0,
		};
	}

	function round2(n) {
		return Math.round(n * 100) / 100;
	}

	function formatStatusLabel(status) {
		const s = String(status || "draft");
		return s.charAt(0).toUpperCase() + s.slice(1);
	}

	function invoiceIdDisplay(invoice) {
		const id = invoice && invoice.invoiceId != null ? String(invoice.invoiceId).trim() : "";
		return id || "TBC";
	}

	function updateToolbarRecordSep() {
		const sep = document.getElementById("toolbar-record-sep");
		const status = document.getElementById("save-status");
		const active = els.activeId();
		if (!sep) return;
		const show =
			status && status.textContent.trim() !== "" && active && active.textContent.trim() !== "";
		sep.hidden = !show;
	}

	function updateToolbarRecord() {
		const el = els.activeId();
		if (!el) return;
		const rec = getActiveRecord();
		if (!rec) {
			el.textContent = "";
			updateToolbarRecordSep();
			return;
		}
		const id = invoiceIdDisplay(rec.invoice);
		const status = formatStatusLabel(rec.status);
		// Labels are hidden on phones.
		const label = (text) => {
			const span = document.createElement("span");
			span.className = "toolbar-record-label";
			span.textContent = text;
			return span;
		};
		const value = (text) => {
			const span = document.createElement("span");
			span.className = "toolbar-record-value";
			span.textContent = text;
			return span;
		};
		const sep = () => {
			const span = document.createElement("span");
			span.className = "opacity-25";
			span.textContent = "/";
			return span;
		};
		el.replaceChildren(label("Invoice ID: "), value(id), " ", sep(), " ", label("Status: "), value(status));
		// Desktop only, once there's a name. Last, so a long one is what gets cut short.
		const client = clientName(rec.invoice);
		if (client !== "—") {
			const span = document.createElement("span");
			span.className = "toolbar-record-client";
			span.append(" ", sep(), " Client: ", value(client));
			el.append(span);
		}
		updateToolbarRecordSep();
	}

	/** USD and NZD use their own locale so they show as a plain "$". */
	const MONEY_LOCALES = { USD: "en-US", NZD: "en-NZ" };

	function formatMoney(amount, currency) {
		const c = String(currency || "USD").toUpperCase();
		try {
			if (MONEY_LOCALES[c]) {
				const n = new Intl.NumberFormat(MONEY_LOCALES[c], {
					minimumFractionDigits: 2,
					maximumFractionDigits: 2,
				}).format(amount);
				return `$${n}`;
			}
			return new Intl.NumberFormat(undefined, {
				style: "currency",
				currency: c,
			}).format(amount);
		} catch {
			return String(amount);
		}
	}

	function formatDiscountLine(amount, currency) {
		const n = Number(amount) || 0;
		if (n <= 0) return formatMoney(0, currency);
		return `−${formatMoney(n, currency)}`;
	}

	/** Amount due / Total line: ISO code + formatted amount. */
	function formatAmountDueLine(amount, currency) {
		const c = String(currency || "USD").toUpperCase();
		return `${c} ${formatMoney(amount, c)}`;
	}

	function recalcLineItems(invoice) {
		for (const item of invoice.items) {
			const q = Math.max(0, Number(item.quantity) || 0);
			const p = Math.max(0, Number(item.unitPrice) || 0);
			item.quantity = q;
			item.unitPrice = p;
			item.amount = round2(q * p);
		}
	}

	function calcTotals(invoice) {
		recalcLineItems(invoice);
		const subtotal = round2(invoice.items.reduce((s, it) => s + (Number(it.amount) || 0), 0));
		const tr = Number(invoice.taxRate);
		const taxRate = Number.isFinite(tr) ? tr : 0;
		const tax = round2((subtotal * taxRate) / 100);
		let discount = 0;
		const d = invoice.discount;
		if (d !== null && d !== undefined && String(d).trim() !== "") {
			discount = round2(Number(d));
			if (!Number.isFinite(discount) || discount < 0) discount = 0;
		}
		const total = round2(Math.max(0, subtotal + tax - discount));
		return { subtotal, tax, discount, total };
	}

	function clientName(invoice) {
		return invoice.to.company.trim() || invoice.to.name.trim() || "—";
	}

	/** Company first, then c/o person name, then address (preview and PDF). */
	function formatParty({ company, name, address }) {
		const co = company.trim();
		const person = name.trim();
		return [co, co && person ? `c/o ${person}` : person, address.trim()].filter(Boolean).join("\n");
	}

	/** @type {{ records: any[], activeId: string | null }} */
	const state = {
		records: [],
		activeId: null,
	};

	function normalizeParty(raw, base) {
		const out = {};
		for (const key of ["name", "company", "address"]) {
			out[key] = String((raw && raw[key]) ?? base[key] ?? "");
		}
		return out;
	}

	function normalizeInvoice(raw) {
		const base = createEmptyInvoice();
		const from = normalizeParty(raw && raw.from, base.from);
		const to = normalizeParty(raw && raw.to, base.to);
		// Early invoices stored the client's name as "contact".
		if (!to.name.trim() && raw && raw.to && raw.to.contact != null) to.name = String(raw.to.contact);
		let items =
			Array.isArray(raw && raw.items) && raw.items.length > 0
				? raw.items.map((it) => ({
						type: it.type ?? "",
						description: it.description ?? "",
						quantity: Math.max(0, Number(it.quantity) || 0),
						unitPrice: Math.max(0, Number(it.unitPrice) || 0),
						amount: 0,
					}))
				: base.items.slice();
		let taxRate =
			raw && raw.taxRate !== undefined && raw.taxRate !== null ? Number(raw.taxRate) : 0;
		if (!Number.isFinite(taxRate)) taxRate = 0;
		let discount = null;
		const discountRaw = raw && raw.discount != null ? raw.discount : null;
		if (discountRaw !== null && String(discountRaw).trim() !== "") {
			const n = Number(discountRaw);
			discount = Number.isFinite(n) ? n : null;
		}
		return {
			...base,
			...raw,
			from,
			to,
			items,
			invoiceId: raw && raw.invoiceId != null ? String(raw.invoiceId) : "",
			issueDate:
				raw && raw.issueDate != null && String(raw.issueDate).trim() !== ""
					? String(raw.issueDate)
					: base.issueDate,
			dueDate: raw && raw.dueDate != null ? String(raw.dueDate) : base.dueDate,
			subject: raw && raw.subject != null ? String(raw.subject) : "",
			notes:
				raw != null && Object.prototype.hasOwnProperty.call(raw, "notes")
					? String(raw.notes ?? "")
					: base.notes,
			taxRate,
			discount,
			currency: sanitizeInvoiceCurrency(
				raw != null && raw.currency != null && String(raw.currency).trim() !== ""
					? raw.currency
					: base.currency,
			),
		};
	}

	/** crypto.randomUUID() needs https or localhost, so it's missing when testing over a local IP. */
	function newId() {
		if (crypto.randomUUID) return crypto.randomUUID();
		return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
	}

	function createRecord(invoice) {
		return {
			recordId: newId(),
			status: "draft",
			updatedAt: new Date().toISOString(),
			invoice,
		};
	}

	/** Saved or imported records → clean ones. Skips anything that isn't a record. */
	function normalizeRecords(raw) {
		return raw
			.filter((r) => r && typeof r === "object")
			.map((r) => ({
				recordId: r.recordId || newId(),
				status: r.status === "sent" || r.status === "paid" ? r.status : "draft",
				updatedAt: r.updatedAt || new Date().toISOString(),
				invoice: normalizeInvoice(r.invoice || {}),
			}));
	}

	function loadRecords() {
		let raw = null;
		try {
			raw = localStorage.getItem(STORAGE_KEY);
			if (!raw) return [];
			return normalizeRecords(JSON.parse(raw));
		} catch (_) {
			// Unreadable data: keep a copy, because the next save writes over it.
			try {
				if (raw) localStorage.setItem(STORAGE_KEY + "_unreadable", raw);
			} catch (_) {
				/* storage unavailable */
			}
			return [];
		}
	}

	function saveRecords(records) {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
			return true;
		} catch (_) {
			setSaveStatus("Not saved");
			return false;
		}
	}

	function getActiveRecord() {
		if (!state.activeId) return null;
		return state.records.find((r) => r.recordId === state.activeId) || null;
	}

	function touchActive() {
		const r = getActiveRecord();
		if (r) {
			r.updatedAt = new Date().toISOString();
		}
	}

	let saveTimer = null;
	function schedulePersist() {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			saveTimer = null;
			if (persistNow()) setSaveStatus("Saved");
			// Keep the list in step, unless someone is using it (a rebuild would drop their focus).
			const list = els.historyBody();
			const busy = list?.contains(document.activeElement) || list?.querySelector(".is-open");
			if (!busy) renderHistoryOnly();
		}, 450);
	}

	/** Save straight away if an edit is still waiting, e.g. when the tab closes. */
	function flushPersist() {
		if (saveTimer == null) return;
		clearTimeout(saveTimer);
		saveTimer = null;
		persistNow();
	}

	/** Invoices changed in another tab: load them, so this tab doesn't save over them. */
	function onStorageChange(e) {
		if (e.key !== STORAGE_KEY || !e.newValue) return;
		const records = loadRecords();
		if (!records.length) return;
		state.records = records;
		if (!getActiveRecord()) {
			sortRecords();
			state.activeId = state.records[0].recordId;
		}
		renderAll();
	}

	function persistNow() {
		return saveRecords(state.records);
	}

	let statusTimer = null;
	function setSaveStatus(msg) {
		const el = document.getElementById("save-status");
		if (!el) return;
		el.textContent = msg;
		updateToolbarRecordSep();
		// Phones are short on room, so clear it after a moment. Problems and progress stay.
		clearTimeout(statusTimer);
		if (!msg || /^(Not saved|Exporting)/.test(msg)) return;
		if (!window.matchMedia("(max-width: 640px)").matches) return;
		statusTimer = setTimeout(() => setSaveStatus(""), 2000);
	}

	/** Newest issue date first, undated last; same date → last edited first. */
	function sortRecords() {
		const key = (record) => {
			const parts = issueDateParts(record.invoice.issueDate);
			return parts ? `${parts.yyyy}-${parts.mm}-${parts.dd}` : "";
		};
		state.records.sort((a, b) => {
			const dateA = key(a);
			const dateB = key(b);
			if (dateA !== dateB) return dateA < dateB ? 1 : -1;
			return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
		});
	}

	/** Add an invoice to the list and open it. */
	function addRecord(invoice, status) {
		const rec = createRecord(invoice);
		state.records.unshift(rec);
		state.activeId = rec.recordId;
		const saved = persistNow();
		renderAll();
		if (saved) setSaveStatus(status);
	}

	function newInvoice() {
		readFormIntoInvoice();
		addRecord(createEmptyInvoice(), "New");
	}

	/** True while the example invoice is exactly as it came (the due text can come from Settings, so it doesn't count). */
	function isExample(inv) {
		if (!inv) return false;
		const example = normalizeInvoice({
			...sampleInvoice,
			dueDate: inv.dueDate,
		});
		recalcLineItems(example);
		recalcLineItems(inv);
		return JSON.stringify(example) === JSON.stringify(inv);
	}

	function openRecord(recordId) {
		if (state.activeId === recordId) return;
		readFormIntoInvoice();
		const saved = persistNow();
		state.activeId = recordId;
		renderAll();
		if (saved) showOpenStatus();
	}

	/** Label for an invoice that's just been opened: only the untouched example has one. */
	function showOpenStatus() {
		setSaveStatus(isExample(getInvoice()) ? "Example" : "");
	}

	/** Click anywhere on an invoice row to open it, except its status menu and action buttons. */
	function onRowClick(e, recordId) {
		if (e.target.closest("button:not(.row-open), select, .field-select")) return;
		// This click is only dismissing an open menu or date picker.
		if (document.querySelector(".field-select.is-open, .field-date.is-open")) return;
		// Let people select and copy text from a row.
		if (String(window.getSelection() || "")) return;
		const fromKeyboard = e.detail === 0;
		openRecord(recordId);
		// The list is rebuilt on open, so hand keyboard focus back to the same row.
		if (fromKeyboard) {
			document
				.querySelector("#history-body tr.is-active .row-open")
				?.focus({ preventScroll: true });
		}
		scrollToEditor();
	}

	function scrollToEditor() {
		document.querySelector(".abcpdf-workspace")?.scrollIntoView({ block: "start" });
	}

	function duplicateRecord(recordId) {
		readFormIntoInvoice();
		const src = state.records.find((r) => r.recordId === recordId);
		if (!src) return;
		const raw = JSON.parse(JSON.stringify(src.invoice));
		raw.invoiceId = "";
		raw.issueDate = todayIso();
		raw.dueDate = config.defaultDue;
		addRecord(normalizeInvoice(raw), "Duplicated");
	}

	function deleteRecord(recordId) {
		if (!confirm("Delete this invoice from this browser?")) return;
		state.records = state.records.filter((r) => r.recordId !== recordId);
		if (!state.records.length) state.records.push(createRecord(createEmptyInvoice()));
		const wasOpen = state.activeId === recordId;
		if (wasOpen) state.activeId = state.records[0].recordId;
		const saved = persistNow();
		renderAll();
		if (saved && wasOpen) showOpenStatus();
	}

	function updateStatus(recordId, status) {
		const r = state.records.find((x) => x.recordId === recordId);
		if (!r) return;
		r.status = status;
		r.updatedAt = new Date().toISOString();
		persistNow();
		// The list is rebuilt, so hand focus back to the same row's menu.
		const hadFocus = els.historyBody()?.contains(document.activeElement);
		renderHistoryOnly();
		if (hadFocus) {
			const row = Array.from(els.historyBody().children).find((tr) => tr.dataset.recordId === recordId);
			row?.querySelector(".field-select-trigger")?.focus({ preventScroll: true });
		}
		if (recordId === state.activeId) updateToolbarRecord();
	}

	let fieldSelectDocListeners = false;

	function ensureFieldSelectListeners() {
		if (fieldSelectDocListeners) return;
		fieldSelectDocListeners = true;
		document.addEventListener("click", (e) => {
			if (!e.target.closest(".field-select")) closeAllFieldSelects();
			if (!e.target.closest(".field-date")) closeAllFieldDates();
		});
		document.addEventListener("keydown", (e) => {
			if (e.key === "Escape") closeAllMenus();
		});
		window.addEventListener("resize", closeAllMenus);
		window.addEventListener(
			"scroll",
			(e) => {
				// Scrolling a long menu shouldn't close it.
				if (e.target.closest?.(".field-select-list")) return;
				closeAllMenus();
			},
			true,
		);
	}

	function closeAllMenus() {
		closeAllFieldSelects();
		closeAllFieldDates();
	}

	/** Pin a menu to its field: below it, or above when there's more room there. */
	function placeMenu(menu, trigger, minWidth) {
		const rect = trigger.getBoundingClientRect();
		const width = Math.max(rect.width, minWidth || 0);
		menu.hidden = false;
		menu.style.position = "fixed";
		menu.style.zIndex = "1000";
		menu.style.width = `${width}px`;
		menu.style.left = `${Math.max(0, Math.min(rect.left, document.documentElement.clientWidth - width))}px`;
		const below = window.innerHeight - rect.bottom;
		const above = menu.offsetHeight > below && rect.top > below;
		if (width > rect.width) {
			// Wider than the field: keep all four sides and overlap the shared line, snapped to whole device pixels.
			const snap = (y) => Math.round(y * devicePixelRatio) / devicePixelRatio;
			menu.style.top = `${above ? snap(rect.top) - menu.offsetHeight + 1 : snap(rect.bottom) - 1}px`;
		} else {
			// Same width: the field's own border is the shared line, so drop the menu's.
			menu.style[above ? "borderBottom" : "borderTop"] = "0";
			menu.style.top = `${above ? rect.top - menu.offsetHeight : rect.bottom}px`;
		}
	}

	function hideMenu(wrap, menu, trigger) {
		wrap.classList.remove("is-open");
		if (menu) {
			menu.hidden = true;
			menu.removeAttribute("style");
			menu.querySelector(".is-current")?.classList.remove("is-current");
		}
		if (trigger) {
			trigger.setAttribute("aria-expanded", "false");
			trigger.removeAttribute("aria-activedescendant");
		}
	}

	function closeAllFieldSelects() {
		document.querySelectorAll(".field-select.is-open").forEach((wrap) => {
			hideMenu(
				wrap,
				wrap.querySelector(".field-select-list"),
				wrap.querySelector(".field-select-trigger"),
			);
		});
	}

	function openFieldSelect(wrap) {
		closeAllMenus();
		const trigger = wrap.querySelector(".field-select-trigger");
		const list = wrap.querySelector(".field-select-list");
		if (!trigger || !list) return;
		placeMenu(list, trigger);
		wrap.classList.add("is-open");
		trigger.setAttribute("aria-expanded", "true");
		setCurrentOption(wrap, list.querySelector(".is-selected") || list.firstElementChild);
	}

	/** The option the keyboard is on. Focus stays on the field; aria-activedescendant points here. */
	function setCurrentOption(wrap, li) {
		if (!li) return;
		const list = wrap.querySelector(".field-select-list");
		list.querySelector(".is-current")?.classList.remove("is-current");
		li.classList.add("is-current");
		wrap.querySelector(".field-select-trigger").setAttribute("aria-activedescendant", li.id);
		// Not scrollIntoView(): that could scroll the page, which closes the menu.
		if (li.offsetTop < list.scrollTop) list.scrollTop = li.offsetTop;
		const bottom = li.offsetTop + li.offsetHeight;
		if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
	}

	/** Keys for a dropdown: arrows, Home / End, first letter, Enter / Space, Escape. */
	function onFieldSelectKeydown(e, wrap) {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const isOpen = wrap.classList.contains("is-open");
		if (e.key === "Tab") {
			closeAllMenus();
			return;
		}
		if (!isOpen) {
			// Enter and Space open it too, through the button's own click.
			if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
			e.preventDefault();
			openFieldSelect(wrap);
			return;
		}
		const options = Array.from(wrap.querySelectorAll(".field-select-option"));
		const at = options.findIndex((li) => li.classList.contains("is-current"));
		let next = null;
		if (e.key === "ArrowDown") next = options[Math.min(at + 1, options.length - 1)];
		else if (e.key === "ArrowUp") next = options[Math.max(at - 1, 0)];
		else if (e.key === "Home") next = options[0];
		else if (e.key === "End") next = options[options.length - 1];
		else if (e.key === "Enter" || e.key === " ") options[at]?.click();
		else if (e.key === "Escape") closeAllMenus();
		else if (e.key.length === 1) {
			// Search from the next option round to this one, so repeat presses cycle.
			const letter = e.key.toLowerCase();
			next = [...options.slice(at + 1), ...options.slice(0, at + 1)].find((li) =>
				li.textContent.toLowerCase().startsWith(letter),
			);
		} else return;
		// Stops Escape closing the Settings modal, and letters reaching the site's shortcuts.
		e.preventDefault();
		e.stopPropagation();
		setCurrentOption(wrap, next);
	}

	/** Clicking a field's label should reach the visible button, not the hidden input. */
	function pointLabelAt(nativeEl, trigger) {
		const label = nativeEl.id && document.querySelector(`label[for="${nativeEl.id}"]`);
		if (!label) return;
		trigger.id = `${nativeEl.id}-trigger`;
		label.htmlFor = trigger.id;
	}

	function syncFieldSelect(nativeSelect) {
		const wrap = nativeSelect.closest(".field-select");
		if (!wrap) return;
		const trigger = wrap.querySelector(".field-select-trigger");
		const opt = nativeSelect.options[nativeSelect.selectedIndex];
		if (trigger && opt) trigger.replaceChildren(...optionLabel(opt));
		wrap.querySelectorAll(".field-select-option").forEach((li) => {
			const on = li.dataset.value === nativeSelect.value;
			li.setAttribute("aria-selected", on ? "true" : "false");
			li.classList.toggle("is-selected", on);
		});
	}

	/** "NZD — New Zealand Dollar" → the code, plus the name in a span that phones hide. */
	function optionLabel(opt) {
		const [code, name] = opt.textContent.split(" — ");
		if (!name) return [code];
		const span = document.createElement("span");
		span.className = "option-name";
		span.textContent = ` — ${name}`;
		return [code, span];
	}

	function createFieldSelectOption(nativeSelect, opt) {
		const li = document.createElement("li");
		li.className = "field-select-option";
		li.id = `field-select-option-${newId()}`;
		li.setAttribute("role", "option");
		li.dataset.value = opt.value;
		li.append(...optionLabel(opt));
		li.addEventListener("click", (e) => {
			e.stopPropagation();
			nativeSelect.value = opt.value;
			syncFieldSelect(nativeSelect);
			closeAllFieldSelects();
			nativeSelect.dispatchEvent(new Event("change", { bubbles: true }));
		});
		return li;
	}

	/** Set a currency dropdown, adding the code first if it isn't listed (older settings and backups allow any). */
	function setCurrencySelect(nativeSelect, code) {
		if (!Array.from(nativeSelect.options).some((opt) => opt.value === code)) {
			const opt = document.createElement("option");
			opt.value = code;
			opt.textContent = code;
			nativeSelect.appendChild(opt);
			nativeSelect
				.closest(".field-select")
				?.querySelector(".field-select-list")
				?.appendChild(createFieldSelectOption(nativeSelect, opt));
		}
		nativeSelect.value = code;
	}

	function enhanceSelect(nativeSelect) {
		if (nativeSelect.closest(".field-select")) return;
		ensureFieldSelectListeners();

		const wrap = document.createElement("div");
		wrap.className = "field-select";
		const ariaLabel = nativeSelect.getAttribute("aria-label");
		const listId = `field-select-list-${Math.random().toString(36).slice(2, 9)}`;

		nativeSelect.parentNode.insertBefore(wrap, nativeSelect);
		wrap.appendChild(nativeSelect);
		nativeSelect.classList.add("field-select-native");
		nativeSelect.tabIndex = -1;
		nativeSelect.setAttribute("aria-hidden", "true");

		const trigger = document.createElement("button");
		trigger.type = "button";
		trigger.className = "field-select-trigger";
		// combobox, so screen readers announce the chosen value as well as the label.
		trigger.setAttribute("role", "combobox");
		trigger.setAttribute("aria-haspopup", "listbox");
		trigger.setAttribute("aria-expanded", "false");
		trigger.setAttribute("aria-controls", listId);
		if (ariaLabel) trigger.setAttribute("aria-label", ariaLabel);

		const list = document.createElement("ul");
		list.className = "field-select-list";
		list.id = listId;
		list.setAttribute("role", "listbox");
		list.hidden = true;

		Array.from(nativeSelect.options).forEach((opt) => {
			list.appendChild(createFieldSelectOption(nativeSelect, opt));
		});

		trigger.addEventListener("click", (e) => {
			e.stopPropagation();
			if (wrap.classList.contains("is-open")) {
				closeAllFieldSelects();
			} else {
				openFieldSelect(wrap);
			}
		});
		trigger.addEventListener("keydown", (e) => onFieldSelectKeydown(e, wrap));
		// Firefox clicks a button when Space is released, which would reopen the menu after choosing.
		trigger.addEventListener("keydown", (e) => {
			wrap._ignoreSpaceUp = e.key === " " && e.defaultPrevented;
		});
		trigger.addEventListener("keyup", (e) => {
			if (e.key === " " && wrap._ignoreSpaceUp) e.preventDefault();
			wrap._ignoreSpaceUp = false;
		});
		trigger.addEventListener("mousedown", (e) => e.stopPropagation());
		pointLabelAt(nativeSelect, trigger);

		wrap.appendChild(trigger);
		wrap.appendChild(list);
		syncFieldSelect(nativeSelect);
	}

	function enhanceAllSelects() {
		document.querySelectorAll("select").forEach((sel) => {
			if (!sel.closest(".field-select")) enhanceSelect(sel);
		});
	}

	function syncAllFieldSelects() {
		document.querySelectorAll("select.field-select-native").forEach(syncFieldSelect);
	}

	const FIELD_DATE_MONTHS = [
		"January",
		"February",
		"March",
		"April",
		"May",
		"June",
		"July",
		"August",
		"September",
		"October",
		"November",
		"December",
	];
	const FIELD_DATE_WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

	function localDateFromIso(iso) {
		const parts = issueDateParts(iso);
		if (!parts) return null;
		return new Date(Number(parts.yyyy), Number(parts.mm) - 1, Number(parts.dd));
	}

	function mondayIndex(date) {
		const d = date.getDay();
		return d === 0 ? 6 : d - 1;
	}

	function closeAllFieldDates() {
		document.querySelectorAll(".field-date.is-open").forEach((wrap) => {
			hideMenu(
				wrap,
				wrap.querySelector(".field-date-panel"),
				wrap.querySelector(".field-date-trigger"),
			);
		});
	}

	function openFieldDate(wrap) {
		closeAllMenus();
		const trigger = wrap.querySelector(".field-date-trigger");
		const panel = wrap.querySelector(".field-date-panel");
		const nativeInput = wrap.querySelector(".field-date-native");
		if (!trigger || !panel || !nativeInput) return;
		const selected = localDateFromIso(nativeInput.value);
		wrap._viewDate = selected
			? new Date(selected.getFullYear(), selected.getMonth(), 1)
			: new Date(new Date().getFullYear(), new Date().getMonth(), 1);
		renderFieldDatePanel(wrap, nativeInput);
		placeMenu(panel, trigger, 264);
		wrap.classList.add("is-open");
		trigger.setAttribute("aria-expanded", "true");
	}

	function syncFieldDate(nativeInput) {
		const wrap = nativeInput.closest(".field-date");
		if (!wrap) return;
		const trigger = wrap.querySelector(".field-date-trigger");
		const display = formatIssueDateForDisplay(nativeInput.value);
		if (trigger) trigger.textContent = display === "—" ? "Select date" : display;
		if (wrap.classList.contains("is-open")) renderFieldDatePanel(wrap, nativeInput);
	}

	function renderFieldDatePanel(wrap, nativeInput) {
		const panel = wrap.querySelector(".field-date-panel");
		if (!panel) return;
		const view = wrap._viewDate || new Date();
		const year = view.getFullYear();
		const month = view.getMonth();
		const selectedIso = nativeInput.value.trim();
		const today = todayIso();

		const header = document.createElement("div");
		header.className = "field-date-header";

		const prev = document.createElement("button");
		prev.type = "button";
		prev.className = "field-date-nav";
		prev.setAttribute("aria-label", "Previous month");
		prev.innerHTML = '<span class="opacity-25">[</span>&lt;<span class="opacity-25">]</span>';
		prev.addEventListener("click", (e) => {
			e.stopPropagation();
			wrap._viewDate = new Date(year, month - 1, 1);
			renderFieldDatePanel(wrap, nativeInput);
			panel.querySelector('[aria-label="Previous month"]').focus({ preventScroll: true });
		});

		const caption = document.createElement("span");
		caption.className = "field-date-caption";
		caption.textContent = `${FIELD_DATE_MONTHS[month]} ${year}`;

		const next = document.createElement("button");
		next.type = "button";
		next.className = "field-date-nav";
		next.setAttribute("aria-label", "Next month");
		next.innerHTML = '<span class="opacity-25">[</span>&gt;<span class="opacity-25">]</span>';
		next.addEventListener("click", (e) => {
			e.stopPropagation();
			wrap._viewDate = new Date(year, month + 1, 1);
			renderFieldDatePanel(wrap, nativeInput);
			panel.querySelector('[aria-label="Next month"]').focus({ preventScroll: true });
		});

		header.appendChild(prev);
		header.appendChild(caption);
		header.appendChild(next);

		const weekdays = document.createElement("div");
		weekdays.className = "field-date-weekdays";
		weekdays.setAttribute("aria-hidden", "true");
		for (const label of FIELD_DATE_WEEKDAYS) {
			const span = document.createElement("span");
			span.textContent = label;
			weekdays.appendChild(span);
		}

		const grid = document.createElement("div");
		grid.className = "field-date-grid";
		grid.setAttribute("role", "grid");

		const firstOfMonth = new Date(year, month, 1);
		const leading = mondayIndex(firstOfMonth);
		const daysThisMonth = new Date(year, month + 1, 0).getDate();
		const daysPrevMonth = new Date(year, month, 0).getDate();
		const totalCells = Math.ceil((leading + daysThisMonth) / 7) * 7;

		for (let i = 0; i < totalCells; i++) {
			let dayNum;
			let cellYear = year;
			let cellMonth = month;
			let outside = false;

			if (i < leading) {
				dayNum = daysPrevMonth - leading + i + 1;
				cellMonth = month - 1;
				if (cellMonth < 0) {
					cellMonth = 11;
					cellYear = year - 1;
				}
				outside = true;
			} else if (i >= leading + daysThisMonth) {
				dayNum = i - leading - daysThisMonth + 1;
				cellMonth = month + 1;
				if (cellMonth > 11) {
					cellMonth = 0;
					cellYear = year + 1;
				}
				outside = true;
			} else {
				dayNum = i - leading + 1;
			}

			const iso = isoFromLocalDate(new Date(cellYear, cellMonth, dayNum));
			const btn = document.createElement("button");
			btn.type = "button";
			btn.className = "field-date-day";
			btn.textContent = String(dayNum);
			btn.dataset.iso = iso;
			if (outside) btn.classList.add("is-outside");
			if (iso === today) btn.classList.add("is-today");
			if (iso === selectedIso) btn.classList.add("is-selected");
			btn.addEventListener("click", (e) => {
				e.stopPropagation();
				nativeInput.value = iso;
				syncFieldDate(nativeInput);
				closeAllFieldDates();
				wrap.querySelector(".field-date-trigger").focus({ preventScroll: true });
				nativeInput.dispatchEvent(new Event("change", { bubbles: true }));
			});
			grid.appendChild(btn);
		}

		const footer = document.createElement("div");
		footer.className = "field-date-footer";
		const todayBtn = document.createElement("button");
		todayBtn.type = "button";
		todayBtn.className = "field-date-today";
		todayBtn.textContent = "Today";
		todayBtn.addEventListener("click", (e) => {
			e.stopPropagation();
			const today = new Date();
			nativeInput.value = isoFromLocalDate(today);
			wrap._viewDate = new Date(today.getFullYear(), today.getMonth(), 1);
			syncFieldDate(nativeInput);
			closeAllFieldDates();
			wrap.querySelector(".field-date-trigger").focus({ preventScroll: true });
			nativeInput.dispatchEvent(new Event("change", { bubbles: true }));
		});
		footer.appendChild(todayBtn);

		panel.replaceChildren(header, weekdays, grid, footer);
	}

	function enhanceDateInput(nativeInput) {
		if (nativeInput.closest(".field-date")) return;
		ensureFieldSelectListeners();

		const wrap = document.createElement("div");
		wrap.className = "field-date";
		const panelId = `field-date-panel-${Math.random().toString(36).slice(2, 9)}`;
		const inputId = nativeInput.id;

		nativeInput.parentNode.insertBefore(wrap, nativeInput);
		wrap.appendChild(nativeInput);
		nativeInput.classList.add("field-date-native");
		nativeInput.tabIndex = -1;
		nativeInput.setAttribute("aria-hidden", "true");
		nativeInput.readOnly = true;

		const trigger = document.createElement("button");
		trigger.type = "button";
		trigger.className = "field-date-trigger field-select-trigger";
		trigger.setAttribute("aria-haspopup", "dialog");
		trigger.setAttribute("aria-expanded", "false");
		trigger.setAttribute("aria-controls", panelId);
		if (inputId) {
			trigger.id = inputId;
			nativeInput.removeAttribute("id");
		}

		const panel = document.createElement("div");
		panel.className = "field-date-panel";
		panel.id = panelId;
		panel.setAttribute("role", "dialog");
		panel.setAttribute("aria-label", "Choose issue date");
		panel.hidden = true;

		trigger.addEventListener("click", (e) => {
			e.stopPropagation();
			if (wrap.classList.contains("is-open")) {
				closeAllFieldDates();
			} else {
				openFieldDate(wrap);
			}
		});
		trigger.addEventListener("mousedown", (e) => e.stopPropagation());
		panel.addEventListener("mousedown", (e) => e.stopPropagation());
		panel.addEventListener("keydown", (e) => {
			if (e.key !== "Escape") return;
			closeAllFieldDates();
			trigger.focus({ preventScroll: true });
		});

		wrap.appendChild(trigger);
		wrap.appendChild(panel);
		syncFieldDate(nativeInput);
	}

	function enhanceAllDateInputs() {
		document.querySelectorAll('input[data-path="issueDate"]').forEach((inp) => {
			if (!inp.closest(".field-date")) enhanceDateInput(inp);
		});
	}

	function syncAllFieldDates() {
		document.querySelectorAll("input.field-date-native").forEach(syncFieldDate);
	}

	const els = {
		historyBody: () => document.getElementById("history-body"),
		activeId: () => document.getElementById("active-id"),
		invoiceRoot: () => document.getElementById("invoice"),
		lineBody: () => document.getElementById("line-items-body"),
		outSub: () => document.getElementById("out-subtotal"),
		outTax: () => document.getElementById("out-tax"),
		outDiscount: () => document.getElementById("out-discount"),
		outTotal: () => document.getElementById("out-total"),
	};

	const HISTORY_PAGE = 20;
	let historyLimit = HISTORY_PAGE;

	/** The latest invoices up to the limit, plus the open one if it's further down. */
	function visibleRecords() {
		const shown = state.records.slice(0, historyLimit);
		const active = getActiveRecord();
		if (active && !shown.includes(active)) shown.push(active);
		return shown;
	}

	function updateHistoryMore(shown) {
		const more = document.getElementById("btn-history-more");
		const count = document.getElementById("history-count");
		if (more) more.hidden = shown >= state.records.length;
		if (count) count.textContent = `(${shown} of ${state.records.length})`;
	}

	function showMoreHistory() {
		historyLimit += HISTORY_PAGE;
		renderHistoryOnly();
	}

	/** Nothing to lose: Ada's untouched example, or an invoice nobody has filled in. */
	function isDisposable(inv) {
		if (isExample(inv)) return true;
		return clientName(inv) === "—" && !inv.invoiceId.trim() && !inv.subject.trim() && !calcTotals(inv).total;
	}

	/** What the reminder should say, or "" when there's nothing new to back up or it's been under a week. */
	function backupReminderText(records, lastBackupAt, now) {
		const last = lastBackupAt ? new Date(lastBackupAt).getTime() : 0;
		const days = Math.floor((now - last) / 86400000);
		if (last && days < 7) return "";
		if (!records.some((r) => new Date(r.updatedAt).getTime() > last && !isDisposable(r.invoice))) return "";
		if (!last) return "Not backed up yet.";
		const [n, unit] = days < 61 ? [Math.floor(days / 7), "week"] : [Math.floor(days / 30.4), "month"];
		return `Last backup ${n} ${unit}${n === 1 ? "" : "s"} ago.`;
	}

	function updateBackupReminder() {
		const el = document.getElementById("backup-reminder");
		const textEl = document.getElementById("backup-reminder-text");
		if (!el || !textEl) return;
		const text = backupReminderText(state.records, loadBackupLog().at(-1)?.at, Date.now());
		textEl.textContent = text;
		el.hidden = !text;
	}

	function renderHistoryOnly() {
		loadUserConfig();
		sortRecords();
		updateBackupReminder();
		const tbody = els.historyBody();
		if (!tbody) return;
		tbody.replaceChildren();

		const records = visibleRecords();
		updateHistoryMore(records.length);
		for (const r of records) {
			const row = document.createElement("tr");
			row.dataset.recordId = r.recordId;
			const isActive = r.recordId === state.activeId;
			if (isActive) row.classList.add("is-active");
			row.addEventListener("click", (e) => onRowClick(e, r.recordId));

			const { total } = calcTotals(r.invoice);
			const cur = invoiceCurrency(r.invoice);

			const tdClient = document.createElement("td");
			tdClient.className = "col-client";
			const openBtn = document.createElement("button");
			openBtn.type = "button";
			openBtn.className = "row-open";
			openBtn.setAttribute(
				"aria-label",
				["Open " + clientName(r.invoice), r.invoice.invoiceId].filter(Boolean).join(", "),
			);
			if (isActive) openBtn.setAttribute("aria-current", "true");
			openBtn.textContent = clientName(r.invoice);
			tdClient.appendChild(openBtn);

			const tdSub = document.createElement("td");
			tdSub.textContent = r.invoice.subject || "—";
			tdSub.className = "col-subject";

			const tdId = document.createElement("td");
			tdId.textContent = r.invoice.invoiceId || "—";
			tdId.className = "col-id";

			const tdDate = document.createElement("td");
			tdDate.textContent = formatIssueDateForDisplay(r.invoice.issueDate);
			tdDate.className = "col-date";

			const tdStat = document.createElement("td");
			tdStat.className = "col-status";
			const sel = document.createElement("select");
			sel.setAttribute("aria-label", "Status for " + (r.invoice.invoiceId || "invoice"));
			for (const opt of ["draft", "sent", "paid"]) {
				const o = document.createElement("option");
				o.value = opt;
				o.textContent = formatStatusLabel(opt);
				if (r.status === opt) o.selected = true;
				sel.appendChild(o);
			}
			sel.addEventListener("change", () => {
				updateStatus(r.recordId, sel.value);
			});
			tdStat.appendChild(sel);

			const tdCur = document.createElement("td");
			tdCur.className = "col-currency";
			tdCur.textContent = cur;

			const tdAmt = document.createElement("td");
			tdAmt.className = "col-amount num";
			tdAmt.textContent = formatMoney(total, cur);

			const tdAct = document.createElement("td");
			tdAct.className = "col-actions";
			const wrap = document.createElement("div");
			wrap.className = "row-actions";
			const dupBtn = document.createElement("button");
			dupBtn.type = "button";
			dupBtn.className = "small";
			dupBtn.textContent = "Duplicate";
			dupBtn.setAttribute("aria-label", "Duplicate invoice");
			dupBtn.addEventListener("click", () => duplicateRecord(r.recordId));
			const delBtn = document.createElement("button");
			delBtn.type = "button";
			delBtn.className = "small";
			delBtn.textContent = "Delete";
			delBtn.addEventListener("click", () => deleteRecord(r.recordId));
			wrap.appendChild(dupBtn);
			wrap.appendChild(delBtn);
			tdAct.appendChild(wrap);

			row.append(tdClient, tdSub, tdId, tdDate, tdStat, tdCur, tdAmt, tdAct);
			tbody.appendChild(row);
		}
		enhanceAllSelects();
	}

	function getInvoice() {
		const r = getActiveRecord();
		return r ? r.invoice : null;
	}

	function setPath(obj, path, value) {
		const parts = path.split(".");
		let cur = obj;
		for (let i = 0; i < parts.length - 1; i++) {
			const p = parts[i];
			if (!cur[p]) cur[p] = {};
			cur = cur[p];
		}
		cur[parts[parts.length - 1]] = value;
	}

	function readFormIntoInvoice() {
		const inv = getInvoice();
		if (!inv) return;

		document.querySelectorAll("[data-path]").forEach((el) => {
			const path = el.getAttribute("data-path");
			if (path === "taxRate") {
				inv.taxRate = Number(el.value) || 0;
				return;
			}
			if (path === "discount") {
				const v = el.value.trim();
				inv.discount = v === "" ? null : Number(v);
				return;
			}
			if (path === "currency") {
				inv.currency = sanitizeInvoiceCurrency(el.value);
				return;
			}
			setPath(inv, path, el.value);
		});

		const body = els.lineBody();
		if (body) {
			const rows = Array.from(body.querySelectorAll("tr[data-line-index]"));
			rows.sort(
				(a, b) =>
					Number(a.getAttribute("data-line-index")) - Number(b.getAttribute("data-line-index")),
			);
			inv.items = rows.map((tr) => ({
				type: tr.querySelector('[data-field="type"]')?.value ?? "",
				description: tr.querySelector('[data-field="description"]')?.value ?? "",
				quantity: Number(tr.querySelector('[data-field="quantity"]')?.value) || 0,
				unitPrice: Number(tr.querySelector('[data-field="unitPrice"]')?.value) || 0,
				amount: 0,
			}));
			if (inv.items.length === 0) inv.items.push(emptyLineItem());
		}
	}

	function fillFormFromInvoice() {
		const inv = getInvoice();
		if (!inv) return;

		document.querySelectorAll("[data-path]").forEach((el) => {
			const path = el.getAttribute("data-path");
			if (path === "taxRate") {
				el.value = String(inv.taxRate ?? 0);
				return;
			}
			if (path === "discount") {
				el.value = inv.discount !== null && inv.discount !== undefined ? String(inv.discount) : "";
				return;
			}
			if (path === "currency") {
				setCurrencySelect(el, invoiceCurrency(inv));
				return;
			}
			const parts = path.split(".");
			let cur = inv;
			for (const p of parts) {
				cur = cur && cur[p];
			}
			el.value = cur == null ? "" : String(cur);
		});

		renderLineEditors();
		syncAllFieldSelects();
		syncAllFieldDates();
	}

	/** Keep 1Password, LastPass and Bitwarden off fields that aren't the sender's own details. index.html does the same. */
	function ignoreAutofill(input) {
		input.setAttribute("data-1p-ignore", "");
		input.setAttribute("data-lpignore", "true");
		input.setAttribute("data-bwignore", "");
	}

	function renderLineEditors() {
		const inv = getInvoice();
		const body = els.lineBody();
		if (!inv || !body) return;
		body.replaceChildren();
		inv.items.forEach((item, index) => {
			const tr = document.createElement("tr");
			tr.setAttribute("data-line-index", String(index));

			const tdType = document.createElement("td");
			tdType.className = "col-type";
			tdType.dataset.label = "Type";
			const inType = document.createElement("input");
			ignoreAutofill(inType);
			inType.type = "text";
			inType.setAttribute("data-field", "type");
			inType.setAttribute("aria-label", `Row ${index + 1} type`);
			inType.value = item.type;
			tdType.appendChild(inType);

			const tdDesc = document.createElement("td");
			tdDesc.className = "col-desc";
			tdDesc.dataset.label = "Description";
			const inDesc = document.createElement("input");
			ignoreAutofill(inDesc);
			inDesc.type = "text";
			inDesc.setAttribute("data-field", "description");
			inDesc.setAttribute("aria-label", `Row ${index + 1} description`);
			inDesc.value = item.description;
			tdDesc.appendChild(inDesc);

			const tdQty = document.createElement("td");
			tdQty.className = "col-qty";
			tdQty.dataset.label = "Qty";
			const inQty = document.createElement("input");
			ignoreAutofill(inQty);
			inQty.setAttribute("aria-label", `Row ${index + 1} quantity`);
			inQty.inputMode = "decimal";
			inQty.type = "number";
			inQty.min = "0";
			inQty.step = "any";
			inQty.setAttribute("data-field", "quantity");
			inQty.value = String(item.quantity);
			tdQty.appendChild(inQty);

			const tdPrice = document.createElement("td");
			tdPrice.className = "col-price";
			tdPrice.dataset.label = "Unit";
			const inPrice = document.createElement("input");
			ignoreAutofill(inPrice);
			inPrice.setAttribute("aria-label", `Row ${index + 1} unit price`);
			inPrice.inputMode = "decimal";
			inPrice.type = "number";
			inPrice.min = "0";
			inPrice.step = "any";
			inPrice.setAttribute("data-field", "unitPrice");
			inPrice.value = String(item.unitPrice);
			tdPrice.appendChild(inPrice);

			const tdAmt = document.createElement("td");
			tdAmt.className = "col-amt";
			tdAmt.dataset.label = "Amount";
			const q0 = Number(inQty.value) || 0;
			const p0 = Number(inPrice.value) || 0;
			tdAmt.textContent = formatMoney(round2(q0 * p0), invoiceCurrency(inv));

			tr.append(tdType, tdDesc, tdQty, tdPrice, tdAmt);
			body.appendChild(tr);
		});

		body.querySelectorAll("input").forEach((inp) => {
			inp.addEventListener("input", onEditorInput);
		});
	}

	function onEditorInput() {
		readFormIntoInvoice();
		touchActive();
		updateToolbarRecord();
		updateTotalsDisplay();
		renderInvoicePreview();
		renderLineAmountCells();
		schedulePersist();
	}

	function renderLineAmountCells() {
		const inv = getInvoice();
		const body = els.lineBody();
		if (!inv || !body) return;
		recalcLineItems(inv);
		body.querySelectorAll("tr[data-line-index]").forEach((tr) => {
			const idx = Number(tr.getAttribute("data-line-index"));
			const item = inv.items[idx];
			const amtCell = tr.querySelector(".col-amt");
			if (item && amtCell) amtCell.textContent = formatMoney(item.amount, invoiceCurrency(inv));
		});
	}

	function updateTotalsDisplay() {
		const inv = getInvoice();
		if (!inv) return;
		const { subtotal, tax, discount, total } = calcTotals(inv);
		const os = els.outSub();
		const ot = els.outTax();
		const od = els.outDiscount();
		const ou = els.outTotal();
		const cur = invoiceCurrency(inv);
		if (os) os.textContent = formatMoney(subtotal, cur);
		if (ot) ot.textContent = formatMoney(tax, cur);
		if (od) od.textContent = formatDiscountLine(discount, cur);
		if (ou) ou.textContent = formatAmountDueLine(total, cur);
		const hint = document.getElementById("discount-currency");
		if (hint) hint.textContent = `(${cur})`;
	}

	function escapeHtml(s) {
		return String(s)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;");
	}

	/** Multiline party block for the preview. */
	function partyLinesToHtml(plain) {
		if (!String(plain).trim()) return "";
		return String(plain)
			.split("\n")
			.map((line) => escapeHtml(line))
			.join("<br>");
	}

	function renderNotesHtml(markdown) {
		const src = String(markdown ?? "").trim();
		if (!src) return "";
		try {
			if (typeof marked !== "undefined" && typeof DOMPurify !== "undefined") {
				const raw = marked.parse(src, { breaks: true, gfm: true });
				return DOMPurify.sanitize(raw);
			}
		} catch (_) {
			/* fall through */
		}
		return "<p>" + escapeHtml(markdown).replace(/\n/g, "<br>") + "</p>";
	}

	/** Footer and initials come from Settings. Ada's invoices keep hers until the sender changes. */
	function footerFor(inv) {
		return (isFromAda(inv) ? sampleFooter : config.footer).trim();
	}

	function initialsFor(inv) {
		return (isFromAda(inv) ? sampleInitials : config.initials).trim();
	}

	function isFromAda(inv) {
		return formatParty(inv.from) === formatParty(sampleInvoice.from);
	}

	function renderInvoicePreview() {
		readFormIntoInvoice();
		const root = els.invoiceRoot();
		const inv = getInvoice();
		if (!root || !inv) {
			if (root) root.innerHTML = "";
			return;
		}

		const { subtotal, tax, discount, total } = calcTotals(inv);
		const cur = invoiceCurrency(inv);
		const footer = footerFor(inv);
		const initials = initialsFor(inv);
		const footerHtml =
			(initials ? `<span class="inv-footer-mark">${escapeHtml(initials)}</span> ` : "") + partyLinesToHtml(footer);
		const discountRow =
			discount > 0
				? `<div class="inv-row"><span>Discount</span><span class="inv-totals-num">${escapeHtml(formatDiscountLine(discount, cur))}</span></div>`
				: "";

		const fromHtml = partyLinesToHtml(formatParty(inv.from));
		const toHtml = partyLinesToHtml(formatParty(inv.to));

		const rows = inv.items
			.map(
				(it) =>
					`<tr>
          <td>${escapeHtml(it.type)}</td>
          <td>${escapeHtml(it.description)}</td>
          <td class="right">${escapeHtml(String(it.quantity))}</td>
          <td class="right">${escapeHtml(formatMoney(Number(it.unitPrice) || 0, cur))}</td>
          <td class="right">${escapeHtml(formatMoney(it.amount, cur))}</td>
        </tr>`,
			)
			.join("");

		root.innerHTML = `
      <div class="inv-body">
      <h1 class="inv-title">INVOICE</h1>
      <div class="inv-columns">
        <div class="inv-block">
          <h2>From</h2>
          <p>${fromHtml || "—"}</p>
        </div>
        <div class="inv-block">
          <h2>To</h2>
          <p>${toHtml || "—"}</p>
        </div>
      </div>
      <dl class="inv-meta">
        <dt>Invoice ID</dt><dd>${escapeHtml(inv.invoiceId || "—")}</dd>
        <dt>Issue date</dt><dd>${escapeHtml(formatIssueDateForDisplay(inv.issueDate))}</dd>
        <dt>Due</dt><dd>${escapeHtml(inv.dueDate || "—")}</dd>
      </dl>
      <p class="inv-subject">${escapeHtml(inv.subject || "")}</p>
      <table class="inv-table">
        <colgroup>
          <col class="col-type" />
          <col class="col-desc" />
          <col class="col-qty" />
          <col class="col-unit" />
          <col class="col-amt" />
        </colgroup>
        <thead>
          <tr>
            <th>Item type</th>
            <th>Description</th>
            <th class="right">Qty</th>
            <th class="right">Unit price</th>
            <th class="right">Amount</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <div class="inv-totals-wrap">
        <div class="inv-totals">
          <div class="inv-row"><span>Subtotal</span><span class="inv-totals-num">${escapeHtml(formatMoney(subtotal, cur))}</span></div>
          <div class="inv-row"><span>Tax</span><span class="inv-totals-num">${escapeHtml(formatMoney(tax, cur))}</span></div>
          ${discountRow}
          <div class="inv-row total"><span>Amount due</span><span class="inv-totals-num">${escapeHtml(formatAmountDueLine(total, cur))}</span></div>
        </div>
      </div>
      ${
				inv.notes && inv.notes.trim()
					? `<div class="inv-notes"><div class="inv-notes-body">${renderNotesHtml(inv.notes)}</div></div>`
					: ""
			}
      </div>
      ${footerHtml ? `<p class="inv-footer">${footerHtml}</p>` : ""}
    `;
	}

	function wireFormPaths() {
		document.querySelectorAll("[data-path]").forEach((el) => {
			el.addEventListener("input", onEditorInput);
			el.addEventListener("change", onEditorInput);
		});
	}

	function addLine() {
		const inv = getInvoice();
		if (!inv) return;
		readFormIntoInvoice();
		inv.items.push(emptyLineItem());
		touchActive();
		renderAll();
		schedulePersist();
	}

	function removeLine() {
		const inv = getInvoice();
		if (!inv) return;
		readFormIntoInvoice();
		if (inv.items.length <= 1) return;
		inv.items.pop();
		touchActive();
		renderAll();
		schedulePersist();
	}

	/** Safe base name for the PDF file (and the print window, via document.title). */
	function printPdfFilename(invoiceId) {
		const raw = String(invoiceId ?? "").trim();
		const safe = raw
			.replace(/[\\/:*?"<>|]/g, "-")
			.replace(/\s+/g, " ")
			.trim();
		return safe || "invoice";
	}

	function downloadBlob(blob, filename) {
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = filename;
		link.click();
		// Safari can still be reading the file, so clean up later.
		setTimeout(() => URL.revokeObjectURL(url), 60000);
	}

	/** Everything pdf.js needs, already formatted the same way as the preview. */
	function pdfData(inv) {
		const { subtotal, tax, discount, total } = calcTotals(inv);
		const cur = invoiceCurrency(inv);
		const totals = [
			["Subtotal", formatMoney(subtotal, cur)],
			["Tax", formatMoney(tax, cur)],
		];
		if (discount > 0) totals.push(["Discount", formatDiscountLine(discount, cur)]);
		totals.push(["Amount due", formatAmountDueLine(total, cur)]);
		const notes = document.createElement("template");
		notes.innerHTML = renderNotesHtml(inv.notes);
		return {
			title: printPdfFilename(inv.invoiceId),
			black: config.pdfColour === "black",
			from: formatParty(inv.from),
			to: formatParty(inv.to),
			invoiceId: inv.invoiceId,
			issueDate: formatIssueDateForDisplay(inv.issueDate),
			dueDate: inv.dueDate,
			subject: inv.subject,
			items: inv.items.map((it) => ({
				type: it.type,
				description: it.description,
				quantity: it.quantity,
				unitPrice: formatMoney(Number(it.unitPrice) || 0, cur),
				amount: formatMoney(it.amount, cur),
			})),
			totals,
			notesRoot: notes.content,
			footer: footerFor(inv),
			initials: initialsFor(inv),
		};
	}

	/** Download the PDF. If it can't be built (see pdf.js), use the print window instead. */
	async function exportPDF() {
		const btn = document.getElementById("btn-export");
		if (btn?.disabled) return;
		readFormIntoInvoice();
		renderInvoicePreview();
		const inv = getInvoice();
		if (!inv) return;
		const filename = printPdfFilename(inv.invoiceId) + ".pdf";
		if (btn) btn.disabled = true;
		setSaveStatus("Exporting");
		try {
			downloadBlob(await window.abcpdfExport.createBlob(pdfData(inv)), filename);
			setSaveStatus("Exported");
		} catch (err) {
			console.warn("ABC.PDF: using the print window.", err);
			setSaveStatus("");
			printInvoice(filename.replace(/\.pdf$/, ""));
		} finally {
			if (btn) btn.disabled = false;
		}
	}

	function printInvoice(title) {
		const prevTitle = document.title;
		document.title = title;
		const restoreTitle = () => {
			document.title = prevTitle;
		};
		window.addEventListener("afterprint", restoreTitle, { once: true });
		// Chrome can shift print layout if the page is scrolled when printing.
		window.scrollTo(0, 0);
		window.print();
	}

	const BACKUP_SCHEMA = "abcpdf_invoices_backup";

	function formatBackupLogTime(date) {
		return new Intl.DateTimeFormat(undefined, {
			day: "numeric",
			month: "short",
			year: "numeric",
			hour: "numeric",
			minute: "2-digit",
		}).format(date);
	}

	function loadBackupLog() {
		try {
			const raw = localStorage.getItem(BACKUP_LOG_KEY);
			if (!raw) return [];
			const data = JSON.parse(raw);
			if (!Array.isArray(data)) return [];
			return data.map(normalizeLogEntry).filter(Boolean);
		} catch {
			return [];
		}
	}

	function normalizeLogEntry(entry) {
		if (!entry || typeof entry !== "object") return null;
		const at = entry.at || entry.downloadedAt;
		if (typeof at !== "string") return null;
		const type = entry.type === "restore" ? "restore" : "download";
		if (typeof entry.filename !== "string" || !entry.filename.trim()) return null;
		const count = Number(entry.count);
		if (!Number.isFinite(count) || count < 1) return null;
		return { type, count, filename: entry.filename, at };
	}

	function saveBackupLog(entries) {
		try {
			localStorage.setItem(BACKUP_LOG_KEY, JSON.stringify(entries));
		} catch (_) {
			/* log is a nicety; ignore storage errors */
		}
	}

	function backupLogInvoicePhrase(count) {
		const n = Number(count);
		const word = n === 1 ? "invoice" : "invoices";
		return `${n} ${word}`;
	}

	function createBackupLogSep() {
		const sep = document.createElement("span");
		sep.className = "backup-log-sep";
		sep.textContent = "/";
		return sep;
	}

	function createBackupLogMuted(text) {
		const span = document.createElement("span");
		span.className = "backup-log-muted";
		span.textContent = text;
		return span;
	}

	function renderBackupLogEntry(entry) {
		const item = document.createElement("li");
		const at = new Date(entry.at);
		const label = document.createElement("span");
		const action = entry.type === "restore" ? "Restored backup" : "Downloaded backup";

		item.setAttribute("data-glyph", entry.type === "restore" ? "↑ " : "↓ ");
		label.append(
			action,
			" ",
			createBackupLogSep(),
			" ",
			createBackupLogMuted(formatBackupLogTime(at)),
		);

		const file = document.createElement("span");
		file.className = "backup-log-file";
		const count = document.createElement("span");
		count.className = "opacity-25";
		count.textContent = `(${backupLogInvoicePhrase(entry.count)})`;
		file.append(entry.filename, " ", count);

		item.append(label, file);
		return item;
	}

	/** Only the latest few are kept and shown: enough to answer "when did I last back up?" */
	const BACKUP_LOG_MAX = 5;

	/** Entries are stored oldest first and shown newest first. */
	function renderBackupLog(entries) {
		const log = document.getElementById("backup-log");
		if (!log) return;
		// Left empty, the log and its heading are hidden (abcpdf.css).
		log.replaceChildren();
		for (const entry of entries.slice(-BACKUP_LOG_MAX).reverse()) {
			log.appendChild(renderBackupLogEntry(entry));
		}
	}

	function pushBackupLogEntry(entry) {
		const entries = [...loadBackupLog(), entry].slice(-BACKUP_LOG_MAX);
		saveBackupLog(entries);
		renderBackupLog(entries);
		updateBackupReminder();
	}

	function appendBackupLog(filename, downloadedAt, count) {
		pushBackupLogEntry({
			type: "download",
			filename: String(filename),
			count: Number(count) || 0,
			at: (downloadedAt || new Date()).toISOString(),
		});
	}

	function appendRestoreLog(count, restoredAt, filename) {
		pushBackupLogEntry({
			type: "restore",
			filename: String(filename),
			count: Number(count) || 0,
			at: (restoredAt || new Date()).toISOString(),
		});
	}

	function setRestoreStatus(msg) {
		const el = document.getElementById("backup-restore-status");
		if (el) el.textContent = msg;
	}

	function backupFilename() {
		return `abcpdf-invoices-${todayIso()}.json`;
	}

	/** The known settings from a stored or imported object, or null if there are none. */
	function pickSettings(raw) {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
		const out = {};
		if (raw.from && typeof raw.from === "object") {
			out.from = {};
			for (const key of ["name", "company", "address"]) {
				if (raw.from[key] != null) out.from[key] = String(raw.from[key]);
			}
		}
		for (const key of ["currency", "defaultDue", "dateFormat", "pdfColour", "defaultNotes", "footer", "initials"]) {
			if (raw[key] != null) out[key] = String(raw[key]);
		}
		return Object.keys(out).length ? out : null;
	}

	function restoreSettings(settings) {
		try {
			localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...readStoredSettings(), ...settings }));
			loadUserConfig();
			return true;
		} catch (_) {
			return false;
		}
	}

	function parseBackupPayload(data) {
		if (Array.isArray(data)) return normalizeRecords(data);
		if (data && typeof data === "object" && Array.isArray(data.records)) {
			return normalizeRecords(data.records);
		}
		return null;
	}

	function downloadBackup() {
		readFormIntoInvoice();
		persistNow();

		const filename = backupFilename();
		const downloadedAt = new Date();
		const payload = {
			schema: BACKUP_SCHEMA,
			version: 1,
			exportedAt: new Date().toISOString(),
			records: state.records,
		};
		const settings = pickSettings(readStoredSettings());
		if (settings) payload.settings = settings;

		const blob = new Blob([JSON.stringify(payload, null, 2)], {
			type: "application/json",
		});
		downloadBlob(blob, filename);
		appendBackupLog(filename, downloadedAt, state.records.length);
	}

	function restoreBackupFromFile(file) {
		if (!file) return;

		const reader = new FileReader();
		reader.onload = () => {
			let data;
			try {
				data = JSON.parse(String(reader.result ?? ""));
			} catch {
				setRestoreStatus("Could not read backup: invalid JSON.");
				return;
			}

			const records = parseBackupPayload(data);
			if (!records || records.length === 0) {
				setRestoreStatus("Could not read backup: no invoices found.");
				return;
			}

			// Older backups have no settings: leave the ones in this browser alone.
			const settings = pickSettings(data.settings);
			const replaceMsg =
				(state.records.length > 0
					? `Restore ${records.length} invoice(s) from backup? This replaces the ${state.records.length} invoice(s) saved in this browser.`
					: `Restore ${records.length} invoice(s) from backup?`) +
				(settings ? " Your settings are replaced too." : "");
			if (!confirm(replaceMsg)) {
				setRestoreStatus("Restore cancelled.");
				return;
			}

			const settingsSaved = settings ? restoreSettings(settings) : true;
			state.records = records;
			sortRecords();
			state.activeId = state.records[0].recordId;
			const saved = persistNow();
			renderAll();
			if (saved) setSaveStatus("Restored");
			setRestoreStatus(settingsSaved ? "" : "Invoices restored, but settings could not be saved.");
			appendRestoreLog(records.length, new Date(), file.name);
			// Show the restored invoices, unless there's a problem to read first.
			if (settingsSaved) {
				closeModal(modalDialog());
				scrollToEditor();
			}
		};
		reader.onerror = () => {
			setRestoreStatus("Could not read backup file.");
		};
		reader.readAsText(file);
	}

	/* —— Settings modal (was settings.html / settings.js) —— */

	function readStoredSettings() {
		try {
			const raw = localStorage.getItem(SETTINGS_KEY);
			const s = raw ? JSON.parse(raw) : null;
			return s && typeof s === "object" ? s : {};
		} catch (_) {
			return {};
		}
	}

	function fillDefaultsForm() {
		loadUserConfig();
		const set = (id, value) => {
			const el = document.getElementById(id);
			if (el) el.value = value == null ? "" : String(value);
		};
		set("set-from-company", config.from.company);
		set("set-from-name", config.from.name);
		set("set-from-address", config.from.address);
		const curEl = document.getElementById("set-currency");
		if (curEl) setCurrencySelect(curEl, sanitizeInvoiceCurrency(config.currency));
		set("set-due", config.defaultDue);
		set("set-date-format", sanitizeDateFormat(config.dateFormat));
		set("set-pdf-colour", config.pdfColour);
		set("set-default-notes", config.defaultNotes);
		set("set-footer", config.footer);
		set("set-initials", config.initials);
		syncAllFieldSelects();
	}

	function setDefaultsMessage(msg) {
		const el = document.getElementById("save-msg");
		if (el) el.textContent = msg;
	}

	function saveDefaults(e) {
		e.preventDefault();
		const val = (id) => document.getElementById(id)?.value ?? "";
		const currency = sanitizeInvoiceCurrency(val("set-currency"));
		// Keep any other stored keys (e.g. monospaceFont from the original app).
		const next = {
			...readStoredSettings(),
			from: {
				name: val("set-from-name"),
				company: val("set-from-company"),
				address: val("set-from-address"),
			},
			currency,
			defaultDue: val("set-due"),
			dateFormat: sanitizeDateFormat(val("set-date-format")),
			pdfColour: sanitizePdfColour(val("set-pdf-colour")),
			defaultNotes: val("set-default-notes"),
			footer: val("set-footer"),
			initials: val("set-initials").trim(),
		};
		try {
			localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
		} catch (_) {
			setDefaultsMessage("Could not save: browser storage is unavailable.");
			return;
		}
		reloadSettingsAndRefreshDates();
		closeDefaults();
	}

	/* —— Modals (Settings + Info): native <dialog>, opened with showModal() —— */

	function openModal(dialog) {
		if (!dialog || dialog.open) return;
		if (typeof dialog.showModal === "function") dialog.showModal();
		else dialog.setAttribute("open", "");
		// showModal() focuses the first tab, which would underline it even when another is open.
		dialog.focus({ preventScroll: true });
		document.documentElement.classList.add("abcpdf-modal-open");
	}

	function closeModal(dialog) {
		if (!dialog) return;
		closeAllFieldSelects();
		if (typeof dialog.close === "function" && dialog.open) dialog.close();
		else dialog.removeAttribute("open");
		document.documentElement.classList.remove("abcpdf-modal-open");
	}

	/* One dialog (#abcpdf-modal), one panel per tab. To add a tab, add its button and panel in the HTML. */
	const MODAL_TABS = Array.from(document.querySelectorAll(".abcpdf-modal-panel"), (panel) => panel.id);

	function modalDialog() {
		return document.getElementById("abcpdf-modal");
	}

	function showModalTab(id) {
		const dialog = modalDialog();
		if (!dialog || !MODAL_TABS.includes(id)) return;
		closeAllFieldSelects();
		dialog.querySelectorAll('[role="tab"]').forEach((tab) => {
			const on = tab.dataset.tab === id;
			tab.setAttribute("aria-selected", on ? "true" : "false");
			tab.tabIndex = on ? 0 : -1;
			tab.classList.toggle("is-active", on);
		});
		MODAL_TABS.forEach((panelId) => {
			const panel = document.getElementById(panelId);
			if (panel) panel.hidden = panelId !== id;
		});
		if (id === "abcpdf-settings") {
			fillDefaultsForm();
			setDefaultsMessage("");
		}
		if (id === "abcpdf-backup") setRestoreStatus("");
	}

	function openModalTab(id) {
		showModalTab(id);
		openModal(modalDialog());
	}

	function closeDefaults() {
		closeModal(modalDialog());
	}

	/** Phones: the toolbar links open from the hamburger. */
	function wireToolbarMenu() {
		const menu = document.querySelector(".toolbar-menu");
		const btn = document.getElementById("btn-menu");
		if (!menu || !btn) return;
		const setOpen = (open) => {
			menu.classList.toggle("is-open", open);
			btn.setAttribute("aria-expanded", open ? "true" : "false");
		};
		btn.addEventListener("click", () => setOpen(!menu.classList.contains("is-open")));
		menu.addEventListener("click", (e) => {
			if (e.target.closest("a")) setOpen(false);
		});
		// pointerdown, as iOS doesn't send clicks on plain text to the document.
		document.addEventListener("pointerdown", (e) => {
			if (!menu.contains(e.target)) setOpen(false);
		});
		menu.addEventListener("focusout", (e) => {
			if (e.relatedTarget && !menu.contains(e.relatedTarget)) setOpen(false);
		});
		menu.addEventListener("keydown", (e) => {
			if (e.key !== "Escape" || !menu.classList.contains("is-open")) return;
			setOpen(false);
			btn.focus();
		});
	}

	function wireModal() {
		const dialog = modalDialog();
		if (!dialog) return;

		// Toolbar links, and links inside the modal (e.g. Settings in the Info steps).
		MODAL_TABS.forEach((id) => {
			document.querySelectorAll(`a[href="#${id}"]`).forEach((link) => {
				link.addEventListener("click", (e) => {
					e.preventDefault();
					openModalTab(id);
				});
			});
		});

		const tabs = Array.from(dialog.querySelectorAll('[role="tab"]'));
		tabs.forEach((tab, i) => {
			tab.addEventListener("click", () => showModalTab(tab.dataset.tab));
			tab.addEventListener("keydown", (e) => {
				let next = -1;
				if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
				else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
				if (next < 0) return;
				e.preventDefault();
				showModalTab(tabs[next].dataset.tab);
				tabs[next].focus();
			});
		});

		dialog.querySelectorAll("[data-close-modal]").forEach((btn) => {
			btn.addEventListener("click", () => closeModal(dialog));
		});
		// Click on the backdrop (the dialog element itself, outside the inner panel) closes it.
		// The press has to start there too, or selecting text and letting go outside would close it.
		let pressedBackdrop = false;
		dialog.addEventListener("pointerdown", (e) => {
			pressedBackdrop = e.target === dialog;
		});
		dialog.addEventListener("click", (e) => {
			if (pressedBackdrop && e.target === dialog) closeModal(dialog);
		});
		dialog.addEventListener("close", () => {
			document.documentElement.classList.remove("abcpdf-modal-open");
		});

		const hash = location.hash.slice(1);
		if (MODAL_TABS.includes(hash)) openModalTab(hash);
	}

	function wireDefaults() {
		fillDefaultsForm();
		document.getElementById("form-settings")?.addEventListener("submit", saveDefaults);
		wireToolbarMenu();
		wireModal();
	}

	/**
	 * Site header height → CSS var, and .is-stuck on the toolbar once it pins under the header.
	 * Same approach as bindFilterBarSticky() in /filing/v5/js/gallery.js (rAF + 16px hysteresis).
	 */
	function syncStickyOffset() {
		const header = document.querySelector(".page > header.info");
		const toolbar = document.querySelector(".abcpdf-toolbar");
		const root = document.documentElement;

		// 0 when the site header scrolls away instead of pinning (see "Site header" in abcpdf.css).
		const pinnedHeaderHeight = () =>
			header && getComputedStyle(header).position === "sticky" ? header.offsetHeight : 0;

		const syncSizes = () => {
			root.style.setProperty("--abcpdf-header-h", `${pinnedHeaderHeight()}px`);
			if (toolbar) root.style.setProperty("--abcpdf-toolbar-h", `${toolbar.offsetHeight}px`);
		};

		const checkStuck = () => {
			syncSizes();
			if (!toolbar) return;
			const line = pinnedHeaderHeight() + 1;
			const wasStuck = toolbar.classList.contains("is-stuck");
			const top = toolbar.getBoundingClientRect().top;
			const stuck = wasStuck ? top <= line + 16 : top <= line;
			if (stuck !== wasStuck) toolbar.classList.toggle("is-stuck", stuck);
		};

		let raf = null;
		const schedule = () => {
			if (raf != null) return;
			raf = requestAnimationFrame(() => {
				raf = null;
				checkStuck();
			});
		};

		// Header padding animates when it sticks; follow it frame by frame.
		if (typeof ResizeObserver !== "undefined") {
			const ro = new ResizeObserver(schedule);
			if (header) ro.observe(header);
			if (toolbar) ro.observe(toolbar);
		}
		window.addEventListener("scroll", schedule, { passive: true });
		window.addEventListener("resize", schedule);
		window.visualViewport?.addEventListener("resize", schedule);
		checkStuck();
	}

	/**
	 * iPhones and iPads zoom the page when a field's text is under 16px. maximum-scale=1 stops
	 * that, and iOS still allows pinch zoom. iOS only: Android would lose pinch zoom.
	 */
	function preventIosFieldZoom() {
		const isIos =
			/iPhone|iPad|iPod/.test(navigator.userAgent) ||
			(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
		const viewport = document.querySelector('meta[name="viewport"]');
		if (isIos && viewport) viewport.content += ", maximum-scale=1";
	}

	/**
	 * Phones show the preview as a whole A4 page, shrunk to fit (see .invoice-sheet at ≤640px).
	 * CSS can't divide one length by another, so work out the scale here.
	 */
	function syncSheetScale() {
		const frame = document.getElementById("sheet-frame");
		if (!frame) return;
		const A4_WIDTH = 794; // 210mm in px
		const update = () => {
			if (frame.clientWidth) frame.style.setProperty("--sheet-scale", (frame.clientWidth / A4_WIDTH).toFixed(4));
		};
		if (typeof ResizeObserver !== "undefined") new ResizeObserver(update).observe(frame);
		else window.addEventListener("resize", update);
		update();
	}

	/**
	 * Title glitch — ported from startTitleGlitch() in /building/danscii/app.js.
	 * Plays once: letters settle through random glyphs into ABC.PDF, then the loop stops.
	 */
	function startTitleGlitch() {
		const el = document.getElementById("abcpdf-title");
		if (!el) return;
		const A = "ABC.PDF";
		const POOL = "@#%*+=-:.,;'\"^~<>[]{}()/\\|ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
		const len = A.length;
		const display = [];
		const settle = [];
		const target = [];
		let settleTick = 0;

		for (let i = 0; i < len; i++) {
			display[i] = " ";
			settle[i] = 0;
			target[i] = A.charAt(i);
		}

		const glyph = () => POOL.charAt((Math.random() * POOL.length) | 0);
		const render = () => {
			el.textContent = display.join("");
		};

		function beginSettle(idx, frames) {
			target[idx] = A.charAt(idx);
			settle[idx] = frames != null ? frames : 6 + ((Math.random() * 10) | 0);
			display[idx] = glyph();
		}

		if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) {
			el.textContent = A;
			return;
		}

		// Intro: stagger each letter through random glyphs into ABC.PDF
		for (let i = 0; i < len; i++) {
			setTimeout(
				() => beginSettle(i, 10 + ((Math.random() * 12) | 0)),
				i * 110 + ((Math.random() * 60) | 0),
			);
		}

		let last = performance.now();

		function frame(now) {
			const dt = Math.min(0.05, (now - last) / 1000);
			last = now;
			let changed = false;

			// ~30fps settle updates so glyphs linger a bit longer
			settleTick += dt;
			if (settleTick >= 1 / 30) {
				settleTick = 0;
				for (let i = 0; i < len; i++) {
					if (settle[i] <= 0) continue;
					settle[i]--;
					changed = true;
					if (settle[i] === 0) display[i] = target[i];
					else if (Math.random() < 0.55) display[i] = glyph();
				}
			}

			if (changed) render();
			// Intro only: stop once every letter has settled on ABC.PDF.
			if (display.join("") === A && !settle.some((n) => n > 0)) return;
			requestAnimationFrame(frame);
		}

		render();
		requestAnimationFrame(frame);
	}

	function renderAll() {
		fillFormFromInvoice();
		updateToolbarRecord();
		updateTotalsDisplay();
		renderInvoicePreview();
		renderHistoryOnly();
	}

	function reloadSettingsAndRefreshDates() {
		loadUserConfig();
		syncAllFieldDates();
		renderHistoryOnly();
		renderInvoicePreview();
	}

	function init() {
		loadUserConfig();
		state.records = loadRecords();
		renderBackupLog(loadBackupLog());
		wireFormPaths();
		enhanceAllSelects();
		enhanceAllDateInputs();
		wireDefaults();
		syncStickyOffset();
		preventIosFieldZoom();
		syncSheetScale();
		startTitleGlitch();

		// Pick up settings changed in another tab, or after bfcache back navigation.
		window.addEventListener("pageshow", reloadSettingsAndRefreshDates);
		document.addEventListener("visibilitychange", () => {
			if (document.visibilityState === "visible") reloadSettingsAndRefreshDates();
			else flushPersist();
		});
		window.addEventListener("pagehide", flushPersist);
		window.addEventListener("storage", onStorageChange);

		if (state.records.length === 0) {
			addRecord(normalizeInvoice(sampleInvoice), "Example");
		} else {
			sortRecords();
			state.activeId = state.records[0].recordId;
			renderAll();
			showOpenStatus();
		}

		document.getElementById("btn-new")?.addEventListener("click", () => {
			newInvoice();
			scrollToEditor();
		});
		document.getElementById("btn-export")?.addEventListener("click", exportPDF);
		document.getElementById("btn-add-line")?.addEventListener("click", (e) => {
			e.preventDefault();
			addLine();
		});
		document.getElementById("btn-remove-line")?.addEventListener("click", (e) => {
			e.preventDefault();
			removeLine();
		});

		document.getElementById("btn-history-more")?.addEventListener("click", (e) => {
			e.preventDefault();
			showMoreHistory();
		});

		document.getElementById("btn-backup-reminder")?.addEventListener("click", (e) => {
			e.preventDefault();
			downloadBackup();
		});

		const backupInput = document.getElementById("backup-file-input");
		document.getElementById("btn-backup-download")?.addEventListener("click", downloadBackup);
		document.getElementById("btn-backup-restore")?.addEventListener("click", () => {
			backupInput?.click();
		});
		backupInput?.addEventListener("change", () => {
			const file = backupInput.files && backupInput.files[0];
			if (file) restoreBackupFromFile(file);
			backupInput.value = "";
		});
	}

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init);
	} else {
		init();
	}
})();
