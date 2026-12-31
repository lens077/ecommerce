-- name: GetStorefrontRevision :one
SELECT revision_id FROM products.catalog_current WHERE channel='game-store';

-- name: ListStorefrontCategories :many
SELECT code,name FROM products.catalog_categories WHERE revision_id=$1 ORDER BY sort_order,code;

-- name: ListStorefrontProducts :many
SELECT l.listing_id,c.code AS category_code,l.game_code,l.name,l.description,l.rarity,l.kind,l.icon_path,l.price_points,l.display_only,l.source_version
FROM products.catalog_listings l JOIN products.catalog_categories c USING(revision_id,source_category_id)
WHERE l.revision_id=sqlc.arg(revision_id)
AND (sqlc.arg(grp)::text='' OR (CASE c.code WHEN 'pal' THEN 'pal' WHEN 'pal_special' THEN 'special' ELSE 'item' END)=sqlc.arg(grp))
AND (sqlc.arg(category)::text='' OR c.code=sqlc.arg(category))
AND (sqlc.arg(term)::text='' OR strpos(lower(l.name),lower(sqlc.arg(term)))>0 OR strpos(lower(l.game_code),lower(sqlc.arg(term)))>0 OR strpos(lower(l.description),lower(sqlc.arg(term)))>0)
ORDER BY CASE WHEN sqlc.arg(ord)::text='asc' THEN l.price_points END ASC,
CASE WHEN sqlc.arg(ord)::text='desc' THEN l.price_points END DESC,c.sort_order,c.code,l.name,l.listing_id
LIMIT sqlc.arg(page_size)::int OFFSET sqlc.arg(page_offset)::int;

-- name: GetStorefrontProduct :one
SELECT l.listing_id,c.code AS category_code,l.game_code,l.name,l.description,l.rarity,l.kind,l.icon_path,l.price_points,l.display_only,l.source_version
FROM products.catalog_listings l JOIN products.catalog_categories c USING(revision_id,source_category_id)
WHERE l.revision_id=$1 AND l.listing_id=$2;

-- name: CountStorefrontProducts :one
SELECT count(*)::int AS total
FROM products.catalog_listings l JOIN products.catalog_categories c USING(revision_id,source_category_id)
WHERE l.revision_id=sqlc.arg(revision_id)
AND (sqlc.arg(grp)::text='' OR (CASE c.code WHEN 'pal' THEN 'pal' WHEN 'pal_special' THEN 'special' ELSE 'item' END)=sqlc.arg(grp))
AND (sqlc.arg(category)::text='' OR c.code=sqlc.arg(category))
AND (sqlc.arg(term)::text='' OR strpos(lower(l.name),lower(sqlc.arg(term)))>0 OR strpos(lower(l.game_code),lower(sqlc.arg(term)))>0 OR strpos(lower(l.description),lower(sqlc.arg(term)))>0);
