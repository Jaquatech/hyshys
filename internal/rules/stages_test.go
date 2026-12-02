package rules

import (
	"fmt"
	"regexp"
	"strings"
	"testing"
)

// wordPost is a test post rule: FinderPost reports every "ZZZ" and records what it was given.
func wordPost(name string, seen *[]Match) Rule {
	return Rule{
		Name: name, Label: "POST", Stage: StagePost,
		FinderPost: func(text string, accepted []Match) [][]int {
			if seen != nil {
				*seen = append([]Match(nil), accepted...)
			}
			var spans [][]int
			for i := 0; ; {
				j := strings.Index(text[i:], "ZZZ")
				if j < 0 {
					return spans
				}
				spans = append(spans, []int{i + j, i + j + 3})
				i += j + 3
			}
		},
	}
}

func TestPostRuleAcceptedWhenFree(t *testing.T) {
	var seen []Match
	rs := []Rule{wordPost("p", &seen), Builtin()[0]}
	got := Find("mail a@example.com and ZZZ", rs)
	if len(got) != 2 || got[1].Rule != "p" || got[1].Value != "ZZZ" {
		t.Fatalf("got %+v", got)
	}
	if len(seen) != 1 || seen[0].Rule != "email" {
		t.Fatalf("post rule saw %+v", seen)
	}
}

func TestPostRuleLosesOverlapToPre(t *testing.T) {
	pre := Rule{Name: "pre", Label: "PRE", Re: regexp.MustCompile(`AAZZZBB`)}
	rs := []Rule{wordPost("p", nil), pre} // post first in the slice
	got := Find("xx AAZZZBB yy ZZZ", rs)
	if len(got) != 2 || got[0].Rule != "pre" || got[1].Rule != "p" || got[1].Start != 14 {
		t.Fatalf("got %+v", got)
	}
}

func TestPostRulesSeeEachOther(t *testing.T) {
	var seen []Match
	first := wordPost("first", nil)
	second := Rule{Name: "second", Label: "S", Stage: StagePost,
		FinderPost: func(text string, accepted []Match) [][]int {
			seen = append([]Match(nil), accepted...)
			return nil
		}}
	Find("ZZZ", []Rule{first, second})
	if len(seen) != 1 || seen[0].Rule != "first" {
		t.Fatalf("second saw %+v", seen)
	}
}

func TestPostRuleWithoutFinderPost(t *testing.T) {
	r := Rule{Name: "p", Label: "P", Stage: StagePost, Re: regexp.MustCompile(`ZZZ`)}
	got := Find("a ZZZ", []Rule{r})
	if len(got) != 1 || got[0].Start != 2 {
		t.Fatalf("got %+v", got)
	}
}

func TestFindDetailedStatsOrderWithPost(t *testing.T) {
	rs := []Rule{
		{Name: "a", Label: "A", Re: regexp.MustCompile(`AAA`)},
		wordPost("p", nil),
		{Name: "b", Label: "B", Re: regexp.MustCompile(`BBB`)},
	}
	got, stats := FindDetailed("AAA BBB ZZZ ZZZ", rs)
	if len(got) != 4 {
		t.Fatalf("matches %+v", got)
	}
	want := []struct {
		name      string
		cand, acc int
	}{{"a", 1, 1}, {"p", 2, 2}, {"b", 1, 1}}
	if len(stats) != 3 {
		t.Fatalf("stats %+v", stats)
	}
	for i, w := range want {
		if stats[i].Name != w.name || stats[i].Candidates != w.cand || stats[i].Accepted != w.acc {
			t.Errorf("stat %d = %+v, want %+v", i, stats[i], w)
		}
	}
}

func TestPostRuleAllowlist(t *testing.T) {
	rs := WithAllowlist([]Rule{wordPost("p", nil)}, []string{"zzz"})
	if rs[0].Stage != StagePost || rs[0].FinderPost == nil {
		t.Fatal("WithAllowlist lost stage or finder")
	}
	if got := Find("ZZZ", rs); len(got) != 0 {
		t.Fatalf("got %+v", got)
	}
}

func TestPostRuleLargeTextWholeText(t *testing.T) {
	text := repeatTo(prose, 64<<10) + " ZZZ"
	pre := Builtin()
	rs := append(append([]Rule{}, pre...), wordPost("p", nil))
	got := Find(text, rs)
	base := Find(text, pre)
	if len(got) != len(base)+1 || got[len(got)-1].Rule != "p" {
		t.Fatalf("got %d matches, base %d", len(got), len(base))
	}
}

func TestBuildStage(t *testing.T) {
	for _, st := range []string{"", "pre", "post"} {
		rs, errs := Build([]Def{
			{Name: "r", Kind: "regex", Pattern: `x+`, Label: "X", Stage: st},
			{Name: "k", Kind: "keyword", Pattern: "acme", Label: "K", Stage: st},
		})
		if len(errs) != 0 || len(rs) != 2 {
			t.Fatalf("stage %q: %v", st, errs)
		}
		for _, r := range rs {
			if (st == "post") != (r.Stage == StagePost) {
				t.Errorf("stage %q gave %q", st, r.Stage)
			}
		}
	}
	_, errs := Build([]Def{{Name: "r", Kind: "regex", Pattern: `x`, Label: "X", Stage: "late"}})
	if len(errs) != 1 || !strings.Contains(errs[0].Error(), "unknown stage") {
		t.Fatalf("errs %v", errs)
	}
}

func BenchmarkFindPostStage(b *testing.B) {
	text := repeatTo(prose, 1<<20)
	base := Builtin()
	withPost := append(append([]Rule{}, base...), wordPost("p", nil))
	for _, tc := range []struct {
		name string
		rs   []Rule
	}{{"without", base}, {"with", withPost}} {
		b.Run(fmt.Sprintf("%s_1MB", tc.name), func(b *testing.B) {
			b.SetBytes(int64(len(text)))
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				Find(text, tc.rs)
			}
		})
	}
}
