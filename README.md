# n8n-nodes-tehprof-dialogs

n8n community node for [TehProf Dialogs](https://dialogs.tehprof.kz/?utm_source=npm&utm_medium=referral): receive and send WhatsApp, Telegram and MAX messages in your workflows through the TehProf Dialogs Gateway API. Your team sees the same conversations in TehProf Dialogs.

## Installation

In n8n open **Settings > Community Nodes > Install** and enter `n8n-nodes-tehprof-dialogs`. See the [community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

1. In TehProf Dialogs open **Settings > API** and create a key. Tick the lines it may use and the permissions to see lines, send messages and manage webhooks. The `gw_...` key is shown once.
2. In n8n create a **TehProf Dialogs API** credential and paste the key into **Gateway Key**. Keep the default **Base URL** (`https://dialogs.tehprof.kz/api/v1/gw`).

The credential test lists the channels of the key.

## Operations

**TehProf Dialogs** (can also be used as a tool by n8n AI agents)

| Resource | Operation | What it does |
|---|---|---|
| Channel | Get Many | Lines of the key and their state |
| Chat | Check Allowed Messages | Whether free text may be sent now (`free_text`) or only a template (`templates`) |
| Message | Send | Text, or a file from the input item (up to 100 MB) with an optional caption, voice message or video note |
| Message | Send Template | An approved WhatsApp template with its body and header variables |
| Message | Get Many | History of one chat |
| Message | Get Delivery Status | Outcome of a sent message by its client message ID |
| Template | Get Many | WhatsApp templates of a channel |

A successful send means the message was **accepted, not delivered**. Delivery results arrive through the trigger (Message Status) or through **Get Delivery Status**.

**Client Message ID**: a repeated request with the same ID is not sent twice. If you leave it empty, the node derives one from the execution, node run, item and content, so a retry of the same step does not duplicate the message. If a later execution must be recognized as the same message (for example an order notification), set your own ID such as `shipped-A-42`.

**TehProf Dialogs Trigger**

Starts a workflow on messages, message statuses or template updates. On activation it registers the n8n webhook address for the gateway key. Every delivery is checked before the workflow starts:

- the V2 signature (HMAC-SHA256 over the raw body), compared in constant time;
- the timestamp: deliveries older than 5 minutes are refused;
- the delivery ID: repeats are answered with 200 and dropped.

By default it skips WhatsApp group messages, everything not written by a customer (so a bot does not answer itself) and service notices. These are options.

### One key, one webhook address

A gateway key has a single webhook subscription, and registering replaces all of it.

- If a **different** address is already registered, activation fails with a message naming it (n8n 3 retries activation first, so the message can take about half a minute to appear). Turn on **Replace Existing Subscription** only if the other receiver should stop getting events.
- Deactivating the workflow removes the subscription only if the registered address is this node's.
- n8n has separate **test** and **production** URLs, which are different addresses for the gateway. While the workflow is active, **Listen for test event** is refused, even with the replace option on. Deactivate the workflow, listen for the test event, then activate again.
- While you listen for a test event with another receiver registered and the replace option on, that receiver is disconnected and is not restored afterwards.
- Use one gateway key per trigger node. Two active triggers cannot share a key.
- The signing secret is read at activation. If you rotate it outside n8n, deactivate and activate the workflow within 24 hours, while the old secret is still accepted.
- n8n must be reachable at a public https address (set the webhook base URL of your n8n instance).

## Example: reply to incoming messages

1. **TehProf Dialogs Trigger**, Trigger On: Message.
2. **TehProf Dialogs**, Message > Send:
   - Channel (By ID): `{{ $json.channel_id }}`
   - Chat ID: `{{ $json.chat_id }}`
   - Text: `Thank you, we received your message: {{ $json.text }}`
   - Options > Client Message ID: `reply-{{ $json.message_id }}`
3. Activate the workflow.

For an AI assistant, put an **AI Agent** node between the two and send its output as the text.

## Limits

- WhatsApp has a 24-hour window: outside it only an approved template can be sent. Use **Check Allowed Messages** instead of counting the time yourself.
- The API limits requests per key and answers 429 with the number of seconds to wait.
- A bot and a person can both reply in the same chat: the API has no exclusive handover.
- The group filter recognizes WhatsApp groups.
- Repeated deliveries are remembered in the workflow's stored data (28 hours, at most 5000 deliveries).
- The gateway retries a failed delivery for about 27 hours.
- Calls, reply buttons and template editing are not part of this node.

## Compatibility

Tested with n8n 3.7.5.

## Resources

- [API examples](https://github.com/tehprof/tehprof-dialogs-api-examples)
- [OpenAPI description](https://dialogs.tehprof.kz/api/v1/gw/schema/)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE). WhatsApp, Telegram, MAX, n8n, Bitrix24 and Kommo belong to their owners.
