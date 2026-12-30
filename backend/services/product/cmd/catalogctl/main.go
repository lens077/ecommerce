// catalogctl reads a public projection, imports inactive revisions, and changes only the publication pointer.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"io"
	"math/big"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

//go:embed export.sql
var exportSQL string

//go:embed readback.sql
var readbackSQL string

type category struct {
	ID    uuid.UUID `json:"id"`
	Code  string    `json:"code"`
	Name  string    `json:"name"`
	Order int32     `json:"order"`
}
type listing struct {
	ID          uuid.UUID `json:"id"`
	CategoryID  uuid.UUID `json:"categoryId"`
	Code        string    `json:"code"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Rarity      string    `json:"rarity"`
	Kind        string    `json:"kind"`
	Icon        string    `json:"icon"`
	DisplayOnly *bool     `json:"displayOnly"`
	Version     int32     `json:"version"`
	Points      *int64    `json:"points"`
}
type batch struct {
	Format           string         `json:"format"`
	Source           string         `json:"source"`
	CapturedAt       time.Time      `json:"capturedAt"`
	ExportID         string         `json:"exportId"`
	VersionConflicts *int           `json:"versionConflicts"`
	Excluded         map[string]int `json:"excluded,omitempty"`
	MissingVersions  *int           `json:"missingVersions"`
	Categories       []category     `json:"categories"`
	Listings         []listing      `json:"listings"`
}

var iconRE = regexp.MustCompile(`^icons/(items|pals)/[A-Za-z0-9_.-]+\.(webp|png)$`)

func read(r io.Reader) (batch, string, error) {
	var b batch
	body, err := io.ReadAll(io.LimitReader(r, 32<<20+1))
	if err != nil {
		return b, "", err
	}
	if len(body) > 32<<20 {
		return b, "", errors.New("public projection exceeds 32 MiB")
	}
	d := json.NewDecoder(bytes.NewReader(body))
	d.DisallowUnknownFields()
	if err = d.Decode(&b); err != nil {
		return b, "", err
	}
	if d.Decode(new(any)) != io.EOF {
		return b, "", errors.New("trailing input")
	}
	if b.Format != "pal-public-catalog/v1" || b.Source != "palcommerce" || b.CapturedAt.IsZero() || len(b.ExportID) < 1 || len(b.ExportID) > 128 || b.VersionConflicts == nil || *b.VersionConflicts != 0 || b.MissingVersions == nil || *b.MissingVersions < 0 || len(b.Categories) == 0 || b.Listings == nil {
		return b, "", errors.New("invalid source envelope or version conflict")
	}
	ids := map[uuid.UUID]bool{}
	codes := map[string]bool{}
	for _, c := range b.Categories {
		if c.ID == uuid.Nil || ids[c.ID] || codes[c.Code] || len(c.Code) == 0 || len(c.Code) > 128 || strings.TrimSpace(c.Name) == "" || utf8.RuneCountInString(c.Name) > 128 {
			return b, "", errors.New("invalid or duplicate category")
		}
		ids[c.ID] = true
		codes[c.Code] = true
	}
	products := map[uuid.UUID]bool{}
	for _, v := range b.Listings {
		if v.ID == uuid.Nil || products[v.ID] || !ids[v.CategoryID] || v.Points == nil || *v.Points < 0 || v.DisplayOnly == nil || v.Version < 1 || v.Kind != "ITEM" && v.Kind != "PAL_PRESET" || strings.TrimSpace(v.Name) == "" || utf8.RuneCountInString(v.Name) > 128 || utf8.RuneCountInString(v.Code) > 128 || v.Icon != "" && !iconRE.MatchString(v.Icon) {
			return b, "", errors.New("invalid listing, duplicate ID or unknown category")
		}
		products[v.ID] = true
	}
	slices.SortFunc(b.Categories, func(a, z category) int { return bytes.Compare(a.ID[:], z.ID[:]) })
	slices.SortFunc(b.Listings, func(a, z listing) int { return bytes.Compare(a.ID[:], z.ID[:]) })
	data, err := json.Marshal([]any{b.Format, b.Source, b.Categories, b.Listings})
	return b, fmt.Sprintf("%x", sha256.Sum256(data)), err
}
func load(ctx context.Context, tx pgx.Tx, b batch, hash string) (uuid.UUID, bool, error) {
	var existing uuid.UUID
	var prev string
	err := tx.QueryRow(ctx, "SELECT revision_id,canonical_sha256 FROM products.catalog_revisions WHERE export_id=$1", b.ExportID).Scan(&existing, &prev)
	if err == nil && prev != hash {
		return uuid.Nil, false, errors.New("export ID already bound to different content")
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, false, err
	}
	err = tx.QueryRow(ctx, "SELECT revision_id FROM products.catalog_revisions WHERE canonical_sha256=$1", hash).Scan(&existing)
	if err == nil {
		return existing, false, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, false, err
	}
	id := uuid.New()
	_, err = tx.Exec(ctx, "INSERT INTO products.catalog_revisions(revision_id,source_system,export_id,canonical_sha256,captured_at,category_count,listing_count) VALUES($1,$2,$3,$4,$5,$6,$7)", id, b.Source, b.ExportID, hash, b.CapturedAt, len(b.Categories), len(b.Listings))
	if err != nil {
		return uuid.Nil, false, err
	}
	_, err = tx.CopyFrom(ctx, pgx.Identifier{"products", "catalog_categories"}, []string{"revision_id", "source_category_id", "code", "name", "sort_order"}, pgx.CopyFromSlice(len(b.Categories), func(i int) ([]any, error) { c := b.Categories[i]; return []any{id, c.ID, c.Code, c.Name, c.Order}, nil }))
	if err != nil {
		return uuid.Nil, false, err
	}
	_, err = tx.CopyFrom(ctx, pgx.Identifier{"products", "catalog_listings"}, []string{"revision_id", "listing_id", "source_category_id", "game_code", "name", "description", "rarity", "kind", "icon_path", "source_version", "price_points", "display_only"}, pgx.CopyFromSlice(len(b.Listings), func(i int) ([]any, error) {
		v := b.Listings[i]
		return []any{id, v.ID, v.CategoryID, v.Code, v.Name, v.Description, v.Rarity, v.Kind, v.Icon, v.Version, *v.Points, *v.DisplayOnly}, nil
	}))
	return id, true, err
}
func verifyStored(ctx context.Context, tx pgx.Tx, id uuid.UUID) error {
	var want string
	var nc, nl int
	var raw []byte
	if err := tx.QueryRow(ctx, readbackSQL, id).Scan(&want, &nc, &nl, &raw); err != nil {
		return err
	}
	b, got, err := read(bytes.NewReader(raw))
	if err != nil {
		return err
	}
	if got != want || nc != len(b.Categories) || nl != len(b.Listings) {
		return errors.New("candidate content mismatch; publication refused")
	}
	return nil
}
func activate(ctx context.Context, tx pgx.Tx, next uuid.UUID, expected string) (bool, error) {
	var old uuid.UUID
	err := tx.QueryRow(ctx, "SELECT revision_id FROM products.catalog_current WHERE channel='game-store' FOR UPDATE").Scan(&old)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	actual := "none"
	if err == nil {
		actual = old.String()
	}
	if expected != actual {
		return false, fmt.Errorf("stale expected revision: current=%s", actual)
	}
	if old == next {
		return false, nil
	}
	if err = verifyStored(ctx, tx, next); err != nil {
		return false, err
	}
	_, err = tx.Exec(ctx, "INSERT INTO products.catalog_current(channel,revision_id) VALUES('game-store',$1) ON CONFLICT(channel) DO UPDATE SET revision_id=EXCLUDED.revision_id,activated_at=now()", next)
	return err == nil, err
}
func summary(b batch, h string) map[string]any {
	var sum big.Int
	var min, max *int64
	groups := map[string]int{"item": 0, "pal": 0, "special": 0}
	cat := map[uuid.UUID]string{}
	for _, v := range b.Categories {
		cat[v.ID] = v.Code
	}
	for _, v := range b.Listings {
		n := v.Points
		sum.Add(&sum, big.NewInt(*n))
		if min == nil || *n < *min {
			min = n
		}
		if max == nil || *n > *max {
			max = n
		}
		g := "item"
		if cat[v.CategoryID] == "pal" {
			g = "pal"
		} else if cat[v.CategoryID] == "pal_special" {
			g = "special"
		}
		groups[g]++
	}
	return map[string]any{"categories": len(b.Categories), "listings": len(b.Listings), "sha256": h, "excluded": b.Excluded, "missingVersions": *b.MissingVersions, "groups": groups, "pointsSum": sum.String(), "pointsMin": min, "pointsMax": max}
}
func run() error {
	if len(os.Args) < 2 {
		return errors.New("usage: catalogctl export-sql | check | plan | import | activate --revision UUID --expect UUID|none")
	}
	mode := os.Args[1]
	if mode == "export-sql" {
		fmt.Print(exportSQL)
		return nil
	}
	if mode != "check" && mode != "plan" && mode != "import" && mode != "activate" {
		return errors.New("unknown command")
	}
	fs := flag.NewFlagSet(mode, flag.ContinueOnError)
	dest := fs.String("database", "", "expected target database name")
	rev := fs.String("revision", "", "activation candidate")
	expect := fs.String("expect", "", "current revision or none")
	if err := fs.Parse(os.Args[2:]); err != nil {
		return err
	}
	var b batch
	var hash string
	var err error
	if mode != "activate" {
		b, hash, err = read(os.Stdin)
		if err != nil {
			return err
		}
		if mode == "check" {
			return json.NewEncoder(os.Stdout).Encode(summary(b, hash))
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	if *dest == "" || os.Getenv("CATALOG_TARGET_DSN") == "" {
		return errors.New("--database and CATALOG_TARGET_DSN are required")
	}
	conn, err := pgx.Connect(ctx, os.Getenv("CATALOG_TARGET_DSN"))
	if err != nil {
		return errors.New("cannot connect to target database")
	}
	defer conn.Close(ctx)
	opts := pgx.TxOptions{}
	if mode == "plan" {
		opts.AccessMode = pgx.ReadOnly
		opts.IsoLevel = pgx.RepeatableRead
	}
	tx, err := conn.BeginTx(ctx, opts)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var db string
	if err = tx.QueryRow(ctx, "SELECT current_database()").Scan(&db); err != nil || db != *dest {
		return errors.New("target database mismatch")
	}
	if mode == "plan" {
		report := summary(b, hash)
		var existing, active, exportHash string
		err = tx.QueryRow(ctx, `SELECT COALESCE((SELECT revision_id::text FROM products.catalog_revisions WHERE canonical_sha256=$1),''),
 COALESCE((SELECT revision_id::text FROM products.catalog_current WHERE channel='game-store'),'none'),
 COALESCE((SELECT canonical_sha256 FROM products.catalog_revisions WHERE export_id=$2),'')`, hash, b.ExportID).Scan(&existing, &active, &exportHash)
		if err != nil {
			return err
		}
		if exportHash != "" && exportHash != hash {
			return errors.New("export ID already bound to different content")
		}
		report["active"] = active
		report["existingRevision"] = existing
		report["wouldCreate"] = existing == ""
		report["wouldActivate"] = false
		return json.NewEncoder(os.Stdout).Encode(report)
	}
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(1773210091,7)"); err != nil {
		return err
	}
	var id uuid.UUID
	var changed bool
	if mode == "import" {
		id, changed, err = load(ctx, tx, b, hash)
	} else {
		id, err = uuid.Parse(*rev)
		if err == nil {
			changed, err = activate(ctx, tx, id, *expect)
		}
	}
	if err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]any{"mode": mode, "revision": id.String(), "changed": changed})
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
