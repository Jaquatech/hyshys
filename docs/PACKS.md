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

## Rules of the format worth remembering
- A spec id is `<cc>.<name>` and no id may exist in two packs (a test checks it): a rule's name is its spec id.
- No validator means `low`. `medium` and `low` need context keywords in `en` and one more language, and at least two
  hard negatives (text vectors with `out: null`). Until context matching (eu04), `high` always keeps, `medium` keeps
  only in `strict`, and `low` never keeps, so a `low` spec has no positive text vector yet.
- An algorithm is implemented only when the research files describe it and it passes their example numbers; otherwise
  the spec is format only (`low`).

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

Each country pack lists the two official pages named in `research/europe/02-identifier-catalog.md` (the Commission's TIN
page and the VIES structure document) without an access date, because neither was opened for this work.
