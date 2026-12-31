import { NodeHelpers, Workflow } from 'n8n-workflow';
import type { IDataObject, INode, INodeParameters, INodeTypes } from 'n8n-workflow';
import { Waapi } from './Waapi.node';

// The properties are generated at build time and imported as JSON, which is a
// quieter thing to get wrong than it looks: with esModuleInterop, `import * as`
// on a JSON array yields an object keyed "0", "1", ... rather than an array.
// The node still constructs, the description still has a `properties` field,
// and n8n renders no parameters at all.
//
// The test that stood here was `expect(node.description.properties)
// .toBeDefined()`. It passed against exactly that broken build, because the
// mangled object is defined. These assert the shape and the content instead.
describe('WaAPI node', () => {
	const description = new Waapi().description;
	const properties = description.properties;
	const field = (operation: string, name: string) =>
		properties.find(
			(p) =>
				p.name === name &&
				(p.displayOptions?.show?.operation as string[] | undefined)?.includes(operation),
		);

	// What a node with these parameters asks for and sends, put together as n8n does it:
	// every field it shows, with the user's value or the default, through n8n's own
	// expression engine.
	const request = (parameters: INodeParameters, input: IDataObject = {}) => {
		const node: INode = {
			id: '1',
			name: 'WaAPI',
			type: 'waapi',
			typeVersion: 1,
			position: [0, 0],
			parameters: { id: 1, chatId: '1@c.us', ...parameters },
		};
		const nodeTypes = { getByNameAndVersion: () => new Waapi() } as unknown as INodeTypes;
		const workflow = new Workflow({ nodes: [node], connections: {}, active: false, nodeTypes });
		const evaluate = (value: INodeParameters[string], keys: IDataObject = {}) =>
			workflow.expression.getParameterValue(
				value,
				null,
				0,
				0,
				node.name,
				[{ json: input }],
				'manual',
				keys,
			);

		return {
			issues: NodeHelpers.getNodeParametersIssues(properties, node, description)?.parameters,
			body: () => {
				const body: IDataObject = {};
				for (const p of properties) {
					const part = p.routing?.request?.body as INodeParameters | undefined;
					if (!part || !NodeHelpers.displayParameter(node.parameters, p, node, description))
						continue;
					Object.assign(body, evaluate(part, { $value: evaluate(node.parameters[p.name]) }));
				}
				return body;
			},
		};
	};

	it('exposes its properties as an array', () => {
		expect(Array.isArray(properties)).toBe(true);
	});

	it('carries the full generated parameter set', () => {
		// A literal floor, not derived from the generated file: a bound taken
		// from the thing under test passes however much of it goes missing.
		expect(properties.length).toBeGreaterThan(400);
	});

	it('gives every property a name and a display name', () => {
		const broken = properties.filter(
			(p) => typeof p.name !== 'string' || typeof p.displayName !== 'string',
		);
		expect(broken).toEqual([]);
	});

	it('offers the webhook subscription resource', () => {
		const resource = properties.find((p) => p.name === 'resource');
		expect(resource).toBeDefined();
		const values = (resource?.options ?? []).map((o) => (o as { value: string }).value);
		expect(values).toContain('Webhooks');
	});

	it('offers the webhook subscription operations', () => {
		const operations = properties
			.filter((p) => p.name === 'operation')
			.flatMap((p) => (p.options ?? []).map((o) => (o as { value: string }).value));

		expect(operations).toContain('Create Webhook Subscription');
		expect(operations).toContain('List Webhook Subscriptions');
		expect(operations).toContain('Delete Webhook Subscription');
	});

	it('offers to create, rename and delete labels', () => {
		const operations = properties
			.filter((p) => p.name === 'operation' && p.displayOptions?.show?.resource?.includes('Label'))
			.flatMap((p) => (p.options ?? []).map((o) => (o as { value: string }).value));

		expect(operations).toContain('Create Label');
		expect(operations).toContain('Update Label');
		expect(operations).toContain('Delete Label');
		expect(field('Create Label', 'name')).toMatchObject({ type: 'string', required: true });
		expect(field('Update Label', 'name')).toMatchObject({ type: 'string', required: true });
	});

	// The builder fills a field with the example from the spec, and the spec gives none
	// here on purpose: it could be the ID of a real label, and running the operation
	// before choosing one would rename or delete that label. No label has the ID 0, so
	// the API refuses it.
	it.each(['Update Label', 'Delete Label'])('%s comes without a label chosen', (operation) => {
		expect(field(operation, 'labelId')).toMatchObject({ type: 'number', required: true, default: 0 });
	});

	it.each(['asGif', 'asVideoNote', 'asViewOnce', 'asHd'])(
		'offers %s for a media message, switched off',
		(name) => {
			expect(field('Send Media Message', name)).toMatchObject({
				type: 'boolean',
				default: false,
				routing: { request: { body: { [name]: '={{ $value }}' } } },
			});
		},
	);

	// n8n sends the fields it shows, so a sample left in an optional one goes out with
	// the request. These did harm: they sent the sample picture, quoted a message that
	// does not exist and mentioned a stranger.
	describe('without the optional fields filled in', () => {
		it('sends a text message that quotes and mentions nobody', () => {
			const text = request({
				resource: 'Message',
				operation: 'Send Text Message To Chat',
				message: 'Hi',
			});

			expect(text.issues).toBeUndefined();
			expect(text.body()).toEqual({
				chatId: '1@c.us',
				message: 'Hi',
				mentions: [],
				replyToMessageId: '',
				previewLink: true,
				firedandforget: false,
			});
		});

		it('sends the file behind the URL and nothing else', () => {
			const media = request({
				resource: 'Message',
				operation: 'Send Media Message',
				mediaUrl: 'https://example.com/invoice.pdf',
			});

			expect(media.issues).toBeUndefined();
			expect(media.body()).toEqual({
				chatId: '1@c.us',
				mediaUrl: 'https://example.com/invoice.pdf',
				mediaBase64: '',
				mediaCaption: '',
				mediaName: '',
				replyToMessageId: '',
				previewLink: true,
				asSticker: false,
				asVoice: false,
				asDocument: false,
				asGif: false,
				asVideoNote: false,
				asViewOnce: false,
				asHd: false,
				firedandforget: false,
			});
		});
	});

	// The API refuses Base64 content without a file name. A workflow saved while the
	// field still came filled with image.png does not store that name, because n8n
	// stores only what differs from the default.
	it.each([
		['its own name', { mediaName: 'invoice.pdf' }, 'invoice.pdf'],
		['the name image.png when none is given', {}, 'image.png'],
	])('sends Base64 content under %s', (_, name, expected) => {
		const media = request(
			{
				resource: 'Message',
				operation: 'Send Media Message',
				mediaBase64: '={{ $json.file }}',
				...name,
			},
			{ file: 'JVBERi0xLjQ=' },
		);

		expect(media.body()).toMatchObject({
			mediaUrl: '',
			mediaBase64: 'JVBERi0xLjQ=',
			mediaName: expected,
		});
	});

	// The chat keeps exactly the labels in the list. If the list goes missing on the way,
	// the API takes it for an empty one and the chat loses all its labels.
	describe('Change Chat Labels', () => {
		const change = (labelIds?: string, input: IDataObject = {}) =>
			request(
				{
					resource: 'Label',
					operation: 'Change Chat Labels',
					...(labelIds === undefined ? {} : { labelIds }),
				},
				input,
			);

		it('asks for the labels instead of choosing some', () => {
			expect(change().issues).toEqual({ labelIds: ['Parameter "Label Ids" is required.'] });
			expect(change('[1, 2]').issues).toBeUndefined();
		});

		it.each([
			['a typed list', '[1, 2]', [1, 2]],
			['a list over several lines', '[\n  1,\n  2\n]', [1, 2]],
			['a list with blanks around it', '  [1, 2]  ', [1, 2]],
			['an empty list, which removes them all', '[]', []],
			['a list from an expression', '={{ $json.labels }}', ['3', '4']],
			['an empty list from an expression', '={{ [] }}', []],
			['JSON from an expression', '={{ JSON.stringify($json.labels) }}', ['3', '4']],
			['a typed list with an expression inside', '=[{{ $json.labels[0] }}, 5]', [3, 5]],
		])('sends %s', (_, labelIds, expected) => {
			expect(change(labelIds, { labels: ['3', '4'] }).body()).toEqual({
				chatId: '1@c.us',
				labelIds: expected,
			});
		});

		// Lists saved while this was a JSON field often span several lines. In a text field
		// of one line, n8n 1 shows a "|" for the line break and saves it with the next edit.
		it('leaves room for a list over several lines', () => {
			expect(field('Change Chat Labels', 'labelIds')?.typeOptions?.rows).toBeGreaterThan(1);
		});

		it.each([
			['a missing bracket', '[1, 2'],
			['missing brackets', '1, 2'],
			['an expression without a result', '={{ $json.missing }}'],
			['an expression that gives null', '={{ null }}'],
			['an expression that gives an object', '={{ $json }}'],
		])('stops at %s', (_, labelIds) => {
			expect(change(labelIds).body).toThrow('Parsing failed');
		});

		// Valid JSON, so reading it raises no error, but no list. The API takes the first
		// four for an empty one.
		it.each([
			['null', 'null'],
			['an empty text', '""'],
			['an empty object', '{}'],
			['an empty field turned into JSON', '={{ JSON.stringify($json.labels) }}'],
			['an object around the list', '{"labelIds": [1, 2]}'],
			['a text around the list', '"[1, 2]"'],
			['a single number', '123'],
			['a number from an expression', '={{ 3 }}'],
		])('stops at %s, which is no list', (_, labelIds) => {
			expect(change(labelIds, { labels: null }).body).toThrow('Parsing failed');
		});
	});

	// The API refuses a caption on a round video. n8n does not send a field it hides, so
	// a caption typed in before the switch was turned on does not make the send fail.
	it('takes the caption away when the video is sent as a round one', () => {
		const caption = field('Send Media Message', 'mediaCaption');
		expect(caption).toBeDefined();
		const isShown = (values: { [name: string]: boolean }) =>
			NodeHelpers.displayParameter(
				{ resource: 'Message', operation: 'Send Media Message', ...values },
				caption!,
				{ typeVersion: 1 },
				description,
			);

		expect(isShown({ asVideoNote: false })).toBe(true);
		expect(isShown({ asVideoNote: true })).toBe(false);
		expect(isShown({ asVideoNote: false, asGif: true })).toBe(true);
	});

	it('points at the production API', () => {
		expect(description.requestDefaults?.baseURL).toBe('https://waapi.app/api/v1');
	});

	it('accepts the voice-agent call policy on instance create and update', () => {
		for (const operation of ['Create Instance', 'Update Instance']) {
			const policy = properties.find(
				(p) =>
					p.name === 'call_policy' &&
					(p.displayOptions?.show?.operation as string[] | undefined)?.includes(operation),
			);
			expect(policy).toBeDefined();
			// The parameter is generated as one JSON value; its description is the
			// spec's, and names the mode and the agent fields the API accepts.
			expect(policy?.description).toContain('connect_agent');
			const agent = (policy?.default as { agent?: Record<string, unknown> }).agent;
			expect(agent).toBeDefined();
			for (const field of ['type', 'sip_uri', 'websocket_url', 'audio_format']) {
				expect(agent).toHaveProperty(field);
			}
		}
	});

	// A refused action answers HTTP 200 with the refusal inside `data`: `status`,
	// `message`, `explanation` and, when an error caused it, `errorClass` (which
	// says "internal error" apart from "the messaging platform said no"). The node
	// is declarative, so a workflow sees exactly the body the API sent -- as long
	// as no operation post-processes it. One `postReceive` that keeps only some
	// fields would silently drop that distinction, and the spec cannot catch it:
	// response schemas never become properties.
	it('hands every response to the workflow unfiltered', () => {
		const transforming: string[] = [];
		const walk = (node: unknown, path: string): void => {
			if (Array.isArray(node)) {
				node.forEach((child, i) => walk(child, `${path}[${i}]`));
				return;
			}
			if (node === null || typeof node !== 'object') return;
			const routing = (node as { routing?: { output?: unknown } }).routing;
			if (routing?.output !== undefined) transforming.push(path);
			for (const [key, child] of Object.entries(node)) walk(child, `${path}.${key}`);
		};
		walk(properties, 'properties');

		expect(transforming).toEqual([]);
	});
});

// n8n does not import whatever a node file exports. It derives the export name
// from the file name -- `path.parse(sourcePath).name.split('.')[0]` -- and
// fails if that exact name is missing, reporting only "The specified package
// could not be loaded". Renaming this file to satisfy a lint rule, without
// renaming the class, shipped three releases nobody could install.
describe('package entry points', () => {
	const pkg = require('../../package.json');

	it.each([...pkg.n8n.nodes, ...pkg.n8n.credentials])(
		'%s exports the class n8n derives from its filename',
		(rel: string) => {
			// The same derivation as n8n's path.parse(rel).name.split('.')[0],
			// written without importing 'path': the official rule set forbids
			// requiring anything here, builtins included.
			const expected = rel.split('/').pop()!.split('.')[0];
			const mod = require('../../' + rel);

			expect(Object.keys(mod)).toContain(expected);
			expect(typeof mod[expected]).toBe('function');
		},
	);
});
