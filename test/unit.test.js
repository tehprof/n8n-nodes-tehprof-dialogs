// Run after `n8n-node build`: node --test test/*.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { createHmac } = require('node:crypto');
const hook = require('../dist/nodes/TehProfDialogs/webhook.js');
const { TehProfDialogsTrigger } = require('../dist/nodes/TehProfDialogs/TehProfDialogsTrigger.node.js');

const SECRET = 'test-secret';
const RAW = Buffer.from('{"messages":[{"text":"Сәлем 👋"}]}');
const NOW = 1_800_000_000;

function headers(secret = SECRET, ts = NOW, prefix = '') {
	const mac = createHmac('sha256', secret).update(`${ts}.d1.`).update(RAW).digest('hex');
	return {
		'x-dialogs-timestamp': String(ts),
		'x-dialogs-delivery-id': 'd1',
		'x-dialogs-signature-v2': `${prefix}sha256=${mac}`,
	};
}
const verify = (h, raw = RAW) => hook.verifySignature(raw, h, SECRET, NOW);

test('signature', () => {
	assert.ok(verify(headers()));
	assert.ok(!verify(headers('wrong')));
	assert.ok(!verify(headers(), Buffer.from('{}')));
	assert.ok(!verify({ ...headers(), 'x-dialogs-delivery-id': 'd2' }));
	assert.ok(!verify({ ...headers(), 'x-dialogs-signature-v2': '' }));
	assert.ok(!hook.verifySignature(RAW, headers(''), '', NOW));
});

test('age limit of five minutes', () => {
	assert.ok(verify(headers(SECRET, NOW - 300)));
	assert.ok(!verify(headers(SECRET, NOW - 301)));
	assert.ok(!verify(headers(SECRET, NOW + 301)));
});

test('rotation: any of the comma-separated values may match', () => {
	assert.ok(verify(headers(SECRET, NOW, `sha256=${'0'.repeat(64)}, `)));
});

test('dedupe by delivery id, forgotten after the retry window', () => {
	const seen = {};
	assert.ok(hook.remember(seen, 'a', NOW));
	assert.ok(!hook.remember(seen, 'a', NOW + 27 * 3600));
	assert.ok(hook.remember(seen, 'b', NOW + 29 * 3600));
	assert.deepStrictEqual(Object.keys(seen), ['b']);
	for (let i = 0; i < 5100; i++) hook.remember(seen, `x${i}`, NOW + 29 * 3600);
	assert.strictEqual(Object.keys(seen).length, 5000);
});

test('message filter', () => {
	const m = {
		event: 'message.created', chat_type: 'whatsapp', chat_id: '7701', sender_phone: '7701',
		direction: 'incoming', source: 'customer', metadata: {},
	}; // prettier-ignore
	const all = { events: ['message.created'], ignoreGroups: true, ignoreOutgoing: true, ignoreNotices: true };
	assert.ok(hook.wantMessage(m, all));
	for (const change of [
		{ sender_phone: '7702' },
		{ chat_id: '1203@g.us', sender_phone: '' },
		{ direction: 'outgoing' },
		{ source: 'dialogs' },
		{ metadata: { notice: { kind: 'unsupported_type' } } },
		{ event: 'message.updated' },
	]) assert.ok(!hook.wantMessage({ ...m, ...change }, all), JSON.stringify(change)); // prettier-ignore
});

// A stand-in for the hook context: records every API call and answers GET with `current`.
function context(current, { replace = false, own = 'https://n8n.example/webhook/abc/webhook' } = {}) {
	const calls = [];
	const data = {};
	const params = { replaceExisting: replace, streams: ['messages'], options: {} };
	return {
		calls,
		data,
		getNodeWebhookUrl: () => own,
		getNodeParameter: (name) => params[name],
		getWorkflowStaticData: () => data,
		getCredentials: async () => ({ baseUrl: 'https://api.example/gw/' }),
		getNode: () => ({ name: 'Trigger', type: 'x', typeVersion: 1, parameters: {} }),
		helpers: {
			async httpRequestWithAuthentication(_type, options) {
				calls.push(options.method);
				const body = options.method === 'GET' ? { url: current } : { hmac_secret: 's' };
				return { statusCode: 200, body };
			},
		},
	};
}
const { create, delete: remove } = new TehProfDialogsTrigger().webhookMethods.default;
const OWN = 'https://n8n.example/webhook/abc/webhook';

test('activation never overwrites a foreign subscription', async () => {
	const foreign = context('https://other.example/hook');
	await assert.rejects(create.call(foreign), /already registered.*other\.example/);
	assert.deepStrictEqual(foreign.calls, ['GET']);
});

test('activation registers when free, ours, or replacing was asked for', async () => {
	for (const c of [context(''), context(OWN), context('https://other.example/h', { replace: true })]) {
		assert.ok(await create.call(c));
		assert.deepStrictEqual(c.calls, ['GET', 'PUT']);
		assert.strictEqual(c.data.secret, 's');
	}
});

test('a test run never takes over the live address, even with replace on', async () => {
	const c = context(OWN, { replace: true, own: OWN.replace('/webhook/', '/webhook-test/') });
	await assert.rejects(create.call(c), /active version/);
	assert.deepStrictEqual(c.calls, ['GET']);
});

test('deactivation removes only our own address', async () => {
	const foreign = context('https://other.example/hook');
	await remove.call(foreign);
	assert.deepStrictEqual(foreign.calls, ['GET']);
	const ours = context(OWN);
	await remove.call(ours);
	assert.deepStrictEqual(ours.calls, ['GET', 'DELETE']);
});
