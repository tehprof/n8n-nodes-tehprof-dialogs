import { createHmac, timingSafeEqual } from 'crypto';
import type { IDataObject } from 'n8n-workflow';

const MAX_AGE_SECONDS = 300;
// The gateway retries a delivery for about 27 hours.
const REMEMBER_SECONDS = 28 * 3600;
// ponytail: fixed cap because the list lives in workflow static data; needs an external store above this.
const REMEMBER_MAX = 5000;

/** Signature V2: HMAC-SHA256 over `timestamp.delivery_id.raw_body`, compared in constant time. */
export function verifySignature(
	raw: Buffer,
	headers: IDataObject,
	secret: string,
	now = Date.now() / 1000,
): boolean {
	const ts = String(headers['x-dialogs-timestamp'] ?? '');
	const delivery = String(headers['x-dialogs-delivery-id'] ?? '');
	if (!secret || !delivery || !/^\d+$/.test(ts)) return false;
	if (Math.abs(now - Number(ts)) > MAX_AGE_SECONDS) return false;
	const want = Buffer.from(
		'sha256=' + createHmac('sha256', secret).update(`${ts}.${delivery}.`).update(raw).digest('hex'),
	);
	// Several comma-separated values arrive while the secret is being rotated.
	return String(headers['x-dialogs-signature-v2'] ?? '')
		.split(',')
		.some((part) => {
			const got = Buffer.from(part.trim());
			return got.length === want.length && timingSafeEqual(got, want);
		});
}

/** Records the delivery id; false if it was already accepted. */
export function remember(
	seen: Record<string, number>,
	delivery: string,
	now = Math.floor(Date.now() / 1000),
): boolean {
	if (delivery in seen) return false;
	seen[delivery] = now;
	const ids = Object.keys(seen);
	for (const [index, id] of ids.entries()) {
		if (ids.length - index > REMEMBER_MAX || now - seen[id] > REMEMBER_SECONDS) delete seen[id];
	}
	return true;
}

/** WhatsApp groups only: the sender differs from the chat, or the chat id is a group JID. */
export function isGroup(message: IDataObject): boolean {
	const chat = String(message.chat_id ?? '');
	if (chat.endsWith('@g.us')) return true;
	return (
		message.chat_type === 'whatsapp' && !!message.sender_phone && message.sender_phone !== chat
	);
}

export interface MessageFilter {
	events: string[];
	ignoreGroups: boolean;
	ignoreOutgoing: boolean;
	ignoreNotices: boolean;
}

export function wantMessage(message: IDataObject, filter: MessageFilter): boolean {
	if (!filter.events.includes(String(message.event ?? 'message.created'))) return false;
	if (filter.ignoreGroups && isGroup(message)) return false;
	if (
		filter.ignoreOutgoing &&
		(message.direction !== 'incoming' || message.source !== 'customer')
	) {
		return false;
	}
	return !(filter.ignoreNotices && (message.metadata as IDataObject | undefined)?.notice);
}

/** True when another address is registered and overwriting it was not asked for. */
export function subscriptionConflict(current: string, own: string, replace: boolean): string {
	if (!current || current === own) return '';
	// A test run must never take over (and later remove) the live address of this same node.
	if (own.includes('/webhook-test/') && current === own.replace('/webhook-test/', '/webhook/')) {
		return 'The active version of this workflow is registered for this key. Deactivate the workflow before listening for a test event.';
	}
	if (replace) return '';
	return `Another webhook address is already registered for this key: ${current}. TehProf Dialogs keeps one address per key. Use a separate gateway key for this workflow, or turn on 'Replace Existing Subscription'.`;
}
