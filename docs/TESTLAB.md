# Test lab runner

The debug listener (`HYSHYS_DEBUG_ADDR`, default 8790) can send randomized JSON messages to a relay route, so you
can check what the relay cleans. It posts to this process's own relay listener (`/r/<route>`), so the real
cleaning path is used. With `HYSHYS_RELAY_ADDR=off`, start answers 409.

| Call | What |
|---|---|
| `POST /testlab/start` | Start a job (202 with the status). 400 for a bad case, 409 when a job runs or the relay is off. |
| `POST /testlab/stop` | End the job at once; a new job can start after it. |
| `GET /testlab/status` | `state` (`idle`, `running`, `done`, `stopped`), `sent`, `ok` (2xx), `failed`, `last_status`, `total`. |
| `GET /testlab/truth` | CSV of the last job: `msg_id,field,generator,value,http_status`. |
| `GET /testlab/generators` | The generator names with a short description. |
| `POST /testlab/preview` | The first message of a case, not sent, with its generated values. |

## A case

```json
{
  "route": "orders",
  "message": {"order_id": "SO-10001", "quantity": 3, "customer_email": "matti@example.com", "lines": [{"note": "x"}]},
  "fields": [
    {"path": "order_id", "type": "sequence", "prefix": "SO-", "start": 10001},
    {"path": "quantity", "type": "int", "min": 1, "max": 20},
    {"path": "customer_email", "type": "email"},
    {"path": "lines[*].note", "type": "template", "template": "call me on {phone}"}
  ],
  "id_field": "trace_id",
  "per_minute": 60, "total": 100, "seed": 7,
  "authorization": "Bearer ...", "key": "..."
}
```

- `per_minute` 1 to 600, `total` 1 to 10000. The same `seed` gives the same values.
- Paths: `a.b`, `items[0].name`, `items[*].name` (every element). A path must exist in the example message;
  fields without a generator entry stay as they are (`keep` says so on purpose).
- Each message has the header `X-Testlab-Msg-Id`; with `id_field` the id is also written into the body (the field is
  added when missing).
- `authorization` (sent as `Authorization`) and `key` (sent as `X-HysHys-Key`) are optional. They live in memory for
  the running job only: never stored, logged, returned in the status or written to the CSV.

## Generators

`email` (example.com), `ipv4` (documentation ranges), `phone`, `msisdn`, `api_key`, `fi_business_id`, `name`,
`card`, `imei`, `imsi`, `hetu`, `iban` (Finland unless `params.countries`), `text` (`words`), `int` (`min`, `max`),
`decimal` (`min`, `max`, `decimals`), `bool`, `uuid`, `timestamp` (`from`, `to`, `offset`), `fixed` (`value`),
`list` (`values`), `keep`, `sequence` (`prefix`, `start`; the default start is the time, so a rerun does not repeat
ids), `template` (`{generator}` placeholders, `{{` and `}}` for braces; the CSV has one row per inserted value),
and every validator generator by its validator name (`luhn`, `mod97`, `lei`, `vat_fi`, ...) with `params`.
Numbers and booleans stay JSON numbers and booleans.

Note: `imei`, `imsi` and `msisdn` rules need a keyword or field name nearby, and the MSISDN rule's match starts at
the digits, so a leading `+` stays outside it.

## Admin API (tl02)

Saved cases live in the table `testlab_cases` (name unique, 1 to 80 characters; route id, example message, fields
with their generator parameters as JSON, id field, `per_minute` 1 to 600 (default 60), `total` 1 to 10000 (default
100), seed). There is no column for a token or key.

| Call | Who | What |
|---|---|---|
| `GET /api/testlab/cases` | viewer, admin | list |
| `POST /api/testlab/cases` | admin | create (`name`, `route_id`, `message` required) |
| `PUT /api/testlab/cases/:id` | admin | change the fields given |
| `DELETE /api/testlab/cases/:id` | admin | delete |
| `POST /api/testlab/cases/:id/start` | admin | body `{ authorization?, hyshys_key? }`; sends the saved case to the proxy |
| `POST /api/testlab/stop` | admin | stop the job |
| `GET /api/testlab/truth` | admin | CSV of generated values (values are fake, but the file is the answer key) |
| `GET /api/testlab/status`, `GET /api/testlab/generators` | viewer, admin | relayed |
| `POST /api/testlab/preview` | viewer, admin | a case in the same shape as a create body; first message, nothing saved or sent |

## Test lab page (tl03)

`/test-lab` (Protect): saved cases on the left, the selected case on the right. **New case** offers the templates
Sales, Ticket and Mobile connection (the reference messages above; id fields use `sequence`, descriptive fields use
`list`) and a blank case. The editor lists every text, number and true/false value of the example as a path with a
generator (suggested from the field name; `keep` leaves it out of the case) and optional JSON parameters.

The run panel starts the *saved* case (Start is off while there are unsaved changes). The target token is sent as
`Authorization: Bearer <token>` (a value that already starts with `Bearer ` is sent as it is); the HysHys key field
shows only when the route requires a key. Both are kept in memory per route while the app is open, so the next case
on that route needs no retyping; they are never written to browser storage, the saved case or the database. One job
runs at a time: while it runs, other cases can be viewed but Start is off and names the running case. A route with
Dry run on gets a warning, since nothing reaches the target. Viewers can look and preview, not edit or run.

The API checks the shape of a case; paths and generator parameters are checked by the proxy, so a bad case answers
400 from preview or start. `authorization` and `hyshys_key` are forwarded to the proxy in memory (as `authorization`
and `key`): never stored, never logged, never in an answer. A proxy that does not answer is 502.
