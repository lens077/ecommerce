-- +goose Up
-- Versioned read-only points catalog. The existing CNY/SPU/SKU learning flows stay independent.
CREATE TABLE products.catalog_revisions (
 revision_id uuid PRIMARY KEY,
 source_system text NOT NULL CHECK (source_system='palcommerce'),
 export_id text NOT NULL UNIQUE CHECK (length(export_id) BETWEEN 1 AND 128),
 canonical_sha256 text NOT NULL UNIQUE CHECK (canonical_sha256 ~ '^[0-9a-f]{64}$'),
 captured_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 category_count integer NOT NULL CHECK(category_count>0),
 listing_count integer NOT NULL CHECK(listing_count>=0)
);
CREATE TABLE products.catalog_categories (
 revision_id uuid NOT NULL REFERENCES products.catalog_revisions,
 source_category_id uuid NOT NULL,
 code text NOT NULL CHECK(length(code) BETWEEN 1 AND 128),
 name text NOT NULL CHECK(length(name) BETWEEN 1 AND 128),
 sort_order integer NOT NULL,
 PRIMARY KEY (revision_id,source_category_id), UNIQUE(revision_id,code)
);
-- Only verified, publicly visible listings are imported. No excluded payloads are retained.
CREATE TABLE products.catalog_listings (
 revision_id uuid NOT NULL,
 listing_id uuid NOT NULL,
 source_category_id uuid NOT NULL,
 game_code varchar(128) NOT NULL,
 name varchar(128) NOT NULL CHECK(name<>''),
 description text NOT NULL,
 rarity text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('ITEM','PAL_PRESET')),
 icon_path text NOT NULL CHECK(icon_path='' OR icon_path ~ '^icons/(items|pals)/[A-Za-z0-9_.-]+\.(png|webp)$'),
 source_version integer NOT NULL CHECK(source_version>0),
 price_points bigint NOT NULL CHECK(price_points>=0),
 display_only boolean NOT NULL,
 PRIMARY KEY(revision_id,listing_id),
 FOREIGN KEY(revision_id,source_category_id) REFERENCES products.catalog_categories(revision_id,source_category_id)
);
CREATE INDEX catalog_listings_category_idx ON products.catalog_listings(revision_id,source_category_id);
CREATE TABLE products.catalog_current (
 channel text PRIMARY KEY CHECK(channel='game-store'),
 revision_id uuid NOT NULL REFERENCES products.catalog_revisions,
 activated_at timestamptz NOT NULL DEFAULT now()
);
-- +goose Down
-- Irreversible by design; code rollback switches the pointer, it does not discard historical data.
-- +goose StatementBegin
DO $$ BEGIN RAISE EXCEPTION 'catalog data retained; switch revision or restore verified backup'; END $$;
-- +goose StatementEnd
