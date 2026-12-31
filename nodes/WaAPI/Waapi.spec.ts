import { NodeHelpers } from 'n8n-workflow';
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

	// The API refuses a caption on a round video, and the caption field comes filled
	// with the example from the spec. n8n sends the fields it shows, so with the field
	// still there the option would fail until the user empties it.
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
