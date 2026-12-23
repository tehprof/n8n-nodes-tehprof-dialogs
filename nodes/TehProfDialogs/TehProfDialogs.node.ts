import { createHash } from 'crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeProperties,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { apiRequest, getChannelList } from './api';

const HISTORY_FIELDS = [
	'message_id',
	'chat_id',
	'direction',
	'source',
	'sender_name',
	'text',
	'content_type',
	'media_url',
	'timestamp',
	'status',
];
const ALL_HISTORY_FIELDS = [...HISTORY_FIELDS, 'channel_id', 'chat_type', 'reply_to'];

const show = (resource: string, operation?: string[]) => ({
	show: { resource: [resource], ...(operation ? { operation } : {}) },
});

const channel: INodeProperties = {
	displayName: 'Channel',
	name: 'channelId',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required: true,
	displayOptions: {
		show: { resource: ['chat', 'message', 'template'] },
		hide: { operation: ['getStatus'] },
	},
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			typeOptions: { searchListMethod: 'searchChannels' },
		},
		{ displayName: 'By ID', name: 'id', type: 'string', placeholder: 'e.g. 32' },
	],
};

const chatId: INodeProperties = {
	displayName: 'Chat ID',
	name: 'chatId',
	type: 'string',
	default: '',
	required: true,
	placeholder: 'e.g. 77015550101',
	description:
		'Customer phone, WhatsApp group ID, or account chat ID (tg:..., max:...), as received in a message event',
	displayOptions: {
		show: { resource: ['chat', 'message'] },
		hide: { operation: ['getStatus'] },
	},
};

const properties: INodeProperties[] = [
	{
		displayName: 'Resource',
		name: 'resource',
		type: 'options',
		noDataExpression: true,
		options: [
			{ name: 'Channel', value: 'channel' },
			{ name: 'Chat', value: 'chat' },
			{ name: 'Message', value: 'message' },
			{ name: 'Template', value: 'template' },
		],
		default: 'message',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: show('channel'),
		options: [
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many channels',
				description: 'Retrieve the channels (lines) of the key and their state',
			},
		],
		default: 'getAll',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: show('chat'),
		options: [
			{
				name: 'Check Allowed Messages',
				value: 'checkAllowed',
				action: 'Check allowed messages for chat',
				description: 'Check whether free text may be sent to a chat now or only a template',
			},
		],
		default: 'checkAllowed',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: show('message'),
		options: [
			{
				name: 'Get Delivery Status',
				value: 'getStatus',
				action: 'Get message delivery status',
				description: 'Retrieve the outcome of a sent message by its client message ID',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many messages',
				description: 'Retrieve the history of a chat',
			},
			{
				name: 'Send',
				value: 'send',
				action: 'Send message',
				description: 'Send a text or a file to a chat',
			},
			{
				name: 'Send Template',
				value: 'sendTemplate',
				action: 'Send template message',
				description: 'Send an approved WhatsApp template to a chat',
			},
		],
		default: 'send',
	},
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: show('template'),
		options: [
			{
				name: 'Get Many',
				value: 'getAll',
				action: 'Get many templates',
				description: 'Retrieve the WhatsApp templates of a channel',
			},
		],
		default: 'getAll',
	},
	channel,
	chatId,
	{
		displayName: 'Text',
		name: 'text',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
		displayOptions: show('message', ['send']),
		description: 'Message text, or the caption when a file is attached',
	},
	{
		displayName: 'Attach File',
		name: 'attachFile',
		type: 'boolean',
		default: false,
		displayOptions: show('message', ['send']),
		description: 'Whether to send a file from the input item',
	},
	{
		displayName: 'Input Binary Field',
		name: 'binaryProperty',
		type: 'string',
		default: 'data',
		required: true,
		displayOptions: { show: { resource: ['message'], operation: ['send'], attachFile: [true] } },
		hint: 'The name of the input field containing the file, up to 100 MB',
	},
	{
		displayName: 'Template Name',
		name: 'templateName',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'e.g. order_shipped',
		displayOptions: show('message', ['sendTemplate']),
	},
	{
		displayName: 'Language Code',
		name: 'templateLanguage',
		type: 'string',
		default: 'en',
		required: true,
		placeholder: 'e.g. en_US',
		displayOptions: show('message', ['sendTemplate']),
	},
	{
		displayName: 'Body Variables',
		name: 'bodyVariables',
		type: 'string',
		typeOptions: { multipleValues: true, multipleValueButtonText: 'Add Variable' },
		default: [],
		displayOptions: show('message', ['sendTemplate']),
		description: 'Values for {{1}}, {{2}} and so on in the template body, in order',
	},
	{
		displayName: 'Header Variables',
		name: 'headerVariables',
		type: 'string',
		typeOptions: { multipleValues: true, multipleValueButtonText: 'Add Variable' },
		default: [],
		displayOptions: show('message', ['sendTemplate']),
		description: 'Values for the variables in the template header, in order',
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add option',
		default: {},
		displayOptions: show('message', ['send', 'sendTemplate']),
		options: [
			{
				displayName: 'Client Message ID',
				name: 'clientMsgId',
				type: 'string',
				default: '',
				description:
					'Your own ID of this message, up to 128 characters. Repeating a request with the same ID does not send twice. Generated when empty.',
			},
			{
				displayName: 'Reply To Message ID',
				name: 'replyTo',
				type: 'string',
				default: '',
				description: 'ID of a message of the same chat to quote',
			},
			{
				displayName: 'Send as Video Note',
				name: 'note',
				type: 'boolean',
				default: false,
				description: 'Whether to send the attached video as a round video note',
			},
			{
				displayName: 'Send as Voice Message',
				name: 'voice',
				type: 'boolean',
				default: false,
				description: 'Whether to send the attached audio as a voice message',
			},
		],
	},
	{
		displayName: 'Client Message ID',
		name: 'clientMsgId',
		type: 'string',
		default: '',
		required: true,
		displayOptions: show('message', ['getStatus']),
		description: 'The client_msg_id returned by the send operation',
	},
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		displayOptions: show('message', ['getAll']),
		description: 'Whether to return all results or only up to a given limit',
	},
	{
		displayName: 'Limit',
		name: 'limit',
		type: 'number',
		typeOptions: { minValue: 1 },
		default: 50,
		displayOptions: { show: { resource: ['message'], operation: ['getAll'], returnAll: [false] } },
		description: 'Max number of results to return',
	},
	{
		displayName: 'Output',
		name: 'output',
		type: 'options',
		options: [
			{ name: 'Raw', value: 'raw' },
			{ name: 'Selected Fields', value: 'selected' },
			{ name: 'Simplified', value: 'simplified' },
		],
		default: 'simplified',
		displayOptions: show('message', ['getAll']),
	},
	{
		displayName: 'Fields',
		name: 'fields',
		type: 'multiOptions',
		options: ALL_HISTORY_FIELDS.map((field) => ({ name: field, value: field })),
		default: ['message_id', 'text'],
		displayOptions: {
			show: { resource: ['message'], operation: ['getAll'], output: ['selected'] },
		},
	},
];

async function send(context: IExecuteFunctions, i: number, operation: string) {
	const options = context.getNodeParameter('options', i, {}) as IDataObject;
	const body: IDataObject = {
		channel_id: context.getNodeParameter('channelId', i, '', { extractValue: true }) as string,
		chat_id: context.getNodeParameter('chatId', i) as string,
	};
	if (options.replyTo) body.reply_to = String(options.replyTo);
	let file: { data: Buffer; name: string; type: string } | undefined;

	if (operation === 'sendTemplate') {
		body.template = {
			name: context.getNodeParameter('templateName', i) as string,
			language: context.getNodeParameter('templateLanguage', i) as string,
			params: {
				body: (context.getNodeParameter('bodyVariables', i) as string[]).map(String),
				header: (context.getNodeParameter('headerVariables', i) as string[]).map(String),
			},
		};
	} else {
		body.text = context.getNodeParameter('text', i) as string;
		if (context.getNodeParameter('attachFile', i)) {
			const property = context.getNodeParameter('binaryProperty', i) as string;
			const binary = context.helpers.assertBinaryData(i, property);
			file = {
				data: await context.helpers.getBinaryDataBuffer(i, property),
				name: (binary.fileName || 'file').replace(/[\r\n"]/g, '_'),
				type: binary.mimeType || 'application/octet-stream',
			};
			if (options.voice) body.voice = true;
			if (options.note) body.note = true;
		} else if (!body.text) {
			throw new NodeOperationError(context.getNode(), "Fill in 'Text' or turn on 'Attach File'", {
				itemIndex: i,
			});
		}
	}

	// Without an ID from the user, derive one that stays the same when n8n retries this item,
	// and differs for every other run, item or content.
	const clientMsgId =
		(options.clientMsgId as string) ||
		'n8n-' +
			createHash('sha256')
				.update(
					JSON.stringify([
						context.getExecutionId(),
						context.getNode().id,
						context.getWorkflowDataProxy(i).$runIndex,
						i,
						body,
					]),
				)
				.update(file?.data ?? '')
				.digest('hex')
				.slice(0, 40);
	body.client_msg_id = clientMsgId;

	if (file) {
		const boundary = `----n8n${createHash('sha256').update(file.data).digest('hex').slice(0, 32)}`;
		const uploaded = await apiRequest.call(context, {
			method: 'POST',
			path: '/media/',
			headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
			body: Buffer.concat([
				Buffer.from(
					`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`,
				),
				file.data,
				Buffer.from(`\r\n--${boundary}--\r\n`),
			]),
		});
		body.media_url = uploaded.media_url;
		body.file_name = uploaded.file_name;
		body.file_mimetype = uploaded.file_mimetype;
	}

	const result = await apiRequest.call(context, { method: 'POST', path: '/messages/', body });
	return { ...result, client_msg_id: clientMsgId };
}

async function history(context: IExecuteFunctions, i: number): Promise<IDataObject[]> {
	const limit = (context.getNodeParameter('returnAll', i) as boolean)
		? Infinity
		: (context.getNodeParameter('limit', i) as number);
	const qs: IDataObject = {
		channel_id: context.getNodeParameter('channelId', i, '', { extractValue: true }) as string,
		chat_id: context.getNodeParameter('chatId', i) as string,
	};
	let messages: IDataObject[] = [];
	do {
		qs.limit = Math.min(200, limit - messages.length);
		const page = await apiRequest.call(context, { method: 'GET', path: '/messages/', qs });
		const found = (page.messages as IDataObject[]) ?? [];
		messages = messages.concat(found);
		qs.before_id = found.length ? page.next_before_id : '';
	} while (qs.before_id && messages.length < limit);

	const output = context.getNodeParameter('output', i) as string;
	if (output === 'raw') return messages;
	const fields =
		output === 'selected' ? (context.getNodeParameter('fields', i) as string[]) : HISTORY_FIELDS;
	return messages.map((m) => Object.fromEntries(fields.map((f) => [f, m[f]])) as IDataObject);
}

async function run(context: IExecuteFunctions, i: number): Promise<IDataObject | IDataObject[]> {
	const resource = context.getNodeParameter('resource', i) as string;
	const operation = context.getNodeParameter('operation', i) as string;
	const channelId = () =>
		context.getNodeParameter('channelId', i, '', { extractValue: true }) as string;

	if (resource === 'channel') {
		const { channels } = await apiRequest.call(context, { method: 'GET', path: '/channels/' });
		return (channels as IDataObject[]) ?? [];
	}
	if (resource === 'chat') {
		return await apiRequest.call(context, {
			method: 'GET',
			path: '/allowed/',
			qs: { channel_id: channelId(), chat_id: context.getNodeParameter('chatId', i) as string },
		});
	}
	if (resource === 'template') {
		const { templates } = await apiRequest.call(context, {
			method: 'GET',
			path: '/templates/',
			qs: { channel_id: channelId() },
		});
		return (templates as IDataObject[]) ?? [];
	}
	if (operation === 'getAll') return await history(context, i);
	if (operation === 'getStatus') {
		const id = context.getNodeParameter('clientMsgId', i) as string;
		return await apiRequest.call(context, {
			method: 'GET',
			path: `/commands/${encodeURIComponent(id)}/`,
		});
	}
	return await send(context, i, operation);
}

export class TehProfDialogs implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'TehProf Dialogs',
		name: 'tehProfDialogs',
		icon: {
			light: 'file:../../icons/tehprofDialogs.svg',
			dark: 'file:../../icons/tehprofDialogs.dark.svg',
		},
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Send and read WhatsApp, Telegram and MAX messages through TehProf Dialogs',
		defaults: { name: 'TehProf Dialogs' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'tehProfDialogsApi', required: true }],
		properties,
	};

	methods = {
		listSearch: {
			async searchChannels(this: ILoadOptionsFunctions, filter?: string) {
				const channels = await getChannelList.call(this);
				const needle = (filter ?? '').toLowerCase();
				return { results: channels.filter((c) => c.name.toLowerCase().includes(needle)) };
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const result = await run(this, i);
				returnData.push(
					...this.helpers.constructExecutionMetaData(this.helpers.returnJsonArray(result), {
						itemData: { item: i },
					}),
				);
			} catch (error) {
				if (!this.continueOnFail()) {
					// API refusals already carry the status and the API's own words.
					throw error instanceof NodeApiError
						? error
						: new NodeOperationError(this.getNode(), error, { itemIndex: i });
				}
				returnData.push({
					json: { error: error.message, description: error.description },
					pairedItem: { item: i },
				});
			}
		}

		return [returnData];
	}
}
