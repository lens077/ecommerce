package data

import (
	"context"
	"errors"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/lens077/ecommerce/backend/services/product/internal/biz"
	"github.com/lens077/ecommerce/backend/services/product/internal/data/models"
)

type storefrontReader struct{ db *models.Queries }

func NewStorefrontReader(d *Data) biz.StorefrontReader { return NewStorefrontSQLReader(d.db) }

// NewStorefrontSQLReader binds the public read model to an existing Product pool.
func NewStorefrontSQLReader(db *models.Queries) biz.StorefrontReader { return &storefrontReader{db} }
func (r *storefrontReader) Current(ctx context.Context) (uuid.UUID, error) {
	id, err := r.db.GetStorefrontRevision(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		err = biz.ErrCatalogUnavailable
	}
	return id, err
}
func (r *storefrontReader) Categories(ctx context.Context, id uuid.UUID) ([]biz.StorefrontCategory, error) {
	rows, err := r.db.ListStorefrontCategories(ctx, id)
	if err != nil {
		return nil, err
	}
	out := make([]biz.StorefrontCategory, 0, len(rows))
	for _, v := range rows {
		out = append(out, biz.StorefrontCategory{Code: v.Code, Name: v.Name})
	}
	return out, nil
}
func listing(v models.GetStorefrontProductRow) biz.StorefrontProduct {
	return biz.StorefrontProduct{ID: v.ListingID, Category: v.CategoryCode, GameCode: v.GameCode, Name: v.Name, Description: v.Description, Rarity: v.Rarity, Kind: v.Kind, Icon: v.IconPath, Points: v.PricePoints, DisplayOnly: v.DisplayOnly, SourceVersion: v.SourceVersion}
}
func (r *storefrontReader) List(ctx context.Context, id uuid.UUID, f biz.StorefrontFilter) ([]biz.StorefrontProduct, int32, error) {
	total, err := r.db.CountStorefrontProducts(ctx, models.CountStorefrontProductsParams{RevisionID: id, Grp: f.Group, Category: f.Category, Term: f.Query})
	if err != nil {
		return nil, 0, err
	}
	rows, err := r.db.ListStorefrontProducts(ctx, models.ListStorefrontProductsParams{RevisionID: id, Grp: f.Group, Category: f.Category, Term: f.Query, Ord: f.Sort, PageOffset: f.Offset, PageSize: f.Limit})
	if err != nil {
		return nil, 0, err
	}
	out := make([]biz.StorefrontProduct, 0, len(rows))
	for _, v := range rows {
		out = append(out, listing(models.GetStorefrontProductRow(v)))
	}
	return out, total, nil
}
func (r *storefrontReader) Get(ctx context.Context, rev, id uuid.UUID) (biz.StorefrontProduct, error) {
	v, err := r.db.GetStorefrontProduct(ctx, models.GetStorefrontProductParams{RevisionID: rev, ListingID: id})
	if errors.Is(err, pgx.ErrNoRows) {
		err = biz.ErrListingNotFound
	}
	return listing(v), err
}
