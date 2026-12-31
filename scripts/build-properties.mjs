// Bakes the node's properties at build time.
//
// They used to be derived on every load, from the bundled OpenAPI document, by
// a library the package carried as a runtime dependency. Verified community
// nodes may not have runtime dependencies at all, so the same derivation runs
// here instead and its result ships as data.
//
// Two things follow from that and are worth knowing before changing this file:
// the properties are only as fresh as the last build, and the spec no longer
// needs to be in the published package -- it is an input to this script, not a
// thing the node reads.
import { N8NPropertiesBuilder } from '@devlikeapro/n8n-openapi-node';
import { readFileSync, writeFileSync } from 'node:fs';

const SPEC = 'nodes/WaAPI/openapi.json';
const OUT = 'nodes/WaAPI/properties.json';

// The builder fills every field with the spec's example, and n8n sends what is
// in a field it shows. Left in place, the examples of these fields sent the
// sample picture, quoted a message that does not exist or changed the labels of
// the chat, so the fields start empty.
const textMessage = { resource: ['Message'], operation: ['Send Text Message To Chat'] };
const mediaMessage = { resource: ['Message'], operation: ['Send Media Message'] };
const chatLabels = { resource: ['Label'], operation: ['Change Chat Labels'] };
const field = (show, name) => ({ name, displayOptions: { show } });

const overrides = [
	{ find: field(textMessage, 'mentions'), replace: { default: '[]' } },
	{ find: field(textMessage, 'replyToMessageId'), replace: { default: '' } },
	{ find: field(mediaMessage, 'mediaUrl'), replace: { default: '' } },
	{ find: field(mediaMessage, 'mediaBase64'), replace: { default: '' } },
	{
		// The API refuses a caption on a round video. Hidden, it is not sent.
		find: field(mediaMessage, 'mediaCaption'),
		replace: {
			default: '',
			displayOptions: { show: mediaMessage, hide: { asVideoNote: [true] } },
		},
	},
	{
		// The API refuses Base64 content without a file name. n8n stores only what
		// differs from the default, so a workflow that sent Base64 under the former
		// default, image.png, has no name stored.
		find: field(mediaMessage, 'mediaName'),
		replace: {
			default: '',
			description:
				'Optional filename for the media. Base64 content without a filename is sent as image.png.',
			routing: {
				request: {
					body: { mediaName: '={{ $value || ($parameter["mediaBase64"] ? "image.png" : "") }}' },
				},
			},
		},
	},
	{ find: field(mediaMessage, 'replyToMessageId'), replace: { default: '' } },
	{
		// Without a list in the request, the API removes every label of the chat, and
		// null, "" and {} count as none. So n8n has to ask for the list, which it does
		// only for a text field, and whatever is no list has to stop the workflow. Text
		// that does not start with [ is emptied for that, because parseJson fails on an
		// empty text. JSON.parse would not do: n8n swallows its error and leaves the
		// field out.
		find: field(chatLabels, 'labelIds'),
		replace: {
			type: 'string',
			default: '',
			placeholder: '[1, 2]',
			// The former JSON field saved lists over several lines, which a text field of
			// one line garbles in n8n 1 once it is edited.
			typeOptions: { rows: 4 },
			description:
				'JSON array of label IDs. The chat keeps exactly these labels; an empty array [] removes them all.',
			routing: {
				request: {
					body: {
						labelIds:
							'={{ Array.isArray($value) ? $value : (String($value ?? "").trim().startsWith("[") ? String($value) : "").parseJson() }}',
					},
				},
			},
		},
	},
];

const doc = JSON.parse(readFileSync(SPEC, 'utf8'));
const properties = new N8NPropertiesBuilder(doc, {}).build(overrides);

if (!Array.isArray(properties) || properties.length === 0) {
	throw new Error(`Refusing to write ${OUT}: the builder produced nothing.`);
}

writeFileSync(OUT, JSON.stringify(properties, null, 2) + '\n');
console.log(`${OUT}: ${properties.length} properties from ${Object.keys(doc.paths).length} paths`);
