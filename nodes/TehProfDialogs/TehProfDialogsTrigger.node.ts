import type {
	IDataObject,
	IHookFunctions,
	ILoadOptionsFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { apiRequest, getChannelList } from './api';
import { remember, subscriptionConflict, verifySignature, wantMessage } from './webhook';

const SIMPLE_FIELDS = [
	'stream',
	'event',
	'message_id',
	'channel_id',
	'chat_type',
	'chat_id',
	'sender_name',
	'text',
	'content_type',
	'media_url',
	'status',
	'error',
];

async function registeredUrl(context: IHookFunctions): Promise<string> {
	const current = await apiRequest.call(context, { method: 'GET', path: '/webhook/' });
	return String(current.url ?? '');
}

export class TehProfDialogsTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'TehProf Dialogs Trigger',
		name: 'tehProfDialogsTrigger',
		icon: {
			light: 'file:../../icons/tehprofDialogs.svg',
			dark: 'file:../../icons/tehprofDialogs.dark.svg',
		},
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["streams"].join(", ")}}',
		description: 'Starts a workflow on WhatsApp, Telegram and MAX messages from TehProf Dialogs',
		defaults: { name: 'TehProf Dialogs Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'tehProfDialogsApi', required: true }],
		webhooks: [
			{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' },
		],
		properties: [
			{
				displayName:
					'A gateway key has one webhook address. The test URL and the production URL are different addresses: deactivate the workflow before listening for a test event.',
				name: 'urlNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Trigger On',
				name: 'streams',
				type: 'multiOptions',
				required: true,
				options: [
					{ name: 'Message', value: 'messages' },
					{ name: 'Message Status', value: 'statuses' },
					{ name: 'Template Update', value: 'templates' },
				],
				default: ['messages'],
			},
			{
				displayName: 'Replace Existing Subscription',
				name: 'replaceExisting',
				type: 'boolean',
				default: false,
				required: true,
				description:
					'Whether to overwrite a different webhook address already registered for this key. The other receiver stops getting events.',
			},
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				required: true,
				description:
					'Whether to return a simplified version of the response instead of the raw data',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				options: [
					{
						displayName: 'Channel Names or IDs',
						name: 'channelIds',
						type: 'multiOptions',
						typeOptions: { loadOptionsMethod: 'getChannels' },
						default: [],
						description:
							'Channels to receive events from. Leave empty for all channels of the key. Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Ignore Groups',
						name: 'ignoreGroups',
						type: 'boolean',
						default: true,
						description: 'Whether to skip messages from WhatsApp groups',
					},
					{
						displayName: 'Ignore Outgoing Messages',
						name: 'ignoreOutgoing',
						type: 'boolean',
						default: true,
						description:
							'Whether to skip everything that was not written by a customer, including replies sent by this workflow',
					},
					{
						displayName: 'Ignore Service Notices',
						name: 'ignoreNotices',
						type: 'boolean',
						default: true,
						description: 'Whether to skip service records such as unsupported message types',
					},
					{
						displayName: 'Message Events',
						name: 'messageEvents',
						type: 'multiOptions',
						options: [
							{ name: 'Created', value: 'message.created' },
							{ name: 'Deleted', value: 'message.deleted' },
							{ name: 'Updated', value: 'message.updated' },
						],
						default: ['message.created'],
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getChannels(this: ILoadOptionsFunctions) {
				return await getChannelList.call(this);
			},
		},
	};

	webhookMethods = {
		default: {
			// Always register again: it is safe for our own address and returns the current secret.
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return false;
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				const conflict = subscriptionConflict(
					await registeredUrl(this),
					url,
					this.getNodeParameter('replaceExisting') as boolean,
				);
				if (conflict) throw new NodeOperationError(this.getNode(), conflict);

				const streams = this.getNodeParameter('streams') as string[];
				const result = await apiRequest.call(this, {
					method: 'PUT',
					path: '/webhook/',
					body: {
						url,
						channel_ids: (
							((this.getNodeParameter('options', {}) as IDataObject).channelIds as
								| string[]
								| undefined) ?? []
						).map(Number),
						subscribe_messages: streams.includes('messages'),
						subscribe_statuses: streams.includes('statuses'),
						subscribe_templates: streams.includes('templates'),
					},
				});
				if (!result.hmac_secret) {
					throw new NodeOperationError(this.getNode(), 'No signing secret was returned');
				}
				this.getWorkflowStaticData('node').secret = result.hmac_secret;
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				if ((await registeredUrl(this)) === this.getNodeWebhookUrl('default')) {
					await apiRequest.call(this, { method: 'DELETE', path: '/webhook/' });
				}
				delete this.getWorkflowStaticData('node').secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const headers = this.getHeaderData() as IDataObject;
		const data = this.getWorkflowStaticData('node');

		if (!request.rawBody) await request.readRawBody();
		if (!verifySignature(request.rawBody, headers, String(data.secret ?? ''))) {
			this.getResponseObject().status(401).send('Invalid signature');
			return { noWebhookResponse: true };
		}

		const seen = (data.seen ??= {}) as Record<string, number>;
		if (!remember(seen, String(headers['x-dialogs-delivery-id']))) return {};

		const body = this.getBodyData();
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const filter = {
			events: (options.messageEvents as string[]) ?? ['message.created'],
			ignoreGroups: (options.ignoreGroups as boolean) ?? true,
			ignoreOutgoing: (options.ignoreOutgoing as boolean) ?? true,
			ignoreNotices: (options.ignoreNotices as boolean) ?? true,
		};
		const streams = this.getNodeParameter('streams') as string[];
		const simplify = this.getNodeParameter('simplify', true) as boolean;

		const items = streams.flatMap((stream) =>
			((body[stream] as IDataObject[]) ?? [])
				.filter((entry) => stream !== 'messages' || wantMessage(entry, filter))
				.map((entry) => {
					const json: IDataObject = { stream, ...entry };
					// Template updates keep all fields: their shape is not fixed by the API description.
					if (!simplify || stream === 'templates') return { json };
					return {
						json: Object.fromEntries(
							SIMPLE_FIELDS.filter((key) => key in json).map((key) => [key, json[key]]),
						) as IDataObject,
					};
				}),
		);

		return items.length ? { workflowData: [items] } : {};
	}
}
