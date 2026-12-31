-- Run via psql -X -qAt -v ON_ERROR_STOP=1; stdout is one JSON object.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '1s';
SET LOCAL TIME ZONE 'UTC';
WITH cats AS (
 SELECT id,code,name,sort_order FROM shop_product_categories WHERE status='ACTIVE'
), eligible AS (
 SELECT p.id,p.category_id,p.item_code,p.name,coalesce(p.description,'') AS description,
 coalesce(p.rarity,'') AS rarity,p.kind,coalesce(p.icon_path,'') AS icon,p.display_only,
 p.current_version_id FROM shop_products p JOIN cats c ON c.id=p.category_id
 WHERE p.sale_status='ON_SALE' AND (p.sale_starts_at IS NULL OR p.sale_starts_at<=now())
 AND (p.sale_ends_at IS NULL OR p.sale_ends_at>now())
), vv AS (
 SELECT p.*,v.id AS version_id,v.version,v.price_cents,count(v.id) OVER(PARTITION BY p.id) AS active_count
 FROM eligible p LEFT JOIN shop_product_versions v ON v.product_id=p.id AND v.status='ACTIVE'
)
SELECT jsonb_build_object('format','pal-public-catalog/v1','source','palcommerce',
 'capturedAt',to_char(transaction_timestamp(),'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'exportId',to_char(transaction_timestamp(),'YYYYMMDD"T"HH24MISS.US"Z"'),
 'versionConflicts',(SELECT count(*) FROM vv WHERE active_count>1 OR current_version_id IS DISTINCT FROM version_id),
 'excluded',(SELECT jsonb_build_object(
 'offSale',count(*) FILTER(WHERE p.sale_status<>'ON_SALE'),
 'inactiveCategory',count(*) FILTER(WHERE p.sale_status='ON_SALE' AND c.status<>'ACTIVE'),
 'outsideWindow',count(*) FILTER(WHERE p.sale_status='ON_SALE' AND c.status='ACTIVE' AND
 (p.sale_starts_at>now() OR p.sale_ends_at<=now()))) FROM shop_products p JOIN shop_product_categories c ON c.id=p.category_id),
 'missingVersions',(SELECT count(*) FROM vv WHERE active_count=0),
 'categories',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name,'order',sort_order) ORDER BY id),'[]') FROM cats),
 'listings',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'categoryId',category_id,'code',item_code,'name',name,'description',description,
 'rarity',rarity,'kind',kind,'icon',icon,'displayOnly',display_only,'version',version,'points',price_cents) ORDER BY id),'[]') FROM vv WHERE active_count=1 AND current_version_id=version_id));
COMMIT;
