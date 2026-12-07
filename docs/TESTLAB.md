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
