export interface ContactForm {
	email: string;
	subject: string;
	message: string;
}

const MAX_EMAIL_LENGTH = 254;
const MAX_SUBJECT_LENGTH = 200;
const MAX_MESSAGE_LENGTH = 5000;

// Exactly one plain address: no lists, display names, quotes or line breaks.
const EMAIL_PATTERN = /^[^\s@<>(),;:"'\\[\]]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const submissions = new Map<string, number[]>();

export function parseContactForm(body: any): ContactForm | null {
	const { email, subject, message } = body ?? {};
	if (
		typeof email !== "string" ||
		typeof subject !== "string" ||
		typeof message !== "string"
	) {
		return null;
	}

	const address = email.trim();
	if (
		address.length > MAX_EMAIL_LENGTH ||
		subject.length > MAX_SUBJECT_LENGTH ||
		message.length > MAX_MESSAGE_LENGTH ||
		!EMAIL_PATTERN.test(address)
	) {
		return null;
	}

	return { email: address, subject, message };
}

export function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

/** Fills {PLACEHOLDER} fields in one pass, so user input is never treated as a placeholder or as HTML. */
export function renderTemplate(
	template: string,
	values: Record<string, string | undefined>,
): string {
	return template.replace(/\{([A-Z-]+)\}/g, (placeholder, name: string) => {
		const value = values[name];
		return value === undefined ? placeholder : escapeHtml(value);
	});
}

/** The last X-Forwarded-For entry is set by our own reverse proxy; earlier ones can be forged by the client. */
export function getClientKey(headers: Headers): string {
	return (
		headers.get("x-forwarded-for")?.split(",").pop()?.trim() ||
		headers.get("x-real-ip") ||
		"unknown"
	);
}

/** In-memory sliding window; counts per server instance and starts empty after a restart. */
export function isRateLimited(key: string, now: number = Date.now()): boolean {
	const windowStart = now - RATE_LIMIT_WINDOW_MS;
	for (const [entry, times] of submissions) {
		if (times[times.length - 1] <= windowStart) submissions.delete(entry);
	}

	const recent = (submissions.get(key) ?? []).filter((time) => time > windowStart);
	if (recent.length >= RATE_LIMIT_MAX) return true;

	recent.push(now);
	submissions.set(key, recent);
	return false;
}
