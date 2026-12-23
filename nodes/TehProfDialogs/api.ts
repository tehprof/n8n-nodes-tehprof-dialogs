import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export interface ApiRequest {
	method: IHttpRequestMethods;
	path: string;
	qs?: IDataObject;
	body?: IDataObject | Buffer;
	headers?: IDataObject;
}

/** One call to the Gateway API; a non-2xx answer becomes an error that shows the API's own words. */
export async function apiRequest(
	this: IExecuteFunctions | IHookFunctions | ILoadOptionsFunctions,
	{ method, path, qs, body, headers }: ApiRequest,
): Promise<IDataObject> {
	const { baseUrl } = await this.getCredentials('tehProfDialogsApi');
	const response = (await this.helpers.httpRequestWithAuthentication.call(
		this,
		'tehProfDialogsApi',
		{
			method,
			url: `${String(baseUrl).replace(/\/+$/, '')}${path}`,
			qs,
			body,
			headers,
			json: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
		},
	)) as { statusCode: number; body: IDataObject };

	if (response.statusCode >= 200 && response.statusCode < 300) return response.body || {};

	const error = (typeof response.body === 'object' && response.body) || {};
	const details =
		error.data && Object.keys(error.data as IDataObject).length ? error.data : undefined;
	throw new NodeApiError(this.getNode(), error as JsonObject, {
		httpCode: String(response.statusCode),
		message: `TehProf Dialogs answered ${response.statusCode}: ${error.error ?? 'request refused'}`,
		description: [error.description, details && JSON.stringify(details)].filter(Boolean).join(' '),
	});
}

export async function getChannelList(this: ILoadOptionsFunctions | IExecuteFunctions) {
	const { channels = [] } = await apiRequest.call(this, { method: 'GET', path: '/channels/' });
	return (channels as IDataObject[]).map((c) => ({
		name: `${c.plain_id || c.channel_id} (${c.chat_type}, ${c.state})`,
		value: String(c.channel_id),
	}));
}
