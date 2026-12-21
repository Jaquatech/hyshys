package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"sort"
	"strings"

	"hyshys/internal/rules/spec"
)

// InstallReport says what InstallPacks did.
type InstallReport struct {
	Packs    int      // packs installed or updated
	Added    int      // new pack rules (all switched off)
	Retired  []string // specs that disappeared from every pack, now retired
	InUse    []string // the retired specs that were switched on or in a rule set before
	Returned []string // retired specs that are back (still off)
}

// packTitle is the English title of a pack, else the title of the first language by code, else "".
func packTitle(t map[string]string) string {
	if v, ok := t["en"]; ok {
		return v
	}
	langs := make([]string, 0, len(t))
	for l := range t {
		langs = append(langs, l)
	}
	sort.Strings(langs)
	if len(langs) > 0 {
		return t[langs[0]]
	}
	return ""
}

// InstallPacks writes the packs into rule_packs and their specs into rules, in one transaction. A missing
// pack or spec is inserted, a pack rule is always inserted with enabled = 0: there is no default-on list.
// For a known spec the version, label and metadata are updated; the enabled flag and the rule set
// memberships are kept. A pack rule whose spec is in none of packs is retired (retired = 1, enabled = 0, row
// and memberships kept); one that returns is un-retired and stays off.
func (s *Store) InstallPacks(packs []spec.Pack) (InstallReport, error) {
	var rep InstallReport
	tx, err := s.db.Begin()
	if err != nil {
		return rep, fmt.Errorf("store: install packs: %w", err)
	}
	defer tx.Rollback()

	current := make(map[string]bool)
	for _, p := range packs {
		reviewed := 0
		if p.Reviewed {
			reviewed = 1
		}
		packJSON, err := json.Marshal(p)
		if err != nil {
			return rep, fmt.Errorf("store: marshal pack %s: %w", p.Pack, err)
		}
		if _, err := tx.Exec(
			`INSERT INTO rule_packs(pack, version, kind, title, reviewed, pack_json) VALUES (?,?,?,?,?,?)
			 ON CONFLICT(pack) DO UPDATE SET version = excluded.version, kind = excluded.kind,
			   title = excluded.title, reviewed = excluded.reviewed, pack_json = excluded.pack_json`,
			p.Pack, p.Version, p.Kind, packTitle(p.Title), reviewed, string(packJSON),
		); err != nil {
			return rep, fmt.Errorf("store: install pack %s: %w", p.Pack, err)
		}
		var packID int64
		if err := tx.QueryRow(`SELECT id FROM rule_packs WHERE pack = ?`, p.Pack).Scan(&packID); err != nil {
			return rep, fmt.Errorf("store: install pack %s: %w", p.Pack, err)
		}
		rep.Packs++

		for _, sp := range p.Specs {
			current[sp.ID] = true
			label := sp.Label
			if label == "" {
				label = sp.Category
			}
			var id int64
			var retired int
			err := tx.QueryRow(`SELECT id, retired FROM rules WHERE spec_id = ?`, sp.ID).Scan(&id, &retired)
			switch {
			case err == sql.ErrNoRows:
				if _, err := tx.Exec(
					`INSERT INTO rules(name, kind, pattern, label, enabled, pack_id, spec_id, country, category, confidence, retired, display_name, title)
					 VALUES (?, 'builtin', ?, ?, 0, ?, ?, ?, ?, ?, 0, ?, ?)`,
					sp.ID, sp.ID, label, packID, sp.ID, sp.Country, sp.Category, sp.Confidence, sp.Display, packTitle(sp.Title),
				); err != nil {
					return rep, fmt.Errorf("store: install spec %s: %w", sp.ID, err)
				}
				rep.Added++
			case err != nil:
				return rep, fmt.Errorf("store: install spec %s: %w", sp.ID, err)
			default:
				if _, err := tx.Exec(
					`UPDATE rules SET name = ?, pattern = ?, label = ?, pack_id = ?, country = ?, category = ?,
					   confidence = ?, retired = 0, display_name = ?, title = ? WHERE id = ?`,
					sp.ID, sp.ID, label, packID, sp.Country, sp.Category, sp.Confidence, sp.Display, packTitle(sp.Title), id,
				); err != nil {
					return rep, fmt.Errorf("store: update spec %s: %w", sp.ID, err)
				}
				if retired != 0 {
					rep.Returned = append(rep.Returned, sp.ID)
				}
			}
		}
	}

	rows, err := tx.Query(
		`SELECT id, spec_id, enabled, EXISTS(SELECT 1 FROM rule_set_rules m WHERE m.rule_id = rules.id)
		 FROM rules WHERE spec_id IS NOT NULL AND retired = 0 ORDER BY id`)
	if err != nil {
		return rep, fmt.Errorf("store: retire specs: %w", err)
	}
	var gone []int64
	for rows.Next() {
		var id int64
		var specID string
		var enabled, member int
		if err := rows.Scan(&id, &specID, &enabled, &member); err != nil {
			rows.Close()
			return rep, fmt.Errorf("store: retire specs: %w", err)
		}
		if current[specID] {
			continue
		}
		gone = append(gone, id)
		rep.Retired = append(rep.Retired, specID)
		if enabled != 0 || member != 0 {
			rep.InUse = append(rep.InUse, specID)
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return rep, fmt.Errorf("store: retire specs: %w", err)
	}
	rows.Close()
	for _, id := range gone {
		if _, err := tx.Exec(`UPDATE rules SET retired = 1, enabled = 0 WHERE id = ?`, id); err != nil {
			return rep, fmt.Errorf("store: retire spec: %w", err)
		}
	}

	if err := tx.Commit(); err != nil {
		return rep, fmt.Errorf("store: install packs: %w", err)
	}
	return rep, nil
}

// InstalledPacks returns the stored spec.Pack definitions from rule_packs ordered by pack id.
func (s *Store) InstalledPacks() ([]spec.Pack, error) {
	rows, err := s.db.Query(`SELECT pack_json FROM rule_packs WHERE pack_json <> '' ORDER BY pack`)
	if err != nil {
		return nil, fmt.Errorf("store: list installed packs: %w", err)
	}
	defer rows.Close()
	out := []spec.Pack{}
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, fmt.Errorf("store: scan installed pack: %w", err)
		}
		p, err := spec.LoadPack(strings.NewReader(raw))
		if err != nil {
			return nil, fmt.Errorf("store: decode installed pack: %w", err)
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("store: list installed packs: %w", err)
	}
	return out, nil
}
