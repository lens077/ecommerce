package biz

import (
	"context"
	"errors"
	"github.com/google/uuid"
)

var ErrCatalogUnavailable = errors.New("catalog not published")
var ErrCatalogChanged = errors.New("catalog revision changed")
var ErrListingNotFound = errors.New("listing not found")

type StorefrontCategory struct{ Code, Name string }
type StorefrontProduct struct {
	ID                                                        uuid.UUID
	Category, GameCode, Name, Description, Rarity, Kind, Icon string
	Points                                                    int64
	DisplayOnly                                               bool
	SourceVersion                                             int32
}
type StorefrontFilter struct {
	Group, Category, Query, Sort string
	Offset, Limit                int32
}
type StorefrontReader interface {
	Current(context.Context) (uuid.UUID, error)
	Categories(context.Context, uuid.UUID) ([]StorefrontCategory, error)
	List(context.Context, uuid.UUID, StorefrontFilter) ([]StorefrontProduct, int32, error)
	Get(context.Context, uuid.UUID, uuid.UUID) (StorefrontProduct, error)
}
