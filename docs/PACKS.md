# Rule packs

A pack is a JSON file of rule specs (`internal/rules/spec`, schema 1; the full concept is `research/europe/01-concept.md`).
Packs in `internal/rules/packs/*.json` ship in the binary (`packs.Embedded()`). They are **not loaded into the proxy
yet**: the built-in rules are unchanged whatever the packs say. Check them with
`go run ./cmd/hyshys-packcheck internal/rules/packs/*.json` (CI runs the same).

## Pack fields
| Field | Meaning |
|---|---|
| `schema`, `pack`, `version` | Required. Schema is 1. |
| `title`, `kind` (`core\|country\|domain\|custom`), `countries`, `languages`, `requires` | Optional description. |
| `reviewed` | Optional boolean (default false). The pack has been reviewed by a native speaker against official documents. Only kept on the loaded pack; eu05a decides what profiles do with it. |
| `sources` | Optional list of `{"url": "...", "accessed": "YYYY-MM-DD"}`. `url` is required; `accessed` is optional and is given only for pages that were actually opened. Only kept. |
| `specs` | The rule specs. |

## Spec fields that eu03a added
| Field | Meaning |
|---|---|
| `reviewed` | Optional boolean (default false). The spec's algorithm and keywords are reviewed. A gap spec that could not be verified is `reviewed: false` and `confidence: low`. |
| `default_off` | Optional boolean (default false). A profile should leave the spec off unless it is asked for (for example `nl.postcode`). |

Both are validated as booleans by the strict loader and kept on the loaded pack. The compiler and the engine do not
read them, and existing packs without them stay valid.

## `display` (ui14)
| Field | Meaning |
|---|---|
| `display` | Optional string, at most 40 characters (the validator rejects a longer one). The list name of the spec in the admin UI (`VAT (FI)`, `Personal ID (FI)`). Every embedded spec has one and no two embedded specs share one; a pack in `HYSHYS_PACK_DIR` may leave it out, and the UI then shows the spec id. |

The proxy stores it as `rules.display_name` (empty when absent) and the spec's English `title` as `rules.title`, both
updated at every start. The rule's `name` stays the spec id: hits are recorded by it. Style: `<Type> (<country>)`, with
the standard in brackets when a country has several (`Business ID (FR, SIRET)`); EU-wide types end in `(EU)`.

## Built-in aliases (eu03b)
| Field | Meaning |
|---|---|
| `builtin_alias` | Optional string on a spec: the name of the built-in rule that detects the same identifier (`fi.hetu` has `hetu`, `fi.ytunnus` has `ytunnus`). `Validate` rejects a name that is not a built-in rule. |

`spec.CompileOptions.Builtins` lists the enabled built-in rules. `CompilePack` leaves out a spec whose `builtin_alias` is in
that list, so nothing is found twice; with an empty list every spec compiles. The built-ins are never removed.
The pack spec and the built-in accept the same numbers (a test compares them on random candidates); the one known
difference is the all-one-digit business ID `0000000-0`, which the generic validator rejects and the built-in accepts.

## Rules of the format worth remembering
- A spec id is `<cc>.<name>` and no id may exist in two packs (a test checks it): a rule's name is its spec id.
- No validator means `low`. `medium` and `low` need context keywords in `en` and one more language, and at least two
  hard negatives (text vectors with `out: null`). Context matching (eu04) decides by confidence and sensitivity,
  see "Context matching" below; a `low` spec's positive text vector needs a keyword or a field name next to the value.
- An algorithm is implemented only when the research files describe it and it passes their example numbers; otherwise
  the spec is format only (`low`).

## Context matching (eu04)
A candidate that passed the regex and the validator is accepted by confidence and the profile's sensitivity:

| Sensitivity | `high` | `medium` | `low` |
|---|---|---|---|
| `strict` | on | on, no context needed | needs context |
| `balanced` (default, also the empty value) | on | needs context | needs context |
| `quiet` | on | needs 2 distinct keywords or a field name | off (the regex never runs) |

"Context" is one of:
- **T2, a field name**: the key of `"key": "value"` (also inside an escaped JSON string), `key=value`, `key: value`,
  the tag of `<key>value</key>`, or the header of the CSV (`,` `;` tab) or markdown table column the value sits in
  (`internal/rules/structure`). The name counts when it is, or contains as whole words, a keyword of the spec;
  camelCase is split and separators are ignored (`steuerId`, `steuer_id`, `Steuer-ID`, `steuerid` all match `steuer-id`).
- **T1, a keyword in the window**: `context.window` bytes before the value (default 48) and half of that after it,
  on the value's own line. The window limits the gap between keyword and value; a longer keyword may reach past it.

Keywords are compared folded (`internal/rules/context`): case, accents and separators are ignored, whole words only.
Folding covers German `ß` (to `ss`), `ü ö ä` and the Nordic `å ø æ` (to the base letter, so `Führerschein` also
matches `Fuhrerschein`, not `Fuehrerschein`), Polish letters, Turkish `İ ı ş ğ`, Greek tonos and final sigma.
The window is read only around candidates that passed the validator; a rejected candidate is counted as
`context_rejected` and reported by the Playground with the keywords that would have accepted it.
Limits of the structure step: a key is looked for on the value's line, at most 200 bytes back; a table header is
looked for at most 64 rows and 16 KiB up.

Overlaps (ov01): when candidates of two rules overlap, the earlier rule normally wins. The exception is context:
a candidate confirmed by a keyword or field name (its `why`) displaces overlapping matches of other rules that had no
context, whatever the rule order, so `{"imei": "490154203237518"}` is `<IMEI_1>` and not `<CARD_1>`, while the same
digits under `"note"` stay a card. When both or neither have context, the order decides. A spec rule of higher
confidence is never displaced by one of lower confidence, and a post rule never displaces a pre match.

## Country packs (eu03a, all `reviewed: false`)
| Pack | Specs |
|---|---|
| `country-de` | `de.vat`, `de.idnr` (validator `de_idnr`), `de.rvnr`, `de.handelsregister`, `de.stnr`, `de.leitweg`, `de.id_card`, `de.passport` |
| `country-fr` | `fr.nir` (validator `fr_nir`, Corsica 2A/2B), `fr.tva`, `fr.rcs`, `fr.siret`, `fr.siren`, `fr.nif` |
| `country-nl` | `nl.bsn`, `nl.btw`, `nl.kvk`, `nl.passport`, `nl.postcode` (`default_off`) |
| `country-es` | `es.dni`, `es.nie`, `es.nif`, `es.cif`, `es.nuss`, `es.ccc`, `es.passport` |

Verified checks: IdNr (ISO 7064 MOD 11,10 and the digit-repeat rule), NIR (key 97 - n mod 97), SIREN and SIRET (Luhn),
BSN (11-proof), DNI and NIE (letter table). VAT specs reuse the `vat_<cc>` validators of `eu-core`, and `es.cif` the
company branch of `vat_es`. Format only (`low`, `reviewed: false`): `de.stnr`, `de.rvnr`, `de.leitweg`, `de.handelsregister`,
`de.id_card`, `de.passport`, `fr.nif`, `nl.kvk`, `nl.passport`, `nl.postcode`, `es.nuss`, `es.ccc`, `es.passport`.
`de.stnr` and `de.handelsregister` were asked for as `medium`; the format rules do not allow `medium` without a validator.

## Country packs IT, PL, SE, FI (eu03b, all `reviewed: false`)
| Pack | Specs |
|---|---|
| `country-it` | `it.codicefiscale` (16 characters, `low`), `it.iva`, `it.codicefiscale_company` (the 11 digit form, Luhn, `medium`) |
| `country-pl` | `pl.pesel` (`pl_pesel`), `pl.nip` (`vat_pl`), `pl.regon` (9 and 14 digits, `low`), `pl.krs` (`low`), `pl.id_card` (`low`), `pl.passport` (`low`) |
| `country-se` | `se.personnummer` (`se_personnummer`: 10 and 12 digits, coordination numbers), `se.orgnr` (Luhn), `se.vat` (`vat_se`), `se.postnummer` (`low`, `default_off`) |
| `country-fi` | `fi.hetu` (`fi_hetu`, alias `hetu`), `fi.ytunnus` (alias `ytunnus`), `fi.alv`, `fi.veronumero` (`low`) |
| `eu-telecom` | `eu.imei` (`luhn`, 15 digits, `medium`), `eu.imsi` (MCC 200 to 799 + 12 digits, `low`), `eu.msisdn` (7 to 15 digits, `low`; listed last so a keyword near an IMEI or IMSI does not make it an MSISDN) |

`eu-telecom` (tel01, country `EU`, `reviewed: false`) is off by default like every pack. Its IMEI and IMSI specs use the
category `OTHER`, because `DEVICE_ID` and `SUBSCRIBER_ID` are not in the category list of `spec.go`; the labels `IMEI` and `IMSI`
give the placeholders. The MSISDN pattern starts with `\b`, so a leading `+` is not part of the match (`+358401234567` becomes `+<MSISDN_1>`).

`example-core.json` is gone: `fi.alv` moved into `country-fi.json` unchanged, and `Embedded()` now sorts the packs by name.

Verified checks (described in 02 section 2): PESEL (weights, century in the month, real date), NIP, Swedish personnummer
(Luhn over the last 10 digits, day + 60, real date), organisation number (Luhn), partita IVA (Luhn), HETU, Y-tunnus, ALV.
New validators with generators: `pl_pesel`, `se_personnummer`, `fi_hetu`.
Format only (`low`, listed in 02 as not verified or not described): `it.codicefiscale` (the odd/even tables and check
letter are named "not yet verified" in 02 section 2), `pl.regon`, `pl.krs`, `pl.id_card`, `pl.passport`, `fi.veronumero`,
`se.postnummer`. The tessera sanitaria carries the codice fiscale, so it has no spec of its own.
Rules inside a pack run in file order, so `it.iva` is listed before `it.codicefiscale_company` and `se.personnummer`
before `se.orgnr`: a number that fits two specs is the first one. Across packs the order the packs are enabled in
decides. `testdata/eu/confusions/seed.jsonl` holds 5 numbers that are valid in two countries; the test expects one
placeholder, the same every time.

Each country pack lists the two official pages named in `research/europe/02-identifier-catalog.md` (the Commission's TIN
page and the VIES structure document) without an access date, because neither was opened for this work.

## Pack rules in the proxy (eu05a)

The proxy installs the packs at start, before it loads any rule: the embedded packs plus every `*.json` file in
`HYSHYS_PACK_DIR` (sorted by file name; a pack there replaces the embedded pack with the same pack id and keeps its
position, other packs follow the embedded ones). A file that does not load or validate, or a spec id that two packs
define, stops the start with an error that names the file.

Each pack gets a row in `rule_packs` (pack id, version, kind, English title, `reviewed`). Each spec gets one row in
`rules`: `kind = 'builtin'`, `pattern` and `name` = the spec id, `label` = the spec's label (else its category),
`pack_id`, `spec_id`, `country`, `category`, `confidence`, `retired`, `display_name` and `title` (ui14). There is no new
rule kind.

- **Everything starts off.** A new pack rule is inserted with `enabled = 0`, `eu-core` too; there is no default-on list.
  After an update nothing new is masked. `default_off` needs no special handling for that reason.
- **Restarts and upgrades keep the user's choices.** Enabled flags and rule set memberships stay; version, label and
  metadata are updated.
- **A spec that disappears** is marked `retired` and switched off; the row and its memberships stay. The proxy logs the
  name when it was switched on or in a rule set. A retired rule is in no set and is not compiled, the admin API refuses to
  switch it on or add it to a set, and it shows as retired. A spec that returns is un-retired and stays off.

Which rules run (`internal/ruleset`):

| Row | `default` set (all rules) | another set |
|---|---|---|
| built-in or user rule | when enabled | when enabled and a member |
| pack rule, switched on | in | only when a member |
| pack rule, off, member of the set | not in | in |
| pack rule, off, in no set | not compiled | not compiled |

Pack rules are compiled once, at sensitivity `balanced`, from the pack registry by spec id, and shared between sets.
They go before the first of `name`, `org`, `phone` that is present, in pack order (packs by file name, specs in file
order, as `Profile.Rules` of `internal/rules/eval`). `builtin_alias` is checked in each set separately: a spec is left out
of a set that contains the built-in rule it aliases (`fi.hetu` with `hetu`). The allow list applies as for every rule, and
rule hits use the rule name (the spec id).

`POST /rules/test` accepts a draft rule `{"kind": "builtin", "pattern": "<spec id>"}`; an unknown spec id is a build error
like an unknown built-in.
