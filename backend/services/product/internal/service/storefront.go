package service

import (
	"connectrpc.com/connect/v2"
	"context"
	"errors"
	"github.com/google/uuid"
	v1 "github.com/lens077/ecommerce/backend/api/product/v1"
	"github.com/lens077/ecommerce/backend/services/product/internal/biz"
	"strings"
	"unicode/utf8"
)

func catalogErr(err error) error {
	switch {
	case errors.Is(err, biz.ErrCatalogUnavailable):
		return connect.NewError(connect.CodeUnavailable, "catalog not published")
	case errors.Is(err, biz.ErrCatalogChanged):
		return connect.NewError(connect.CodeFailedPrecondition, "catalog changed; refresh")
	case errors.Is(err, biz.ErrListingNotFound):
		return connect.NewError(connect.CodeNotFound, "listing not found")
	default:
		return connect.NewError(connect.CodeInternal, "catalog service unavailable").WithCause(err)
	}
}
func (s *ProductService) revision(ctx context.Context, requested string) (uuid.UUID, error) {
	var want uuid.UUID
	if requested != "" {
		id, err := uuid.Parse(requested)
		if err != nil || id.String() != requested {
			return uuid.Nil, connect.NewError(connect.CodeInvalidArgument, "invalid revision")
		}
		want = id
	}
	rev, err := s.storefront.Current(ctx)
	if err != nil {
		return uuid.Nil, catalogErr(err)
	}
	if requested != "" && rev != want {
		return uuid.Nil, catalogErr(biz.ErrCatalogChanged)
	}
	return rev, nil
}

// ListCatalogCategories returns public categories and the active revision used to read them.
func (s *ProductService) ListCatalogCategories(ctx context.Context, _ *v1.ListCatalogCategoriesRequest) (*v1.ListCatalogCategoriesResponse, error) {
	rev, err := s.revision(ctx, "")
	if err != nil {
		return nil, err
	}
	rows, err := s.storefront.Categories(ctx, rev)
	if err != nil {
		return nil, catalogErr(err)
	}
	out := &v1.ListCatalogCategoriesResponse{Revision: rev.String()}
	for _, v := range rows {
		out.Categories = append(out.Categories, &v1.CatalogCategory{Code: v.Code, Name: v.Name})
	}
	return out, nil
}
func catalogProto(v biz.StorefrontProduct) *v1.CatalogProduct {
	return &v1.CatalogProduct{ListingId: v.ID.String(), CategoryCode: v.Category, GameCode: v.GameCode, Name: v.Name, Description: v.Description, Rarity: v.Rarity, Kind: v.Kind, IconPath: v.Icon, Points: v.Points, DisplayOnly: v.DisplayOnly, SourceVersion: v.SourceVersion}
}

// ListCatalogProducts validates the requested filters and pages listings at the active revision.
func (s *ProductService) ListCatalogProducts(ctx context.Context, q *v1.ListCatalogProductsRequest) (*v1.ListCatalogProductsResponse, error) {
	limit := q.Limit
	if limit == 0 {
		limit = 24
	}
	if limit < 1 || limit > 100 || q.Offset < 0 || utf8.RuneCountInString(q.Query) > 128 || len(q.CategoryCode) > 128 ||
		(q.Group != "" && q.Group != "item" && q.Group != "pal" && q.Group != "special") ||
		(q.Sort != "" && q.Sort != "default" && q.Sort != "asc" && q.Sort != "desc") {
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid catalog filters")
	}
	rev, err := s.revision(ctx, q.Revision)
	if err != nil {
		return nil, err
	}
	rows, total, err := s.storefront.List(ctx, rev, biz.StorefrontFilter{Group: q.Group, Category: q.CategoryCode, Query: strings.TrimSpace(q.Query), Sort: q.Sort, Offset: q.Offset, Limit: limit})
	if err != nil {
		return nil, catalogErr(err)
	}
	out := &v1.ListCatalogProductsResponse{Revision: rev.String(), Total: total}
	for _, v := range rows {
		out.Products = append(out.Products, catalogProto(v))
	}
	return out, nil
}

// GetCatalogProduct reads a listing by UUID and rejects a stale revision if one was supplied.
func (s *ProductService) GetCatalogProduct(ctx context.Context, q *v1.GetCatalogProductRequest) (*v1.GetCatalogProductResponse, error) {
	id, err := uuid.Parse(q.ListingId)
	if err != nil || id.String() != q.ListingId {
		return nil, connect.NewError(connect.CodeInvalidArgument, "invalid listing ID")
	}
	rev, err := s.revision(ctx, q.Revision)
	if err != nil {
		return nil, err
	}
	v, err := s.storefront.Get(ctx, rev, id)
	if err != nil {
		return nil, catalogErr(err)
	}
	return &v1.GetCatalogProductResponse{Revision: rev.String(), Product: catalogProto(v)}, nil
}
