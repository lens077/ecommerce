package main

import (
	"bytes"
	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connecthttp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	v1 "github.com/lens077/ecommerce/backend/api/product/v1"
	"github.com/lens077/ecommerce/backend/api/product/v1/productv1connect"
	"github.com/lens077/ecommerce/backend/services/product/internal/data"
	"github.com/lens077/ecommerce/backend/services/product/internal/data/models"
	"github.com/lens077/ecommerce/backend/services/product/internal/service"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func ptr[T any](v T) *T { return &v }
func fixture() batch {
	c := category{ID: uuid.New(), Code: "material", Name: "材料"}
	return batch{Format: "pal-public-catalog/v1", Source: "palcommerce", CapturedAt: time.Now(), ExportID: "fixture", MissingVersions: ptr(0), VersionConflicts: ptr(0), Categories: []category{c}, Listings: []listing{{ID: uuid.New(), CategoryID: c.ID, Name: "local", Kind: "ITEM", DisplayOnly: ptr(false), Points: ptr(int64(7)), Version: 1}}}
}
func digest(b batch) (string, error) {
	p, e := json.Marshal(b)
	if e != nil {
		return "", e
	}
	_, s, e := read(bytes.NewReader(p))
	return s, e
}
func TestCatalogValidation(t *testing.T) {
	b := fixture()
	h, e := digest(b)
	if e != nil {
		t.Fatal(e)
	}
	b.CapturedAt = b.CapturedAt.Add(time.Hour)
	b.ExportID = "retry"
	if h2, e := digest(b); e != nil || h != h2 {
		t.Fatal("capture time should not alter content hash")
	}
	for _, change := range []func(*batch){func(b *batch) { b.VersionConflicts = ptr(1) }, func(b *batch) { b.Listings[0].Points = nil }, func(b *batch) { b.Listings[0].Icon = "../../secret" }, func(b *batch) { b.Listings[0].CategoryID = uuid.New() }, func(b *batch) { b.Listings = append(b.Listings, b.Listings[0]) }} {
		b := fixture()
		change(&b)
		if _, e := digest(b); e == nil {
			t.Fatal("invalid projection accepted")
		}
	}
}
func TestIsolatedStorefront(t *testing.T) {
	host := os.Getenv("CATALOG_TEST_SOCKET")
	if host == "" {
		t.Skip("opt-in: provide a private local PostgreSQL Unix socket")
	}
	if !filepath.IsAbs(host) {
		t.Fatal("local Unix socket required")
	}
	ctx := t.Context()
	cfg, e := pgx.ParseConfig("")
	if e != nil {
		t.Fatal(e)
	}
	cfg.Host = host
	cfg.Port = 56432
	cfg.User = "catalogcheck"
	cfg.Database = "postgres"
	cfg.Password = ""
	cfg.TLSConfig = nil
	cfg.Fallbacks = nil
	admin, e := pgx.ConnectConfig(ctx, cfg)
	if e != nil {
		t.Fatal(e)
	}
	defer admin.Close(ctx)
	// A fresh database per run. Never run migrations against a pre-existing database.
	dbname := "catalog_fixture_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	ident := pgx.Identifier{dbname}.Sanitize()
	if _, e = admin.Exec(ctx, "CREATE DATABASE "+ident+" TEMPLATE template0"); e != nil {
		t.Fatal(e)
	}
	defer func() {
		if _, e := admin.Exec(context.Background(), "DROP DATABASE "+ident); e != nil {
			t.Error(e)
		}
	}()
	pc, e := pgxpool.ParseConfig("")
	if e != nil {
		t.Fatal(e)
	}
	cfg.Database = dbname
	pc.ConnConfig = cfg
	pool, e := pgxpool.NewWithConfig(ctx, pc)
	if e != nil {
		t.Fatal(e)
	}
	defer pool.Close()
	sql := func(query string) {
		t.Helper()
		if _, err := pool.Exec(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	schema, e := os.ReadFile("../../internal/data/migrations/00007_self_operated_catalog.sql")
	if e != nil {
		t.Fatal(e)
	}
	sql("CREATE SCHEMA products;" + strings.Split(string(schema), "-- +goose Down")[0])
	sql(`CREATE TABLE shop_product_categories(id uuid primary key,code text,name text,sort_order int,status text);
 CREATE TABLE shop_products(id uuid primary key,category_id uuid,item_code text,name text,description text,rarity text,kind text,icon_path text,display_only bool,current_version_id uuid,sale_status text,sale_starts_at timestamptz,sale_ends_at timestamptz);
 CREATE TABLE shop_product_versions(id uuid primary key,product_id uuid,version int,price_cents bigint,status text);
 INSERT INTO shop_product_categories VALUES(md5('c')::uuid,'material','基础材料',1,'ACTIVE'),(md5('p')::uuid,'pal','帕鲁',2,'ACTIVE'),(md5('x')::uuid,'pal_special','特殊',3,'ACTIVE'),(md5('h')::uuid,'hidden','归档',4,'ARCHIVED');
 INSERT INTO shop_products SELECT md5('L'||i)::uuid,md5(CASE WHEN i<=32 THEN 'c' WHEN i=33 THEN 'p' WHEN i=34 THEN 'x' ELSE 'h' END)::uuid,'ITEM-'||i,'隔离商品 '||lpad(i::text,3,'0'),'仅存在测试数据库',null,CASE WHEN i IN (33,34) THEN 'PAL_PRESET' ELSE 'ITEM' END,CASE WHEN i=1 THEN 'icons/items/AIcore.webp' WHEN i=2 THEN 'icons/items/CatalogFixtureMissing.webp' ELSE '' END,false,md5('v'||i)::uuid,CASE WHEN i=29 THEN 'OFF_SALE' ELSE 'ON_SALE' END,CASE WHEN i=30 THEN now()+interval '1 day' END,CASE WHEN i=31 THEN now()-interval '1 day' END FROM generate_series(1,35) i;
 INSERT INTO shop_product_versions SELECT current_version_id,id,1,CASE WHEN item_code='ITEM-1' THEN 9007199254740993::bigint ELSE substring(item_code from 6)::bigint*7 END,'ACTIVE' FROM shop_products WHERE item_code<>'ITEM-32';
 UPDATE shop_products SET current_version_id=NULL WHERE item_code='ITEM-32';`)
	source := func() (batch, string) {
		t.Helper()
		c, e := pool.Acquire(ctx)
		if e != nil {
			t.Fatal(e)
		}
		defer c.Release()
		rr := c.Conn().PgConn().Exec(ctx, exportSQL)
		results, e := rr.ReadAll()
		if e != nil {
			t.Fatal(e)
		}
		for _, r := range results {
			if len(r.Rows) == 1 {
				b, h, e := read(bytes.NewReader(r.Rows[0][0]))
				if e != nil {
					t.Fatal(e)
				}
				return b, h
			}
		}
		t.Fatal("no export")
		panic("unreachable")
	}
	b, h := source()
	if len(b.Categories) != 3 || len(b.Listings) != 30 || *b.MissingVersions != 1 || b.Excluded["outsideWindow"] != 2 || b.Excluded["offSale"] != 1 || b.Excluded["inactiveCategory"] != 1 {
		t.Fatalf("wrong source counts: %d %d %d", len(b.Categories), len(b.Listings), *b.MissingVersions)
	}
	txdo := func(fn func(pgx.Tx) error) error { return pgx.BeginFunc(ctx, pool, fn) }
	var rev uuid.UUID
	var changed bool
	save := func(b batch, h string) error {
		return txdo(func(tx pgx.Tx) error { var e error; rev, changed, e = load(ctx, tx, b, h); return e })
	}
	if e = save(b, h); e != nil || !changed {
		t.Fatalf("import %v %v", changed, e)
	}
	first := rev
	use := func(id uuid.UUID, expect string) error {
		return txdo(func(tx pgx.Tx) error { _, e := activate(ctx, tx, id, expect); return e })
	}
	svc := service.NewProductService(nil, data.NewStorefrontSQLReader(models.New(pool)))
	if _, e = svc.ListCatalogCategories(ctx, &v1.ListCatalogCategoriesRequest{}); connect.CodeOf(e) != connect.CodeUnavailable {
		t.Fatalf("unpublished %v", e)
	}
	if e = save(b, h); e != nil || changed || first != rev {
		t.Fatal("idempotence", e)
	}
	if e = use(first, "none"); e != nil {
		t.Fatal(e)
	}
	if e = use(first, "none"); e == nil {
		t.Fatal("stale activation succeeded")
	}
	q := &v1.ListCatalogProductsRequest{Revision: first.String(), Group: "item", Sort: "desc", Limit: 24}
	p, e := svc.ListCatalogProducts(ctx, q)
	if e != nil || len(p.Products) != 24 || p.Total != 28 || p.Products[0].Points != 9007199254740993 {
		t.Fatalf("first page %v %v", p, e)
	}
	ids := map[string]bool{}
	for _, v := range p.Products {
		ids[v.ListingId] = true
	}
	q.Offset = 24
	p, e = svc.ListCatalogProducts(ctx, q)
	if e != nil || len(p.Products) != 4 || ids[p.Products[0].ListingId] {
		t.Fatal("pagination", e)
	}
	q.Query = "%"
	q.Offset = 0
	p, e = svc.ListCatalogProducts(ctx, q)
	if e != nil || p.Total != 0 {
		t.Fatal("literal search", e)
	}
	if _, e = svc.GetCatalogProduct(ctx, &v1.GetCatalogProductRequest{Revision: first.String(), ListingId: uuid.NewString()}); connect.CodeOf(e) != connect.CodeNotFound {
		t.Fatal("missing", e)
	}
	// Test transaction atomicity, then switch a second revision forward and back.
	bad := b
	bad.ExportID = "bad"
	bad.Listings = append([]listing{}, b.Listings...)
	bad.Listings[0].CategoryID = uuid.New()
	if e = save(bad, strings.Repeat("f", 64)); e == nil {
		t.Fatal("FK violation not caught")
	}
	var n int
	if e = pool.QueryRow(ctx, "SELECT count(*) FROM products.catalog_revisions").Scan(&n); e != nil || n != 1 {
		t.Fatal("failed import left data", n, e)
	}
	sql("UPDATE shop_products SET name=name||' 改' WHERE item_code='ITEM-1'")
	b2, h2 := source()
	if h2 == h {
		t.Fatal("identical digest after change")
	}
	bad = b2
	bad.ExportID = b.ExportID
	if e = save(bad, h2); e == nil {
		t.Fatal("conflicting source identity accepted")
	}
	if e = save(b2, h2); e != nil {
		t.Fatal(e)
	}
	second := rev
	if e = use(second, first.String()); e != nil {
		t.Fatal(e)
	}
	q.Revision = first.String()
	if _, e = svc.ListCatalogProducts(ctx, q); connect.CodeOf(e) != connect.CodeFailedPrecondition {
		t.Fatal("stale read", e)
	}
	if e = use(first, second.String()); e != nil {
		t.Fatal(e)
	}
	t.Logf("fixture source=35 public=30 excluded=5 categories=3; digest=%s; repeat=0writes; rollback PASS", h)
	if os.Getenv("CATALOG_TEST_BROWSER") != "1" {
		return
	}
	server := connect.NewServer()
	productv1connect.RegisterProductServiceHandler(server, svc)
	mux := http.NewServeMux()
	connecthttp.Mount(mux, server)
	upstream := httptest.NewServer(mux)
	defer upstream.Close()
	app, err := filepath.Abs("../../../../../frontend/apps/consumer-next")
	if err != nil {
		t.Fatal(err)
	}
	runner := exec.CommandContext(ctx, "node", "scripts/verify-storefront.mjs")
	runner.Dir = app
	runner.Env = append(os.Environ(), "CATALOG_TEST_PRODUCT_URL="+upstream.URL)
	runner.Stdout = os.Stdout
	runner.Stderr = os.Stderr
	if e = runner.Run(); e != nil && !errors.Is(e, context.Canceled) {
		t.Fatal(fmt.Errorf("browser acceptance: %w", e))
	}
}
