import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class TehProfDialogsApi implements ICredentialType {
	name = 'tehProfDialogsApi';

	displayName = 'TehProf Dialogs API';

	icon: Icon = {
		light: 'file:../icons/tehprofDialogs.svg',
		dark: 'file:../icons/tehprofDialogs.dark.svg',
	};

	documentationUrl =
		'https://github.com/tehprof/n8n-nodes-tehprof-dialogs?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Gateway Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'Starts with "gw_". Create it in TehProf Dialogs under Settings, API.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			default: 'https://dialogs.tehprof.kz/api/v1/gw',
			required: true,
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: { Authorization: '=Bearer {{$credentials.apiKey}}' },
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: '={{$credentials.baseUrl.replace(/\\/+$/, "")}}',
			url: '/channels/',
		},
	};
}
