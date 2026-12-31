-- Reconstruct the PUBLIC content from its normalized destination tables; compare it to the source hash.
SELECT r.canonical_sha256, r.category_count, r.listing_count,
 jsonb_build_object('format','pal-public-catalog/v1','source',r.source_system,
 'capturedAt',r.captured_at,'exportId',r.export_id,'missingVersions',0,'versionConflicts',0,
 'categories',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.source_category_id,'code',c.code,
 'name',c.name,'order',c.sort_order)) FROM products.catalog_categories c WHERE c.revision_id=r.revision_id),'[]'),
 'listings',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.listing_id,'categoryId',l.source_category_id,
 'code',l.game_code,'name',l.name,'description',l.description,'rarity',l.rarity,'kind',l.kind,'icon',l.icon_path,
 'version',l.source_version,'points',l.price_points,'displayOnly',l.display_only)) FROM products.catalog_listings l
 WHERE l.revision_id=r.revision_id),'[]')) AS projection
FROM products.catalog_revisions r WHERE r.revision_id=$1;
